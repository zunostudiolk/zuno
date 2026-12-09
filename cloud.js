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
  await refreshCallForChannel();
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

async function zunoFindPeople(query){if(!currentUser)throw new Error('Guest session is not ready.');const {data,error}=await supabase.from('profiles').select('id,display_name,presence').ilike('display_name','%'+query.replace(/[%_]/g,'')+'%').neq('id',currentUser.id).limit(20);if(error)throw error;const [{data:s},{data:r}]=await Promise.all([supabase.from('friend_requests').select('recipient_id').eq('sender_id',currentUser.id),supabase.from('friend_requests').select('sender_id').eq('recipient_id',currentUser.id)]);const known=new Set([...(s||[]).map(x=>x.recipient_id),...(r||[]).map(x=>x.sender_id)]);return(data||[]).filter(p=>!known.has(p.id))}
async function zunoFriendsData(){if(!currentUser)throw new Error('Guest session is not ready.');const [{data:s,error:se},{data:r,error:re}]=await Promise.all([supabase.from('friend_requests').select('id,recipient_id,status').eq('sender_id',currentUser.id).eq('status','pending'),supabase.from('friend_requests').select('id,sender_id,status').eq('recipient_id',currentUser.id).eq('status','pending')]);if(se)throw se;if(re)throw re;const ids=[...(s||[]).map(x=>x.recipient_id),...(r||[]).map(x=>x.sender_id)];const names={};if(ids.length){const {data:p,error}=await supabase.from('profiles').select('id,display_name').in('id',ids);if(error)throw error;(p||[]).forEach(x=>names[x.id]=x.display_name)}const requests=[...(r||[]).map(x=>({id:x.id,name:names[x.sender_id]||'Guest',direction:'Incoming'})),...(s||[]).map(x=>({id:x.id,name:names[x.recipient_id]||'Guest',direction:'Outgoing'}))];const {data:a,error:ae}=await supabase.from('friend_requests').select('sender_id,recipient_id').eq('status','accepted').or('sender_id.eq.'+currentUser.id+',recipient_id.eq.'+currentUser.id);if(ae)throw ae;const friendIds=[...new Set((a||[]).map(x=>x.sender_id===currentUser.id?x.recipient_id:x.sender_id))];let friends=[];if(friendIds.length){const {data:p,error}=await supabase.from('profiles').select('id,display_name,presence').in('id',friendIds);if(error)throw error;friends=p||[]}return{requests,friends}}
async function zunoSendFriendRequest(id){if(!currentUser||id===currentUser.id)throw new Error('Invalid friend.');const {error}=await supabase.from('friend_requests').insert({sender_id:currentUser.id,recipient_id:id,status:'pending'});if(error)throw error}
async function zunoRespondFriendRequest(id,status){if(!['accepted','rejected'].includes(status))throw new Error('Invalid response.');const {error}=await supabase.from('friend_requests').update({status,updated_at:new Date().toISOString()}).eq('id',id).eq('recipient_id',currentUser.id);if(error)throw error}
window.ZunoCloud={findPeople:zunoFindPeople,friendsData:zunoFriendsData,sendFriendRequest:zunoSendFriendRequest,respondFriendRequest:zunoRespondFriendRequest,startCall,joinActiveCall,leaveCall,toggleMic,toggleCamera,shareScreen,refreshCallForChannel};

let activeCall=null, callRoom=null, localStream=null, callRealtime=null;
const peerConnections=new Map();
const rtcConfig={iceServers:[{urls:'stun:stun.l.google.com:19302'}]};
function callUi(show,status='Connecting…'){const panel=document.querySelector('#callPanel');if(panel)panel.hidden=!show;const label=document.querySelector('#callStatus');if(label)label.textContent=status;}
function showRemoteStream(peerId,stream){const root=document.querySelector('#remoteVideos');if(!root)return;let tile=document.querySelector('[data-peer="'+peerId+'"]');if(!tile){tile=document.createElement('div');tile.className='remote-tile';tile.dataset.peer=peerId;tile.innerHTML='<video autoplay playsinline></video><span>Participant</span>';root.appendChild(tile);}tile.querySelector('video').srcObject=stream;}
function makePeer(peerId){if(peerConnections.has(peerId))return peerConnections.get(peerId);const pc=new RTCPeerConnection(rtcConfig);peerConnections.set(peerId,pc);localStream?.getTracks().forEach(t=>pc.addTrack(t,localStream));pc.onicecandidate=e=>{if(e.candidate)sendSignal('ice',{to:peerId,candidate:e.candidate})};pc.ontrack=e=>showRemoteStream(peerId,e.streams[0]);pc.onconnectionstatechange=()=>{if(['failed','closed'].includes(pc.connectionState)){pc.close();peerConnections.delete(peerId);document.querySelector('[data-peer="'+peerId+'"]')?.remove()}};return pc;}
async function sendSignal(type,payload){if(!callRealtime)throw new Error('Call signalling is not connected.');await callRealtime.send({type:'broadcast',event:'signal',payload:{...payload,type,from:currentUser.id}})}
async function beginOffer(peerId){const pc=makePeer(peerId);const offer=await pc.createOffer();await pc.setLocalDescription(offer);await sendSignal('offer',{to:peerId,description:pc.localDescription})}
async function onSignal({payload}){const p=payload||{};if(!p.from||p.from===currentUser.id||p.to&&p.to!==currentUser.id)return;try{if(p.type==='hello'){if(currentUser.id.localeCompare(p.from)<0)await beginOffer(p.from);return}if(p.type==='offer'){const pc=makePeer(p.from);await pc.setRemoteDescription(p.description);const answer=await pc.createAnswer();await pc.setLocalDescription(answer);await sendSignal('answer',{to:p.from,description:pc.localDescription})}else if(p.type==='answer'){const pc=peerConnections.get(p.from);if(pc)await pc.setRemoteDescription(p.description)}else if(p.type==='ice'){const pc=peerConnections.get(p.from);if(pc&&p.candidate)await pc.addIceCandidate(p.candidate)}else if(p.type==='leave'){peerConnections.get(p.from)?.close();peerConnections.delete(p.from);document.querySelector('[data-peer="'+p.from+'"]')?.remove()}}catch(e){console.error('Call signalling error',e)}}
async function connectCall(room){callRoom=room;callRealtime=supabase.channel('call:'+room.id,{config:{private:true}}).on('broadcast',{event:'signal'},onSignal);const sub=await callRealtime.subscribe();if(sub!=='SUBSCRIBED')throw new Error('Could not join secure call signalling channel.');await sendSignal('hello',{});}
async function acquireMedia(type){if(!navigator.mediaDevices?.getUserMedia)throw new Error('Microphone and camera access is unavailable in this environment.');localStream=await navigator.mediaDevices.getUserMedia({audio:true,video:type==='video'});const video=document.querySelector('#localVideo');if(video){video.srcObject=localStream;video.style.display=type==='video'?'block':'none'}document.querySelector('#toggleCamera').hidden=type!=='video';}
async function createOrJoinCall(type,existing){if(!currentUser||!activeChannelId)await activateCloudChannel();if(!currentUser||!activeChannelId)throw new Error('Wait for Guest connection to finish.');const {data:old,error:findErr}=await supabase.from('call_rooms').select('*').eq('channel_id',activeChannelId).eq('status','active').order('created_at',{ascending:false}).limit(1).maybeSingle();if(findErr)throw findErr;let room=old;if(!room){const {data,error}=await supabase.from('call_rooms').insert({channel_id:activeChannelId,created_by:currentUser.id,call_type:type,status:'active'}).select('*').single();if(error)throw error;room=data}await acquireMedia(room.call_type);const {error:joinErr}=await supabase.from('call_participants').upsert({call_id:room.id,user_id:currentUser.id,left_at:null},{onConflict:'call_id,user_id'});if(joinErr)throw joinErr;await connectCall(room);activeCall=room;callUi(true,room.call_type==='video'?'Video call connected':'Voice call connected');document.querySelector('#callTitle').textContent=room.call_type==='video'?'Video call':'Voice call';const {data:members,error:memberErr}=await supabase.from('call_participants').select('user_id').eq('call_id',room.id).is('left_at',null);if(memberErr)throw memberErr;for(const m of members||[])if(m.user_id!==currentUser.id&&currentUser.id.localeCompare(m.user_id)<0)await beginOffer(m.user_id);return room}
async function startCall(type){if(activeCall)throw new Error('You are already in a call.');await createOrJoinCall(type,false);notify('Call started. Invite others to join this channel call.')}
async function joinActiveCall(){if(activeCall)return;await createOrJoinCall('audio',true);notify('Joined call.')}
async function refreshCallForChannel(){if(!currentUser||!activeChannelId)return;try{const {data,error}=await supabase.from('call_rooms').select('id,call_type,status').eq('channel_id',activeChannelId).eq('status','active').limit(1).maybeSingle();if(error)throw error;const b=document.querySelector('#joinCall');if(b)b.hidden=!data||!!activeCall;}catch(e){console.warn('Call status check:',e.message)}}
async function leaveCall(){if(!activeCall)return;try{await sendSignal('leave',{});await supabase.from('call_participants').update({left_at:new Date().toISOString()}).eq('call_id',activeCall.id).eq('user_id',currentUser.id);const {data:others}=await supabase.from('call_participants').select('user_id').eq('call_id',activeCall.id).is('left_at',null);if(!others?.length)await supabase.from('call_rooms').update({status:'ended',ended_at:new Date().toISOString()}).eq('id',activeCall.id)}catch(e){console.warn(e)}peerConnections.forEach(pc=>pc.close());peerConnections.clear();localStream?.getTracks().forEach(t=>t.stop());localStream=null;if(callRealtime)await supabase.removeChannel(callRealtime);callRealtime=null;activeCall=null;callRoom=null;document.querySelector('#remoteVideos')?.replaceChildren();const v=document.querySelector('#localVideo');if(v)v.srcObject=null;callUi(false);await refreshCallForChannel()}
function toggleMic(){const t=localStream?.getAudioTracks()[0];if(!t)return;t.enabled=!t.enabled;document.querySelector('#toggleMic').textContent=t.enabled?'Mute mic':'Unmute mic'}
function toggleCamera(){const t=localStream?.getVideoTracks()[0];if(!t)return;t.enabled=!t.enabled;document.querySelector('#toggleCamera').textContent=t.enabled?'Turn camera off':'Turn camera on'}
async function shareScreen(){if(!activeCall)throw new Error('Join a call first.');if(!navigator.mediaDevices?.getDisplayMedia)throw new Error('Screen sharing is not supported here.');const screen=await navigator.mediaDevices.getDisplayMedia({video:true});const track=screen.getVideoTracks()[0];for(const pc of peerConnections.values()){const sender=pc.getSenders().find(s=>s.track?.kind==='video');if(sender)await sender.replaceTrack(track);else {pc.addTrack(track,screen);await beginOffer([...peerConnections.entries()].find(x=>x[1]===pc)[0])}}const localVideo=document.querySelector('#localVideo');if(localVideo)localVideo.srcObject=screen;track.onended=()=>{for(const pc of peerConnections.values()){const sender=pc.getSenders().find(s=>s.track?.kind==='video');const cam=localStream?.getVideoTracks()[0];if(sender&&cam)sender.replaceTrack(cam).catch(()=>{})}if(localVideo)localVideo.srcObject=localStream};}
