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
