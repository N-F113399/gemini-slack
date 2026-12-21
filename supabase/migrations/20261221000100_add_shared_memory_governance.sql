-- Phase F-4: workspace governance and per-user transparency controls.
create table public.shared_memory_workspace_settings (
  workspace_id text primary key,
  enabled boolean not null default false,
  notice_version integer not null default 1 check (notice_version > 0),
  updated_by_actor_ref text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.shared_memory_user_preferences (
  workspace_id text not null,
  platform text not null,
  actor_ref text not null,
  notice_version integer not null default 0,
  notice_delivered_at timestamptz null,
  notice_claimed_at timestamptz null,
  opted_out boolean not null default false,
  updated_by_actor_ref text null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, platform, actor_ref)
);

create index idx_shared_memory_user_preferences_workspace
  on public.shared_memory_user_preferences (workspace_id, platform);

alter table public.shared_memory_workspace_settings enable row level security;
alter table public.shared_memory_user_preferences enable row level security;

create or replace function public.set_shared_memory_workspace_enabled_atomic(
  p_workspace_id text, p_enabled boolean, p_actor_ref text
) returns boolean language plpgsql set search_path = '' as $$
begin
  insert into public.shared_memory_workspace_settings (
    workspace_id, enabled, updated_by_actor_ref, updated_at
  ) values (p_workspace_id, p_enabled, p_actor_ref, now())
  on conflict (workspace_id) do update
  set enabled = excluded.enabled,
      updated_by_actor_ref = excluded.updated_by_actor_ref,
      updated_at = now();

  insert into public.shared_memory_audit_events (
    workspace_id, event_type, actor_ref, outcome
  ) values (
    p_workspace_id,
    case when p_enabled then 'workspace_memory_enabled' else 'workspace_memory_disabled' end,
    p_actor_ref, 'success'
  );
  return true;
end;
$$;

create or replace function public.set_shared_memory_user_opt_out_atomic(
  p_workspace_id text, p_platform text, p_actor_ref text,
  p_opted_out boolean, p_updated_by_actor_ref text
) returns boolean language plpgsql set search_path = '' as $$
begin
  insert into public.shared_memory_user_preferences (
    workspace_id, platform, actor_ref, opted_out, updated_by_actor_ref, updated_at
  ) values (
    p_workspace_id, p_platform, p_actor_ref, p_opted_out, p_updated_by_actor_ref, now()
  )
  on conflict (workspace_id, platform, actor_ref) do update
  set opted_out = excluded.opted_out,
      updated_by_actor_ref = excluded.updated_by_actor_ref,
      updated_at = now();

  insert into public.shared_memory_audit_events (
    workspace_id, event_type, actor_ref, outcome
  ) values (
    p_workspace_id,
    case when p_opted_out then 'user_memory_opted_out' else 'user_memory_opted_in' end,
    p_updated_by_actor_ref, 'success'
  );
  return true;
end;
$$;


create or replace function public.claim_shared_memory_notice_atomic(
  p_workspace_id text, p_platform text, p_actor_ref text, p_notice_version integer
) returns boolean language plpgsql set search_path = '' as $func$
declare v_count integer;
begin
  insert into public.shared_memory_user_preferences (
    workspace_id, platform, actor_ref, updated_at
  ) values (p_workspace_id, p_platform, p_actor_ref, now())
  on conflict (workspace_id, platform, actor_ref) do nothing;

  update public.shared_memory_user_preferences
  set notice_claimed_at = now(), updated_at = now()
  where workspace_id = p_workspace_id
    and platform = p_platform
    and actor_ref = p_actor_ref
    and (notice_version < p_notice_version or notice_delivered_at is null)
    and (notice_claimed_at is null or notice_claimed_at < now() - interval '1 minute');
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$func$;

create or replace function public.release_shared_memory_notice_claim_atomic(
  p_workspace_id text, p_platform text, p_actor_ref text
) returns boolean language plpgsql set search_path = '' as $func$
begin
  update public.shared_memory_user_preferences
  set notice_claimed_at = null, updated_at = now()
  where workspace_id = p_workspace_id and platform = p_platform and actor_ref = p_actor_ref;
  return true;
end;
$func$;

create or replace function public.mark_shared_memory_notice_delivered_atomic(
  p_workspace_id text, p_platform text, p_actor_ref text, p_notice_version integer
) returns boolean language plpgsql set search_path = '' as $$
begin
  insert into public.shared_memory_user_preferences (
    workspace_id, platform, actor_ref, notice_version, notice_delivered_at, updated_at
  ) values (
    p_workspace_id, p_platform, p_actor_ref, p_notice_version, now(), now()
  )
  on conflict (workspace_id, platform, actor_ref) do update
  set notice_version = excluded.notice_version,
      notice_delivered_at = excluded.notice_delivered_at,
      notice_claimed_at = null,
      updated_at = now();
  return true;
end;
$$;

create or replace function public.reject_shared_memory_proposal_atomic(
  p_workspace_id text, p_proposal_id uuid, p_actor_ref text
) returns boolean language plpgsql set search_path = '' as $$
declare v_memory_id uuid;
begin
  update public.shared_memory_proposals
  set status = 'rejected', reviewer_actor_ref = p_actor_ref,
      reviewed_at = now(), updated_at = now()
  where workspace_id = p_workspace_id and id = p_proposal_id and status = 'pending'
  returning memory_id into v_memory_id;
  if not found then return false; end if;

  insert into public.shared_memory_audit_events (
    workspace_id, memory_id, proposal_id, event_type, actor_ref, outcome
  ) values (
    p_workspace_id, v_memory_id, p_proposal_id,
    'memory_update_rejected', p_actor_ref, 'success'
  );
  return true;
end;
$$;

revoke all on function public.set_shared_memory_workspace_enabled_atomic(text, boolean, text)
  from public, anon, authenticated;
revoke all on function public.set_shared_memory_user_opt_out_atomic(text, text, text, boolean, text)
  from public, anon, authenticated;
revoke all on function public.claim_shared_memory_notice_atomic(text, text, text, integer)
  from public, anon, authenticated;
revoke all on function public.release_shared_memory_notice_claim_atomic(text, text, text)
  from public, anon, authenticated;
revoke all on function public.mark_shared_memory_notice_delivered_atomic(text, text, text, integer)
  from public, anon, authenticated;
revoke all on function public.reject_shared_memory_proposal_atomic(text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.set_shared_memory_workspace_enabled_atomic(text, boolean, text) to service_role;
grant execute on function public.set_shared_memory_user_opt_out_atomic(text, text, text, boolean, text) to service_role;
grant execute on function public.claim_shared_memory_notice_atomic(text, text, text, integer) to service_role;
grant execute on function public.release_shared_memory_notice_claim_atomic(text, text, text) to service_role;
grant execute on function public.mark_shared_memory_notice_delivered_atomic(text, text, text, integer) to service_role;
grant execute on function public.reject_shared_memory_proposal_atomic(text, uuid, text) to service_role;
