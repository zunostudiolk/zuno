-- Zuno core schema: guest-first chat, communities, friendships, calls and safety.
-- Apply only to the dedicated Zuno Supabase project after it is created.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Guest' check (char_length(display_name) between 1 and 32),
  avatar_url text,
  status_text text not null default '' check (char_length(status_text) <= 80),
  presence text not null default 'offline' check (presence in ('online','idle','dnd','offline')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.communities (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  description text not null default '' check (char_length(description) <= 500),
  owner_id uuid not null references public.profiles(id) on delete restrict,
  visibility text not null default 'private' check (visibility in ('public','private')),
  created_at timestamptz not null default now()
);

create table if not exists public.community_members (
  community_id uuid not null references public.communities(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','admin','moderator','member')),
  joined_at timestamptz not null default now(),
  primary key (community_id,user_id)
);

create table if not exists public.channels (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  channel_type text not null default 'text' check (channel_type in ('text','voice','announcement')),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  unique (community_id,name)
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'direct' check (kind in ('direct','group')),
  title text,
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (conversation_id,user_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete restrict,
  channel_id uuid references public.channels(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete cascade,
  body text not null default '' check (char_length(body) <= 10000),
  attachment_path text,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  constraint message_destination_exactly_one check (
    (channel_id is not null and conversation_id is null) or
    (channel_id is null and conversation_id is not null)
  ),
  constraint message_has_content check (char_length(body) > 0 or attachment_path is not null)
);

create index if not exists messages_channel_created_idx on public.messages(channel_id,created_at desc);
create index if not exists messages_conversation_created_idx on public.messages(conversation_id,created_at desc);

create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (sender_id <> recipient_id),
  unique (sender_id,recipient_id)
);

create table if not exists public.user_blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id,blocked_id),
  check (blocker_id <> blocked_id)
);

create table if not exists public.user_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reported_user_id uuid references public.profiles(id) on delete set null,
  community_id uuid references public.communities(id) on delete set null,
  message_id uuid references public.messages(id) on delete set null,
  reason text not null check (char_length(reason) between 3 and 100),
  details text not null default '' check (char_length(details) <= 2000),
  status text not null default 'open' check (status in ('open','reviewing','resolved','dismissed')),
  created_at timestamptz not null default now()
);

create table if not exists public.call_rooms (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid references public.conversations(id) on delete cascade,
  channel_id uuid references public.channels(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete restrict,
  call_type text not null default 'audio' check (call_type in ('audio','video')),
  status text not null default 'ringing' check (status in ('ringing','active','ended')),
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  check ((conversation_id is not null) <> (channel_id is not null))
);

create table if not exists public.call_participants (
  call_id uuid not null references public.call_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (call_id,user_id)
);

-- All client-visible tables are protected by RLS.
alter table public.profiles enable row level security;
alter table public.communities enable row level security;
alter table public.community_members enable row level security;
alter table public.channels enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.friend_requests enable row level security;
alter table public.user_blocks enable row level security;
alter table public.user_reports enable row level security;
alter table public.call_rooms enable row level security;
alter table public.call_participants enable row level security;

-- Membership checks live in a non-exposed schema to avoid recursive RLS policy evaluation.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create or replace function private.zuno_is_community_member(target_community uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select auth.uid()) is not null and exists (select 1 from public.community_members cm where cm.community_id = target_community and cm.user_id = (select auth.uid())) $$;

create or replace function private.zuno_is_conversation_member(target_conversation uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select auth.uid()) is not null and exists (select 1 from public.conversation_members cm where cm.conversation_id = target_conversation and cm.user_id = (select auth.uid())) $$;

create or replace function private.zuno_is_channel_member(target_channel uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select auth.uid()) is not null and exists (select 1 from public.channels c join public.community_members cm on cm.community_id = c.community_id where c.id = target_channel and cm.user_id = (select auth.uid())) $$;

revoke all on function private.zuno_is_community_member(uuid) from public;
revoke all on function private.zuno_is_conversation_member(uuid) from public;
revoke all on function private.zuno_is_channel_member(uuid) from public;
grant execute on function private.zuno_is_community_member(uuid) to authenticated;
grant execute on function private.zuno_is_conversation_member(uuid) to authenticated;
grant execute on function private.zuno_is_channel_member(uuid) to authenticated;

create policy "profiles visible to signed-in guests" on public.profiles for select to authenticated using (true);
create policy "profile owner inserts self" on public.profiles for insert to authenticated with check ((select auth.uid()) = id);
create policy "profile owner updates self" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create policy "public communities discoverable" on public.communities for select to authenticated using (visibility = 'public' or owner_id = (select auth.uid()) or private.zuno_is_community_member(id));
create policy "guest creates own community" on public.communities for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "community owner updates" on public.communities for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy "members list community members" on public.community_members for select to authenticated using (private.zuno_is_community_member(community_id));
create policy "community owner adds members" on public.community_members for insert to authenticated with check (exists (select 1 from public.communities c where c.id = community_id and c.owner_id = (select auth.uid())) or user_id = (select auth.uid()) and exists (select 1 from public.communities c where c.id = community_id and c.visibility = 'public'));
create policy "member leaves or owner removes" on public.community_members for delete to authenticated using (user_id = (select auth.uid()) or exists (select 1 from public.communities c where c.id = community_id and c.owner_id = (select auth.uid())));

create policy "community members read channels" on public.channels for select to authenticated using (private.zuno_is_community_member(community_id));
create policy "community owner creates channels" on public.channels for insert to authenticated with check (exists (select 1 from public.communities c where c.id = community_id and c.owner_id = (select auth.uid())));
create policy "community owner edits channels" on public.channels for update to authenticated using (exists (select 1 from public.communities c where c.id = community_id and c.owner_id = (select auth.uid()))) with check (exists (select 1 from public.communities c where c.id = community_id and c.owner_id = (select auth.uid())));

create policy "conversation members read conversations" on public.conversations for select to authenticated using (private.zuno_is_conversation_member(id));
create policy "guest creates conversation" on public.conversations for insert to authenticated with check (created_by = (select auth.uid()));
create policy "conversation members read membership" on public.conversation_members for select to authenticated using (private.zuno_is_conversation_member(conversation_id));
create policy "creator adds conversation members" on public.conversation_members for insert to authenticated with check (exists (select 1 from public.conversations c where c.id = conversation_id and c.created_by = (select auth.uid())) or user_id = (select auth.uid()));

create policy "members read messages" on public.messages for select to authenticated using ((channel_id is not null and private.zuno_is_channel_member(channel_id)) or (conversation_id is not null and private.zuno_is_conversation_member(conversation_id)));
create policy "guest sends own messages" on public.messages for insert to authenticated with check (sender_id = (select auth.uid()) and ((channel_id is not null and private.zuno_is_channel_member(channel_id)) or (conversation_id is not null and private.zuno_is_conversation_member(conversation_id))));
create policy "sender edits own messages" on public.messages for update to authenticated using (sender_id = (select auth.uid())) with check (sender_id = (select auth.uid()));

create policy "participants see friend requests" on public.friend_requests for select to authenticated using (sender_id = (select auth.uid()) or recipient_id = (select auth.uid()));
create policy "guest sends friend request" on public.friend_requests for insert to authenticated with check (sender_id = (select auth.uid()));
create policy "recipient updates request" on public.friend_requests for update to authenticated using (recipient_id = (select auth.uid()) or sender_id = (select auth.uid())) with check (recipient_id = (select auth.uid()) or sender_id = (select auth.uid()));

create policy "users see own blocks" on public.user_blocks for select to authenticated using (blocker_id = (select auth.uid()));
create policy "users manage own blocks" on public.user_blocks for insert to authenticated with check (blocker_id = (select auth.uid()));
create policy "users remove own blocks" on public.user_blocks for delete to authenticated using (blocker_id = (select auth.uid()));

create policy "reporter creates report" on public.user_reports for insert to authenticated with check (reporter_id = (select auth.uid()));
create policy "reporter reads own reports" on public.user_reports for select to authenticated using (reporter_id = (select auth.uid()));

create policy "call participants read rooms" on public.call_rooms for select to authenticated using (
  (conversation_id is not null and private.zuno_is_conversation_member(conversation_id)) or
  (channel_id is not null and private.zuno_is_channel_member(channel_id))
);
create policy "call creator starts room" on public.call_rooms for insert to authenticated with check (
  created_by = (select auth.uid()) and (
    (conversation_id is not null and private.zuno_is_conversation_member(conversation_id)) or
    (channel_id is not null and private.zuno_is_channel_member(channel_id))
  )
);
create policy "call creator updates room" on public.call_rooms for update to authenticated using (created_by = (select auth.uid())) with check (created_by = (select auth.uid()));
create policy "call members read participants" on public.call_participants for select to authenticated using (exists (select 1 from public.call_rooms cr where cr.id = call_id and ((cr.conversation_id is not null and private.zuno_is_conversation_member(cr.conversation_id)) or (cr.channel_id is not null and private.zuno_is_channel_member(cr.channel_id)))));
create policy "call member joins self" on public.call_participants for insert to authenticated with check (user_id = (select auth.uid()) and exists (select 1 from public.call_rooms cr where cr.id = call_id and ((cr.conversation_id is not null and private.zuno_is_conversation_member(cr.conversation_id)) or (cr.channel_id is not null and private.zuno_is_channel_member(cr.channel_id)))));
create policy "call member leaves self" on public.call_participants for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Realtime publication: chat messages and presence-related membership events.
do $$ begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null;
end $$;

-- Storage bucket is private; object-level policies restrict access to signed-in users.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('zuno-uploads','zuno-uploads',false, 26214400,
  array['image/jpeg','image/png','image/webp','image/gif','application/pdf','text/plain'])
on conflict (id) do nothing;

create policy "members can read Zuno uploads" on storage.objects for select to authenticated
using (bucket_id = 'zuno-uploads' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "guests upload to own folder" on storage.objects for insert to authenticated
with check (bucket_id = 'zuno-uploads' and (storage.foldername(name))[1] = auth.uid()::text);
