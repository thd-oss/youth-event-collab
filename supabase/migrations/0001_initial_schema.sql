-- Youth Event TF Collaboration Hub - Initial Supabase Schema
-- Supports: Google OAuth + Invite Code onboarding, Zero-Hardcoding JSONB SSOT snapshots,
-- Web Push subscriptions, idempotent scheduled reminder dispatch, and private .ics calendar feeds.

create extension if not exists pgcrypto;

-- 1. Workspaces
create table if not exists public.workspaces (
  id text primary key,
  name text not null,
  subtitle text not null default '',
  created_at timestamptz not null default now()
);

-- 2. Members (linked to Supabase Auth user after Google OAuth + Invite Code)
create table if not exists public.members (
  id text primary key,
  workspace_id text not null references public.workspaces(id) on delete cascade,
  auth_user_id uuid unique references auth.users(id) on delete set null,
  name text not null,
  email text not null,
  avatar_color text not null default 'blue',
  ical_token text not null unique default ('ical_' || encode(gen_random_bytes(16), 'hex')),
  push_enabled boolean not null default false,
  joined_at timestamptz not null default now()
);

create index if not exists idx_members_workspace on public.members(workspace_id);
create index if not exists idx_members_auth_user on public.members(auth_user_id);

-- 3. Invite Codes
create table if not exists public.invite_codes (
  id text primary key,
  workspace_id text not null references public.workspaces(id) on delete cascade,
  code text not null unique,
  label text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- 4. Workspace Snapshot SSOT (stores FiscalTerms, StandingRoleDefs, TfRoleDefs, Phases, Events, Tasks, Rules, Templates)
create table if not exists public.workspace_snapshots (
  workspace_id text primary key references public.workspaces(id) on delete cascade,
  snapshot jsonb not null,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

-- 5. Web Push Subscriptions per device
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  member_id text not null references public.members(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  updated_at timestamptz not null default now(),
  unique(member_id, endpoint)
);

-- 6. Scheduled Reminder Deduplication Log (Idempotency Key)
create table if not exists public.notification_dispatch_dedup (
  idempotency_key text primary key,
  workspace_id text not null references public.workspaces(id) on delete cascade,
  dispatched_at timestamptz not null default now()
);

-- Enable Row Level Security
alter table public.workspaces enable row level security;
alter table public.members enable row level security;
alter table public.invite_codes enable row level security;
alter table public.workspace_snapshots enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.notification_dispatch_dedup enable row level security;

-- Helper: current authenticated user's workspace_id
create or replace function public.current_user_workspace_id()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select workspace_id
  from public.members
  where auth_user_id = auth.uid()
  limit 1;
$$;

-- RLS Policies
create policy "workspace_members_read_workspace"
  on public.workspaces for select
  using (id = public.current_user_workspace_id());

create policy "workspace_members_read_members"
  on public.members for select
  using (workspace_id = public.current_user_workspace_id());

create policy "member_manage_own_push_subscriptions"
  on public.push_subscriptions for all
  using (
    member_id in (
      select id from public.members where auth_user_id = auth.uid()
    )
  )
  with check (
    member_id in (
      select id from public.members where auth_user_id = auth.uid()
    )
  );

create policy "workspace_members_read_snapshot"
  on public.workspace_snapshots for select
  using (workspace_id = public.current_user_workspace_id());

-- RPC 1: Join workspace using an active invite code after Google OAuth sign-in
create or replace function public.join_workspace_by_invite_code(
  p_invite_code text,
  p_display_name text,
  p_email text
)
returns public.members
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_invite public.invite_codes%rowtype;
  v_member public.members%rowtype;
  v_new_id text;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.';
  end if;

  select * into v_invite
  from public.invite_codes
  where upper(code) = upper(trim(p_invite_code))
    and is_active = true
  limit 1;

  if not found then
    raise exception '유효하지 않거나 비활성화된 초대 코드입니다.';
  end if;

  select * into v_member
  from public.members
  where auth_user_id = v_uid
    and workspace_id = v_invite.workspace_id
  limit 1;

  if found then
    return v_member;
  end if;

  v_new_id := 'mem_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

  insert into public.members (id, workspace_id, auth_user_id, name, email)
  values (
    v_new_id,
    v_invite.workspace_id,
    v_uid,
    coalesce(nullif(trim(p_display_name), ''), '새 리더'),
    coalesce(nullif(trim(p_email), ''), 'member@youth.church')
  )
  returning * into v_member;

  -- Append member to JSONB snapshot members array as well
  update public.workspace_snapshots
  set snapshot = jsonb_set(
        snapshot,
        '{members}',
        coalesce(snapshot->'members', '[]'::jsonb) || jsonb_build_object(
          'id', v_member.id,
          'workspaceId', v_member.workspace_id,
          'name', v_member.name,
          'email', v_member.email,
          'avatarColor', v_member.avatar_color,
          'icalToken', v_member.ical_token,
          'pushEnabled', v_member.push_enabled,
          'joinedAt', v_member.joined_at
        )
      ),
      updated_by = v_uid,
      updated_at = now()
  where workspace_id = v_invite.workspace_id;

  return v_member;
end;
$$;

-- RPC 2: Load current user's workspace snapshot
create or replace function public.get_workspace_snapshot()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws_id text := public.current_user_workspace_id();
  v_snap jsonb;
begin
  if v_ws_id is null then
    return null;
  end if;

  select snapshot into v_snap
  from public.workspace_snapshots
  where workspace_id = v_ws_id;

  return v_snap;
end;
$$;

-- RPC 3: Sync workspace snapshot & mirror invite codes + member ical_tokens for Edge Functions
create or replace function public.sync_workspace_snapshot(p_snapshot jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws_id text := public.current_user_workspace_id();
  v_inv jsonb;
  v_mem jsonb;
begin
  if v_ws_id is null then
    raise exception '워크스페이스 권한이 없습니다.';
  end if;

  if (p_snapshot->'workspace'->>'id') is distinct from v_ws_id then
    raise exception '다른 워크스페이스 스냅샷을 덮어쓸 수 없습니다.';
  end if;

  insert into public.workspace_snapshots (workspace_id, snapshot, updated_by, updated_at)
  values (v_ws_id, p_snapshot, auth.uid(), now())
  on conflict (workspace_id)
  do update set
    snapshot = excluded.snapshot,
    updated_by = auth.uid(),
    updated_at = now();

  -- Mirror invite codes for invite-code onboarding RPC
  for v_inv in select * from jsonb_array_elements(coalesce(p_snapshot->'inviteCodes', '[]'::jsonb))
  loop
    insert into public.invite_codes (id, workspace_id, code, label, is_active)
    values (
      v_inv->>'id',
      v_ws_id,
      upper(v_inv->>'code'),
      coalesce(v_inv->>'label', ''),
      coalesce((v_inv->>'isActive')::boolean, true)
    )
    on conflict (id) do update set
      code = excluded.code,
      label = excluded.label,
      is_active = excluded.is_active;
  end loop;

  -- Mirror member ical_token updates so ical-feed Edge Function stays in sync
  for v_mem in select * from jsonb_array_elements(coalesce(p_snapshot->'members', '[]'::jsonb))
  loop
    update public.members
    set
      name = coalesce(v_mem->>'name', name),
      ical_token = coalesce(v_mem->>'icalToken', ical_token),
      push_enabled = coalesce((v_mem->>'pushEnabled')::boolean, push_enabled)
    where id = v_mem->>'id'
      and workspace_id = v_ws_id;
  end loop;
end;
$$;

-- Optional pg_cron schedule example (enable pg_cron & pg_net in Supabase Dashboard first):
-- select cron.schedule(
--   'youth-collab-hourly-reminders',
--   '0 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/dispatch-reminders',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'Authorization', 'Bearer <YOUR_SERVICE_ROLE_KEY>'
--     ),
--     body := jsonb_build_object('mode', 'cron')
--   );
--   $$
-- );
