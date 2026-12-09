-- Zuno bootstrap and Realtime access control.
-- Creates a Guest profile for every anonymous or future authenticated account.
create or replace function private.zuno_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, 'Guest')
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function private.zuno_handle_new_user() from public;

drop trigger if exists zuno_on_auth_user_created on auth.users;
create trigger zuno_on_auth_user_created
after insert on auth.users
for each row execute function private.zuno_handle_new_user();

-- Private Realtime channels are authorized at join time through RLS.
-- Topic formats: community:<uuid>, conversation:<uuid>, call:<uuid>.
create or replace function private.zuno_can_access_realtime_topic()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when realtime.topic() ~* '^community:[0-9a-f-]{36}$' then
      exists (
        select 1 from public.community_members cm
        where cm.community_id = split_part(realtime.topic(), ':', 2)::uuid
          and cm.user_id = (select auth.uid())
      )
    when realtime.topic() ~* '^conversation:[0-9a-f-]{36}$' then
      exists (
        select 1 from public.conversation_members cm
        where cm.conversation_id = split_part(realtime.topic(), ':', 2)::uuid
          and cm.user_id = (select auth.uid())
      )
    when realtime.topic() ~* '^call:[0-9a-f-]{36}$' then
      exists (
        select 1 from public.call_rooms cr
        where cr.id = split_part(realtime.topic(), ':', 2)::uuid
          and (
            (cr.conversation_id is not null and exists (
              select 1 from public.conversation_members cm
              where cm.conversation_id = cr.conversation_id and cm.user_id = (select auth.uid())
            ))
            or
            (cr.channel_id is not null and exists (
              select 1 from public.channels c
              join public.community_members cm on cm.community_id = c.community_id
              where c.id = cr.channel_id and cm.user_id = (select auth.uid())
            ))
          )
      )
    else false
  end
$$;

revoke all on function private.zuno_can_access_realtime_topic() from public;
grant execute on function private.zuno_can_access_realtime_topic() to authenticated;

drop policy if exists "Zuno members receive private realtime" on realtime.messages;
create policy "Zuno members receive private realtime"
on realtime.messages for select to authenticated
using (
  private.zuno_can_access_realtime_topic()
  and realtime.messages.extension in ('broadcast', 'presence')
);

drop policy if exists "Zuno members send private realtime" on realtime.messages;
create policy "Zuno members send private realtime"
on realtime.messages for insert to authenticated
with check (
  private.zuno_can_access_realtime_topic()
  and realtime.messages.extension in ('broadcast', 'presence')
);
