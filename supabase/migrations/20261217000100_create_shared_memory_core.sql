-- Workspace-scoped shared memory core.
-- Memory content is encrypted by the application; this schema stores ciphertext only.

create table public.shared_memories (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  memory_key text not null,
  category text not null check (category in ('fact', 'preference', 'decision', 'project', 'procedure')),
  content_cipher text not null,
  iv text not null,
  auth_tag text not null,
  enc_version integer not null default 1,
  current_version integer not null default 1 check (current_version > 0),
  confidence real not null default 0.5 check (confidence >= 0 and confidence <= 1),
  importance smallint not null default 3 check (importance between 1 and 5),
  source_platform text not null,
  source_conversation_id text null,
  source_message_id text null,
  source_actor_ref text null,
  status text not null default 'active'
    check (status in ('active', 'pending_review', 'superseded', 'deleted')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_shared_memories_workspace_key unique (workspace_id, memory_key)
);

create index idx_shared_memories_workspace_status_updated
  on public.shared_memories (workspace_id, status, updated_at desc);

create table public.shared_memory_versions (
  id uuid primary key default gen_random_uuid(),
  memory_id uuid not null references public.shared_memories(id) on delete cascade,
  workspace_id text not null,
  version integer not null check (version > 0),
  category text not null check (category in ('fact', 'preference', 'decision', 'project', 'procedure')),
  content_cipher text not null,
  iv text not null,
  auth_tag text not null,
  enc_version integer not null default 1,
  confidence real not null check (confidence >= 0 and confidence <= 1),
  importance smallint not null check (importance between 1 and 5),
  source_platform text not null,
  source_conversation_id text null,
  source_message_id text null,
  source_actor_ref text null,
  created_by_actor_ref text null,
  created_at timestamptz not null default now(),
  constraint uq_shared_memory_version unique (memory_id, version)
);

create index idx_shared_memory_versions_workspace_memory
  on public.shared_memory_versions (workspace_id, memory_id, version desc);

create table public.shared_memory_proposals (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  memory_id uuid null references public.shared_memories(id) on delete cascade,
  operation text not null check (operation in ('propose_update', 'delete')),
  proposed_content_cipher text null,
  proposed_content_iv text null,
  proposed_content_auth_tag text null,
  enc_version integer not null default 1,
  category text null check (category is null or category in ('fact', 'preference', 'decision', 'project', 'procedure')),
  confidence real null check (confidence is null or (confidence >= 0 and confidence <= 1)),
  importance smallint null check (importance is null or importance between 1 and 5),
  source_platform text not null,
  source_conversation_id text null,
  source_message_id text null,
  proposer_actor_ref text null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  reviewer_actor_ref text null,
  reviewed_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ck_shared_memory_proposal_payload check (
    (operation = 'delete' and proposed_content_cipher is null and proposed_content_iv is null and proposed_content_auth_tag is null)
    or
    (operation = 'propose_update' and proposed_content_cipher is not null and proposed_content_iv is not null and proposed_content_auth_tag is not null)
  )
);

create index idx_shared_memory_proposals_workspace_status_created
  on public.shared_memory_proposals (workspace_id, status, created_at);

create table public.shared_memory_audit_events (
  id bigserial primary key,
  workspace_id text not null,
  memory_id uuid null,
  proposal_id uuid null,
  event_type text not null,
  actor_ref text null,
  outcome text not null,
  created_at timestamptz not null default now()
);

create index idx_shared_memory_audit_workspace_created
  on public.shared_memory_audit_events (workspace_id, created_at desc);

alter table public.shared_memories enable row level security;
alter table public.shared_memory_versions enable row level security;
alter table public.shared_memory_proposals enable row level security;
alter table public.shared_memory_audit_events enable row level security;

-- Backend uses the Supabase service-role key. Explicit workspace predicates
-- remain mandatory in the repository because service-role access bypasses RLS.


-- Mutations that span multiple rows are implemented as database functions so
-- the version snapshot, active record, proposal status, and audit event commit
-- or roll back together. The backend invokes these with the service-role key.
create or replace function public.approve_shared_memory_proposal_atomic(
  p_workspace_id text,
  p_proposal_id uuid,
  p_actor_ref text,
  p_expected_version integer,
  p_category text,
  p_content_cipher text,
  p_iv text,
  p_auth_tag text,
  p_enc_version integer,
  p_confidence real,
  p_importance smallint,
  p_source_platform text,
  p_source_conversation_id text,
  p_source_message_id text,
  p_source_actor_ref text
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_proposal public.shared_memory_proposals%rowtype;
  v_current public.shared_memories%rowtype;
  v_now timestamptz := now();
begin
  select * into v_proposal
  from public.shared_memory_proposals
  where workspace_id = p_workspace_id
    and id = p_proposal_id
    and status = 'pending'
    and operation = 'propose_update'
  for update;

  if not found then
    return false;
  end if;

  select * into v_current
  from public.shared_memories
  where workspace_id = p_workspace_id
    and id = v_proposal.memory_id
    and status = 'active'
  for update;

  if not found then
    raise exception 'Shared memory proposal target is unavailable';
  end if;

  if v_current.current_version <> p_expected_version then
    raise exception 'Shared memory changed while proposal was being approved';
  end if;

  insert into public.shared_memory_versions (
    memory_id, workspace_id, version, category,
    content_cipher, iv, auth_tag, enc_version,
    confidence, importance, source_platform,
    source_conversation_id, source_message_id, source_actor_ref,
    created_by_actor_ref
  ) values (
    v_current.id, p_workspace_id, v_current.current_version, v_current.category,
    v_current.content_cipher, v_current.iv, v_current.auth_tag, v_current.enc_version,
    v_current.confidence, v_current.importance, v_current.source_platform,
    v_current.source_conversation_id, v_current.source_message_id, v_current.source_actor_ref,
    p_actor_ref
  );

  update public.shared_memories
  set category = p_category,
      content_cipher = p_content_cipher,
      iv = p_iv,
      auth_tag = p_auth_tag,
      enc_version = p_enc_version,
      current_version = v_current.current_version + 1,
      confidence = p_confidence,
      importance = p_importance,
      source_platform = p_source_platform,
      source_conversation_id = p_source_conversation_id,
      source_message_id = p_source_message_id,
      source_actor_ref = p_source_actor_ref,
      updated_at = v_now
  where workspace_id = p_workspace_id
    and id = v_current.id;

  update public.shared_memory_proposals
  set status = 'approved',
      reviewer_actor_ref = p_actor_ref,
      reviewed_at = v_now,
      updated_at = v_now
  where workspace_id = p_workspace_id
    and id = p_proposal_id
    and status = 'pending';

  insert into public.shared_memory_audit_events (
    workspace_id, memory_id, proposal_id, event_type, actor_ref, outcome
  ) values (
    p_workspace_id, v_current.id, p_proposal_id,
    'memory_update_approved', p_actor_ref, 'success'
  );

  return true;
end;
$$;

create or replace function public.delete_shared_memory_atomic(
  p_workspace_id text,
  p_memory_id uuid,
  p_actor_ref text
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_deleted_id uuid;
begin
  delete from public.shared_memories
  where workspace_id = p_workspace_id
    and id = p_memory_id
  returning id into v_deleted_id;

  if v_deleted_id is null then
    return false;
  end if;

  insert into public.shared_memory_audit_events (
    workspace_id, memory_id, event_type, actor_ref, outcome
  ) values (
    p_workspace_id, v_deleted_id, 'memory_deleted', p_actor_ref, 'success'
  );

  return true;
end;
$$;

-- These functions are intended for the trusted backend only.
revoke all on function public.approve_shared_memory_proposal_atomic(
  text, uuid, text, integer, text, text, text, text, integer, real, smallint,
  text, text, text, text
) from public, anon, authenticated;
revoke all on function public.delete_shared_memory_atomic(text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.approve_shared_memory_proposal_atomic(
  text, uuid, text, integer, text, text, text, text, integer, real, smallint,
  text, text, text, text
) to service_role;
grant execute on function public.delete_shared_memory_atomic(text, uuid, text)
  to service_role;
