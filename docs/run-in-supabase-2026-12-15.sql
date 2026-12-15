-- COVAL database update, 15 December 2026.
--
-- Paste this WHOLE file into Supabase -> SQL Editor -> New query, then press Run.
-- It is safe to run again. If anything fails, nothing is changed; send the error back.
--
-- It does three things:
--   1. Portfolio styles on profiles (a re-run, harmless if already applied).
--   2. Privacy fix: sharing your scores no longer exposes your full private report.
--   3. Team chats, group chats, chat folders, the team calendar, meetings and voice calls,
--      and closes two permission holes (changing your GitHub username, moving chat memberships).


-- ##### 1. Portfolio style (202611220002_coval_profile_portfolio.sql) #####

-- Portfolio customization for member profiles: accent color, a status badge (open to work,
-- hiring, open to collaborate), skills, links, and the order of profile sections. Stored as one
-- JSON object; the API validates its shape. Safe to run again.

alter table public.coval_profiles add column if not exists profile_portfolio jsonb not null default '{}'::jsonb;

alter table public.coval_profiles drop constraint if exists coval_profiles_portfolio_check;
alter table public.coval_profiles add constraint coval_profiles_portfolio_check
  check (jsonb_typeof(profile_portfolio) = 'object' and octet_length(profile_portfolio::text) <= 4000);

-- Members can only update the profile columns they are granted (see the public profiles
-- migration); without this, saving a profile that includes the portfolio is refused.
grant update (profile_portfolio) on public.coval_profiles to authenticated;


-- ##### 2. Private reports (202612090001_coval_private_reports.sql) #####

-- Keep members' full evaluation reports private when they share their scores.
--
-- Before: the policy "members view shared code evaluations" let any signed-in member read the
-- WHOLE row of anyone who shared (is_public = true), including the private `report` column with
-- private-repository results and dismissed findings. Row-level security picks rows, not columns,
-- so the only safe fix is to stop exposing the table and return just the public columns.
--
-- After: other members can no longer read coval_code_evaluations directly. They call
-- coval_public_evaluations(), which returns only user_id, github_login, public_report,
-- public_signature and updated_at for members who chose to share. Owners still read and write
-- their own row, and team admins still read their active members' reports (teams migration).
-- Safe to run again.

drop policy if exists "members view shared code evaluations" on public.coval_code_evaluations;

create or replace function public.coval_public_evaluations(member uuid default null, max_rows integer default 30)
returns table (user_id uuid, github_login text, public_report jsonb, public_signature text, updated_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select evaluation.user_id, evaluation.github_login, evaluation.public_report, evaluation.public_signature, evaluation.updated_at
  from public.coval_code_evaluations evaluation
  where evaluation.is_public = true
    and evaluation.public_report is not null
    and (member is null or evaluation.user_id = member)
  order by evaluation.updated_at desc
  limit least(greatest(coalesce(max_rows, 30), 1), 50);
$$;

revoke all on function public.coval_public_evaluations(uuid, integer) from public, anon;
grant execute on function public.coval_public_evaluations(uuid, integer) to authenticated;


-- ##### 3. Team chat, calendar and calls (202612150001_coval_team_chat_calendar.sql) #####

-- Team chats, group chats, private chat folders, the team calendar with meetings, and
-- voice-call signalling. Safe to run again.

-- ===== Shared helpers =====

-- True when both members are active in the same team. Only answers about the caller.
create or replace function public.coval_shares_team(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (a = auth.uid() or b = auth.uid()) and (a = b or exists (
    select 1 from public.coval_team_members x
    join public.coval_team_members y on y.team_id = x.team_id
    where x.user_id = a and y.user_id = b and x.status = 'active' and y.status = 'active'
  ));
$$;

-- People the caller may add to a group or call: teammates and connections (either direction).
create or replace function public.coval_can_reach(member uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select member is not null and member <> auth.uid() and (
    public.coval_shares_team(auth.uid(), member)
    or exists (
      select 1 from public.coval_member_connections c
      where (c.user_id = auth.uid() and c.target_user_id = member) or (c.user_id = member and c.target_user_id = auth.uid())
    )
    or exists (
      select 1 from public.coval_connections c
      join public.coval_profiles p on lower(p.github_login) = lower(c.target_github_login)
      where c.user_id = auth.uid() and p.user_id = member
    )
    or exists (
      select 1 from public.coval_connections c
      join public.coval_profiles p on lower(p.github_login) = lower(c.target_github_login)
      where c.user_id = member and p.user_id = auth.uid()
    )
  );
$$;

revoke all on function public.coval_shares_team(uuid, uuid) from public, anon;
revoke all on function public.coval_can_reach(uuid) from public, anon;
grant execute on function public.coval_shares_team(uuid, uuid) to authenticated;
grant execute on function public.coval_can_reach(uuid) to authenticated;

-- ===== Only the columns the app edits can be changed =====
-- Without this, a signed-in member could set their profile's GitHub username to someone who
-- hasn't joined yet, or move their own chat membership row into another conversation.
revoke insert, update, delete on public.coval_profiles from anon, authenticated;
grant update (last_seen_at, profile_name, profile_headline, profile_bio, profile_location, profile_company,
  profile_visibility, featured_repositories, profile_banner_path, profile_portfolio, updated_at)
  on public.coval_profiles to authenticated;
revoke insert, update, delete on public.coval_conversation_members from anon, authenticated;
grant update (last_read_at) on public.coval_conversation_members to authenticated;
revoke update on public.coval_notifications from anon, authenticated;
grant update (read_at) on public.coval_notifications to authenticated;
revoke update on public.coval_posts from anon, authenticated;
grant update (title, body, location, closed) on public.coval_posts to authenticated;

-- ===== Team and group chats =====

alter table public.coval_conversations add column if not exists team_id uuid references public.coval_teams(id) on delete cascade;
alter table public.coval_conversations drop constraint if exists coval_conversations_kind_check;
alter table public.coval_conversations add constraint coval_conversations_kind_check
  check (kind in ('person', 'project', 'group', 'team'));
create unique index if not exists coval_conversations_team_idx on public.coval_conversations (team_id) where team_id is not null;

-- Keep a team's chat and its members in step with the team roster.
create or replace function public.coval_sync_team_chat(team uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  team_row public.coval_teams%rowtype;
  chat uuid;
begin
  select * into team_row from public.coval_teams where id = team;
  if not found then return; end if;
  select id into chat from public.coval_conversations where team_id = team;
  if chat is null then
    insert into public.coval_conversations (title, kind, created_by, team_id)
    values (team_row.name, 'team', team_row.created_by, team)
    on conflict do nothing;
    select id into chat from public.coval_conversations where team_id = team;
  end if;
  insert into public.coval_conversation_members (conversation_id, user_id)
  select chat, m.user_id
  from public.coval_team_members m
  join public.coval_profiles p on p.user_id = m.user_id
  where m.team_id = team and m.status = 'active'
  on conflict do nothing;
  delete from public.coval_conversation_members c
  where c.conversation_id = chat and not exists (
    select 1 from public.coval_team_members m where m.team_id = team and m.user_id = c.user_id and m.status = 'active'
  );
end;
$$;
revoke all on function public.coval_sync_team_chat(uuid) from public, anon, authenticated;

create or replace function public.coval_team_members_chat()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.coval_sync_team_chat(old.team_id);
  else
    perform public.coval_sync_team_chat(new.team_id);
  end if;
  return null;
end;
$$;
drop trigger if exists coval_team_members_chat on public.coval_team_members;
create trigger coval_team_members_chat
  after insert or update or delete on public.coval_team_members
  for each row execute function public.coval_team_members_chat();

create or replace function public.coval_team_rename_chat()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.coval_conversations set title = new.name where team_id = new.id;
  return null;
end;
$$;
drop trigger if exists coval_team_rename_chat on public.coval_teams;
create trigger coval_team_rename_chat
  after update of name on public.coval_teams
  for each row execute function public.coval_team_rename_chat();

-- Existing teams get their chat now.
select public.coval_sync_team_chat(id) from public.coval_teams;

-- Team chats follow the roster; a group's creator hands over when they leave.
create or replace function public.coval_leave_conversation(target_conversation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null then
    raise exception 'Sign in to update a conversation.' using errcode = '28000';
  end if;
  if exists (select 1 from public.coval_conversations where id = target_conversation_id and kind = 'team') then
    raise exception 'Leave the team on the Teams page to leave its chat.' using errcode = '42501';
  end if;
  delete from public.coval_conversation_members
  where conversation_id = target_conversation_id and user_id = current_user_id;
  if not found then return false; end if;
  update public.coval_conversations c
  set created_by = (
    select m.user_id from public.coval_conversation_members m
    where m.conversation_id = c.id order by m.joined_at limit 1
  )
  where c.id = target_conversation_id and c.kind = 'group' and c.created_by = current_user_id
    and exists (select 1 from public.coval_conversation_members m where m.conversation_id = c.id);
  delete from public.coval_conversations conversation
  where conversation.id = target_conversation_id
    and not exists (select 1 from public.coval_conversation_members member where member.conversation_id = target_conversation_id);
  return true;
end;
$$;

create or replace function public.coval_create_group(group_name text, member_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  others uuid[];
  chat uuid;
begin
  if current_user_id is null then
    raise exception 'Sign in to create a group.' using errcode = '28000';
  end if;
  if char_length(btrim(coalesce(group_name, ''))) not between 2 and 80 then
    raise exception 'Group names must be 2 to 80 characters.' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct m), '{}') into others from unnest(member_ids) as m where m <> current_user_id;
  if cardinality(others) not between 1 and 49 then
    raise exception 'Add between 1 and 49 people.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(others) as m where not public.coval_can_reach(m)
             or not exists (select 1 from public.coval_profiles p where p.user_id = m)) then
    raise exception 'You can only add your connections and teammates.' using errcode = '42501';
  end if;
  insert into public.coval_conversations (title, kind, created_by)
  values (btrim(group_name), 'group', current_user_id) returning id into chat;
  insert into public.coval_conversation_members (conversation_id, user_id)
  select chat, m from unnest(others || current_user_id) as m;
  return chat;
end;
$$;

create or replace function public.coval_add_group_members(chat uuid, member_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  added integer;
begin
  if not public.coval_is_conversation_member(chat)
     or not exists (select 1 from public.coval_conversations where id = chat and kind = 'group') then
    raise exception 'Only group members can add people.' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(member_ids) as m where m <> auth.uid() and (not public.coval_can_reach(m)
             or not exists (select 1 from public.coval_profiles p where p.user_id = m))) then
    raise exception 'You can only add your connections and teammates.' using errcode = '42501';
  end if;
  insert into public.coval_conversation_members (conversation_id, user_id)
  select chat, m from (select distinct unnest(member_ids) as m) picked
  on conflict do nothing;
  get diagnostics added = row_count;
  if (select count(*) from public.coval_conversation_members where conversation_id = chat) > 50 then
    raise exception 'Groups can have up to 50 people.' using errcode = '54000';
  end if;
  return added;
end;
$$;

create or replace function public.coval_remove_group_member(chat uuid, member uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if member = auth.uid() or not exists (
    select 1 from public.coval_conversations where id = chat and kind = 'group' and created_by = auth.uid()
  ) or not public.coval_is_conversation_member(chat) then
    raise exception 'Only the group creator can remove people.' using errcode = '42501';
  end if;
  delete from public.coval_conversation_members where conversation_id = chat and user_id = member;
  return found;
end;
$$;

create or replace function public.coval_rename_group(chat uuid, group_name text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if char_length(btrim(coalesce(group_name, ''))) not between 2 and 80 then
    raise exception 'Group names must be 2 to 80 characters.' using errcode = '22023';
  end if;
  if not public.coval_is_conversation_member(chat) then
    raise exception 'Only group members can rename it.' using errcode = '42501';
  end if;
  update public.coval_conversations set title = btrim(group_name) where id = chat and kind = 'group';
  return found;
end;
$$;

revoke all on function public.coval_create_group(text, uuid[]) from public, anon;
revoke all on function public.coval_add_group_members(uuid, uuid[]) from public, anon;
revoke all on function public.coval_remove_group_member(uuid, uuid) from public, anon;
revoke all on function public.coval_rename_group(uuid, text) from public, anon;
grant execute on function public.coval_create_group(text, uuid[]) to authenticated;
grant execute on function public.coval_add_group_members(uuid, uuid[]) to authenticated;
grant execute on function public.coval_remove_group_member(uuid, uuid) to authenticated;
grant execute on function public.coval_rename_group(uuid, text) to authenticated;

-- ===== Private chat folders (like tab groups) =====

create table if not exists public.coval_chat_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  color text not null default 'violet' check (color in ('violet', 'blue', 'green', 'amber', 'rose', 'cyan', 'slate')),
  collapsed boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.coval_chat_folder_items (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.coval_conversations(id) on delete cascade,
  folder_id uuid not null references public.coval_chat_folders(id) on delete cascade,
  primary key (user_id, conversation_id)
);

alter table public.coval_chat_folders enable row level security;
alter table public.coval_chat_folder_items enable row level security;

drop policy if exists "members manage their own chat folders" on public.coval_chat_folders;
create policy "members manage their own chat folders"
  on public.coval_chat_folders for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "members manage their own folder items" on public.coval_chat_folder_items;
create policy "members manage their own folder items"
  on public.coval_chat_folder_items for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and public.coval_is_conversation_member(conversation_id)
    and exists (select 1 from public.coval_chat_folders f where f.id = folder_id and f.user_id = auth.uid())
  );

grant select, insert, update, delete on public.coval_chat_folders, public.coval_chat_folder_items to authenticated;

-- ===== Team calendar and meetings =====

create table if not exists public.coval_availability (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  start_minute smallint not null check (start_minute between 0 and 1439),
  end_minute smallint not null check (end_minute between 1 and 1440),
  check (end_minute > start_minute),
  primary key (user_id, weekday)
);

create table if not exists public.coval_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  team_id uuid references public.coval_teams(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at and ends_at <= starts_at + interval '12 hours')
);
create index if not exists coval_events_owner_time_idx on public.coval_events (owner_id, starts_at);
create index if not exists coval_events_team_time_idx on public.coval_events (team_id, starts_at);

create table if not exists public.coval_event_attendees (
  event_id uuid not null references public.coval_events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'invited' check (status in ('invited', 'accepted', 'declined')),
  primary key (event_id, user_id)
);
create index if not exists coval_event_attendees_user_idx on public.coval_event_attendees (user_id);

alter table public.coval_availability enable row level security;
alter table public.coval_events enable row level security;
alter table public.coval_event_attendees enable row level security;

drop policy if exists "teammates read availability" on public.coval_availability;
create policy "teammates read availability"
  on public.coval_availability for select to authenticated
  using (public.coval_shares_team(auth.uid(), user_id));
drop policy if exists "members manage their availability" on public.coval_availability;
create policy "members manage their availability"
  on public.coval_availability for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Teammates see each other's personal busy time only through coval_team_calendar().
drop policy if exists "owners and team members read events" on public.coval_events;
create policy "owners and team members read events"
  on public.coval_events for select to authenticated
  using (
    (team_id is null and owner_id = auth.uid())
    or (team_id is not null and public.coval_team_role(team_id) is not null)
  );
drop policy if exists "members add their own busy time" on public.coval_events;
create policy "members add their own busy time"
  on public.coval_events for insert to authenticated
  with check (owner_id = auth.uid() and team_id is null);
drop policy if exists "owners delete their events" on public.coval_events;
create policy "owners delete their events"
  on public.coval_events for delete to authenticated
  using (owner_id = auth.uid() and (team_id is null or public.coval_team_role(team_id) is not null));

drop policy if exists "attendees follow event visibility" on public.coval_event_attendees;
create policy "attendees follow event visibility"
  on public.coval_event_attendees for select to authenticated
  using (exists (select 1 from public.coval_events e where e.id = event_id));

grant select, insert, update, delete on public.coval_availability to authenticated;
grant select, insert, delete on public.coval_events to authenticated;
grant select on public.coval_event_attendees to authenticated;

alter table public.coval_notifications add column if not exists event_id uuid references public.coval_events(id) on delete cascade;
alter table public.coval_notifications drop constraint if exists coval_notifications_kind_check;
alter table public.coval_notifications add constraint coval_notifications_kind_check
  check (kind in ('connection', 'team_invite', 'post_interest', 'interest_accepted', 'meeting_invite'));

create or replace function public.coval_schedule_meeting(team uuid, meeting_title text, starts timestamptz, ends timestamptz, invitees uuid[])
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  meeting uuid;
  chat uuid;
begin
  if public.coval_team_role(team) is null then
    raise exception 'Only team members can schedule team meetings.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(meeting_title, ''))) not between 1 and 120 then
    raise exception 'Give the meeting a title of up to 120 characters.' using errcode = '22023';
  end if;
  if starts is null or ends is null or ends <= starts or ends > starts + interval '12 hours' or starts < now() - interval '1 day' then
    raise exception 'Choose a meeting time in the future, up to 12 hours long.' using errcode = '22023';
  end if;
  insert into public.coval_events (owner_id, team_id, title, starts_at, ends_at)
  values (current_user_id, team, btrim(meeting_title), starts, ends) returning id into meeting;
  insert into public.coval_event_attendees (event_id, user_id, status) values (meeting, current_user_id, 'accepted');
  insert into public.coval_event_attendees (event_id, user_id)
  select meeting, m.user_id from public.coval_team_members m
  where m.team_id = team and m.status = 'active' and m.user_id = any(coalesce(invitees, '{}')) and m.user_id <> current_user_id;
  insert into public.coval_notifications (recipient_id, actor_id, kind, team_id, event_id)
  select a.user_id, current_user_id, 'meeting_invite', team, meeting
  from public.coval_event_attendees a where a.event_id = meeting and a.user_id <> current_user_id;
  select id into chat from public.coval_conversations where team_id = team;
  if chat is not null then
    insert into public.coval_messages (conversation_id, sender_id, content)
    values (chat, current_user_id, 'coval:meeting:' || meeting::text || E'\n' || btrim(meeting_title));
  end if;
  return meeting;
end;
$$;

create or replace function public.coval_respond_meeting(meeting uuid, accept boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.coval_event_attendees a set status = case when accept then 'accepted' else 'declined' end
  from public.coval_events e
  where a.event_id = meeting and a.user_id = auth.uid() and e.id = a.event_id and public.coval_team_role(e.team_id) is not null;
  return found;
end;
$$;

-- The team's calendar: this team's meetings in full, everything else only as busy time.
create or replace function public.coval_team_calendar(team uuid, from_ts timestamptz, to_ts timestamptz)
returns table (user_id uuid, event_id uuid, kind text, title text, starts_at timestamptz, ends_at timestamptz, status text)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if public.coval_team_role(team) is null then
    raise exception 'Calendars are only visible to team members.' using errcode = '42501';
  end if;
  if from_ts is null or to_ts is null or to_ts <= from_ts or to_ts > from_ts + interval '62 days' then
    raise exception 'Choose a date range of up to 62 days.' using errcode = '22023';
  end if;
  return query
    select a.user_id,
           case when e.team_id = team then e.id end,
           case when e.team_id = team then 'meeting' else 'busy' end,
           case when e.team_id = team then e.title else 'Busy' end,
           e.starts_at, e.ends_at, a.status
    from public.coval_event_attendees a
    join public.coval_events e on e.id = a.event_id
    join public.coval_team_members m on m.team_id = team and m.user_id = a.user_id and m.status = 'active'
    where e.starts_at < to_ts and e.ends_at > from_ts and a.status <> 'declined'
    union all
    select e.owner_id, case when e.owner_id = auth.uid() then e.id end, 'busy',
           case when e.owner_id = auth.uid() then e.title else 'Busy' end, e.starts_at, e.ends_at, 'accepted'
    from public.coval_events e
    join public.coval_team_members m on m.team_id = team and m.user_id = e.owner_id and m.status = 'active'
    where e.team_id is null and e.starts_at < to_ts and e.ends_at > from_ts
    order by 5;
end;
$$;

revoke all on function public.coval_schedule_meeting(uuid, text, timestamptz, timestamptz, uuid[]) from public, anon;
revoke all on function public.coval_respond_meeting(uuid, boolean) from public, anon;
revoke all on function public.coval_team_calendar(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.coval_schedule_meeting(uuid, text, timestamptz, timestamptz, uuid[]) to authenticated;
grant execute on function public.coval_respond_meeting(uuid, boolean) to authenticated;
grant execute on function public.coval_team_calendar(uuid, timestamptz, timestamptz) to authenticated;

-- ===== Voice-call signalling (the audio itself goes browser to browser) =====

create table if not exists public.coval_call_signals (
  id bigint generated always as identity primary key,
  call_id uuid not null,
  from_user uuid not null default auth.uid() references auth.users(id) on delete cascade,
  to_user uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('offer', 'answer', 'ice', 'decline', 'hangup')),
  payload jsonb not null default '{}'::jsonb check (octet_length(payload::text) <= 20000),
  created_at timestamptz not null default now(),
  check (from_user <> to_user)
);
create index if not exists coval_call_signals_to_idx on public.coval_call_signals (to_user, id);

alter table public.coval_call_signals enable row level security;
drop policy if exists "callers read their own signals" on public.coval_call_signals;
create policy "callers read their own signals"
  on public.coval_call_signals for select to authenticated
  using (to_user = auth.uid() or from_user = auth.uid());
drop policy if exists "members signal people they can reach" on public.coval_call_signals;
create policy "members signal people they can reach"
  on public.coval_call_signals for insert to authenticated
  with check (from_user = auth.uid() and public.coval_can_reach(to_user));
drop policy if exists "callers clear their own signals" on public.coval_call_signals;
create policy "callers clear their own signals"
  on public.coval_call_signals for delete to authenticated
  using (to_user = auth.uid() or from_user = auth.uid());
grant select, insert, delete on public.coval_call_signals to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'coval_call_signals'
     ) then
    alter publication supabase_realtime add table public.coval_call_signals;
  end if;
end;
$$;


-- Tell the API about the new tables straight away.
notify pgrst, 'reload schema';

select 'COVAL database update finished' as result;
