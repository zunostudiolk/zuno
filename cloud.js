import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const SUPABASE_URL = 'https://lmxogpgkeivobepnojql.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_gMGYMWRkF65WtALHRm4Tlg_KuMFgI-o';
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
});

const $ = (selector) => document.querySelector(selector);
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
let currentUser = null;
let activeChannelId = null;
let activeChannelName = null;
let messageSubscription = null;
let renderedChannel = null;
let sendBusy = false;

function setConnection(label, ok = false) {
  const pill = $('.online-pill');
  if (!pill) return;
  pill.innerHTML = '<i></i> ' + label;
  pill.style.color = ok ? '#25885b' : '#9a6c28';
}
function notify(message) {
  const toast = $('#toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 3000);
}
function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  })[c]);
}
function currentChannelName() {
  const heading = $('.chat-head h2');
  return (heading?.textContent || '# general').replace(/^#\s*/, '').trim().toLowerCase();
}
function messageMarkup(row) {
  const name = row.profiles?.display_name || (row.sender_id === currentUser?.id ? 'Guest (you)' : 'Guest');
  const date = new Date(row.created_at);
  const time = Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
  return '<div class="message" data-cloud-message="' + escapeHTML(row.id) + '">' +
    '<div class="avatar">' + escapeHTML(name.slice(0,1).toUpperCase()) + '</div>' +
    '<div><b>' + escapeHTML(name) + '</b><time>' + escapeHTML(time) + '</time><p>' +
    escapeHTML(row.body) + '</p></div></div>';
}
async function ensureDefaultCommunity() {
  const { data: memberships, error: memberError } = await supabase
    .from('community_members').select('community_id, communities(id,name)')
    .eq('user_id', currentUser.id).limit(1);
  if (memberError) throw memberError;
  let communityId = memberships?.[0]?.community_id;
  if (!communityId) {
    const { data: community, error } = await supabase.from('communities')
      .insert({name:'My Zuno Space', description:'Your private space on Zuno.', owner_id:currentUser.id, visibility:'private'})
      .select('id').single();
    if (error) throw error;
    communityId = community.id;
    const { error: joinError } = await supabase.from('community_members')
      .insert({community_id:communityId, user_id:currentUser.id, role:'owner'});
    if (joinError) throw joinError;
  }
  for (const name of ['general','introductions','off-topic']) {
    const { data: existing, error: readError } = await supabase.from('channels')
      .select('id').eq('community_id', communityId).eq('name', name).maybeSingle();
    if (readError) throw readError;
    if (!existing) {
      const { error } = await supabase.from('channels').insert({community_id:communityId, name, channel_type:'text'});
      if (error) throw error;
    }
  }
  return communityId;
}
async function resolveChannel(name) {
  const cached = JSON.parse(localStorage.getItem('zuno:cloudChannels') || '{}');
  if (cached[name]) {
    const { data, error } = await supabase.from('channels').select('id').eq('id', cached[name]).maybeSingle();
    if (!error && data) return data.id;
  }
  const { data: memberships, error: memberError } = await supabase
    .from('community_members').select('community_id').eq('user_id', currentUser.id);
  if (memberError) throw memberError;
  const ids = (memberships || []).map(x => x.community_id);
  if (!ids.length) throw new Error('No community membership is available for this Guest session.');
  const { data, error } = await supabase.from('channels').select('id,name')
    .in('community_id', ids).eq('name', name).limit(1).maybeSingle();
  if (error) throw error;
  if (!data) {
    const { data: created, error: createError } = await supabase.from('channels')
      .insert({community_id:ids[0], name, channel_type:'text'}).select('id').single();
    if (createError) throw createError;
    cached[name] = created.id;
    localStorage.setItem('zuno:cloudChannels', JSON.stringify(cached));
    return created.id;
  }
  cached[name] = data.id;
  localStorage.setItem('zuno:cloudChannels', JSON.stringify(cached));
  return data.id;
}
async function loadCloudMessages(channelId) {
  const list = $('#messageList');
  if (!list) return;
  const { data, error } = await supabase.from('messages')
    .select('id,sender_id,body,created_at,profiles(display_name)')
    .eq('channel_id', channelId).is('deleted_at', null)
    .order('created_at', {ascending:true}).limit(100);
  if (error) throw error;
  list.innerHTML = data.length ? data.map(messageMarkup).join('') :
    '<div class="empty"><strong>Welcome to #' + escapeHTML(activeChannelName) +
    '.</strong> This is your synced Zuno channel. Send the first message.</div>';
  list.scrollTop = list.scrollHeight;
}
async function subscribeToChannel(channelId) {
  if (messageSubscription) await supabase.removeChannel(messageSubscription);
  messageSubscription = supabase.channel('zuno-channel-' + channelId)
    .on('postgres_changes', {event:'INSERT', schema:'public', table:'messages', filter:'channel_id=eq.' + channelId},
      async payload => {
        const row = payload.new;
        if (!row?.id || document.querySelector('[data-cloud-message="' + CSS.escape(row.id) + '"]')) return;
        const { data, error } = await supabase.from('messages')
          .select('id,sender_id,body,created_at,profiles(display_name)').eq('id', row.id).single();
        if (!error && data && $('#messageList')) {
          const list = $('#messageList');
          const empty = list.querySelector('.empty');
          if (empty) empty.remove();
          list.insertAdjacentHTML('beforeend', messageMarkup(data));
          list.scrollTop = list.scrollHeight;
        }
      }).subscribe();
}
async function activateCloudChannel() {
  const name = currentChannelName();
  if (!currentUser || !name || name === activeChannelName && activeChannelId) return;
  activeChannelName = name;
  const channelId = await resolveChannel(name);
  activeChannelId = channelId;
  await loadCloudMessages(channelId);
  await subscribeToChannel(channelId);
}
async function sendCloudMessage(text) {
  if (!activeChannelId) await activateCloudChannel();
  const body = text.trim();
  if (!body || body.length > 10000) return;
  const { error } = await supabase.from('messages').insert({
    sender_id: currentUser.id, channel_id:activeChannelId, body
  });
  if (error) throw error;
}
function observeView() {
  const root = $('#viewRoot');
  if (!root) return;
  const observer = new MutationObserver(async () => {
    const composer = $('#composer');
    if (!composer || !currentUser) return;
    const name = currentChannelName();
    if (name !== renderedChannel) {
      renderedChannel = name;
      try { await activateCloudChannel(); }
      catch (error) { console.error('Zuno channel load failed:', error); notify('Could not load synced messages: ' + error.message); }
    }
  });
  observer.observe(root, {childList:true, subtree:true});
  root.addEventListener('submit', async event => {
    if (event.target?.id !== 'composer') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const input = $('#messageInput');
    const body = input?.value.trim();
    if (!body || sendBusy) return;
    sendBusy = true;
    const button = event.target.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    try {
      await sendCloudMessage(body);
      input.value = '';
    } catch (error) {
      console.error('Zuno send failed:', error);
      notify('Message not sent: ' + error.message);
    } finally {
      sendBusy = false;
      if (button) button.disabled = false;
    }
  }, true);
}
async function boot() {
  try {
    setConnection('Connecting…');
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    if (sessionData.session?.user) currentUser = sessionData.session.user;
    else {
      const { data, error } = await supabase.auth.signInAnonymously();
      if (error) throw error;
      currentUser = data.user;
    }
    if (!currentUser) throw new Error('Guest session could not be created.');
    const { error: profileError } = await supabase.from('profiles').upsert({
      id:currentUser.id, display_name:'Guest', presence:'online'
    }, {onConflict:'id', ignoreDuplicates:true});
    if (profileError) throw profileError;
    await ensureDefaultCommunity();
    setConnection('Guest · Synced', true);
    const observer = new MutationObserver(() => {
      if ($('#composer') && currentChannelName() !== renderedChannel) {
        renderedChannel = currentChannelName();
        activateCloudChannel().catch(error => { console.error(error); notify('Channel unavailable: ' + error.message); });
      }
    });
    observer.observe($('#viewRoot'), {childList:true,subtree:true});
    observeView();
    if ($('#composer')) {
      renderedChannel = currentChannelName();
      await activateCloudChannel();
    }
    supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) currentUser = session.user;
    });
    window.addEventListener('beforeunload', () => {
      if (messageSubscription) supabase.removeChannel(messageSubscription);
    });
  } catch (error) {
    console.error('Zuno cloud startup failed:', error);
    setConnection('Offline · Guest');
    notify('Zuno cloud is not ready: ' + error.message);
    const note = document.querySelector('.welcome-note');
    if (note) note.textContent = 'Cloud connection unavailable. Enable Anonymous Sign-Ins in Supabase Authentication settings, then restart Zuno. Details: ' + error.message;
  }
}
boot();
