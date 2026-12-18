-- Keyed lexical search index for encrypted workspace memories.
-- Only HMAC digests are stored; plaintext tokens and queries are never persisted.

alter table public.shared_memories
  add column if not exists search_tokens text[] not null default '{}';

create index if not exists idx_shared_memories_search_tokens
  on public.shared_memories using gin (search_tokens);

-- Replace the approval RPC so approved content updates also refresh the
-- application-generated keyed token digests in the same transaction.
drop function if exists public.approve_shared_memory_proposal_atomic(
  text, uuid, text, integer, text, text, text, text, integer, real, smallint,
  text, text, text, text
);

create function public.approve_shared_memory_proposal_atomic(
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
  p_source_actor_ref text,
  p_search_tokens text[]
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

  if not found then return false; end if;

  select * into v_current
  from public.shared_memories
  where workspace_id = p_workspace_id
    and id = v_proposal.memory_id
    and status = 'active'
  for update;

  if not found then raise exception 'Shared memory proposal target is unavailable'; end if;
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
      search_tokens = coalesce(p_search_tokens, '{}'),
      updated_at = v_now
  where workspace_id = p_workspace_id and id = v_current.id;

  update public.shared_memory_proposals
  set status = 'approved', reviewer_actor_ref = p_actor_ref,
      reviewed_at = v_now, updated_at = v_now
  where workspace_id = p_workspace_id and id = p_proposal_id and status = 'pending';

  insert into public.shared_memory_audit_events (
    workspace_id, memory_id, proposal_id, event_type, actor_ref, outcome
  ) values (
    p_workspace_id, v_current.id, p_proposal_id,
    'memory_update_approved', p_actor_ref, 'success'
  );
  return true;
end;
$$;

revoke all on function public.approve_shared_memory_proposal_atomic(
  text, uuid, text, integer, text, text, text, text, integer, real, smallint,
  text, text, text, text, text[]
) from public, anon, authenticated;
grant execute on function public.approve_shared_memory_proposal_atomic(
  text, uuid, text, integer, text, text, text, text, integer, real, smallint,
  text, text, text, text, text[]
) to service_role;
