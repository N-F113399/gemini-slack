import crypto from "node:crypto";
import { encryptMemoryContent, decryptMemoryContent } from "../services/memory/memoryCrypto.js";
import { validateMemoryCandidate } from "../services/memory/memoryPolicy.js";
import { createMemorySearchDigests } from "../services/memory/memorySearchIndex.js";

let supabasePromise;

async function getSupabase() {
  if (!supabasePromise) {
    supabasePromise = import("../services/db.js").then(module => module.default);
  }
  return supabasePromise;
}

function requireWorkspaceId(workspaceId) {
  if (typeof workspaceId !== "string" || !workspaceId.trim() || workspaceId.length > 255) {
    throw new TypeError("A verified workspaceId is required");
  }
  return workspaceId;
}

function requireAdmin(actor) {
  if (actor?.isWorkspaceAdmin !== true || typeof actor?.ref !== "string" || !actor.ref) {
    throw new Error("Workspace administrator authorization is required");
  }
}

function memoryAadScope(row, version = row.current_version || 1) {
  return { workspaceId: row.workspace_id, memoryId: row.id, version };
}

function toPublicMemory(row) {
  const content = decryptMemoryContent(row, memoryAadScope(row));
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    memoryKey: row.memory_key,
    category: row.category,
    content,
    confidence: row.confidence,
    importance: row.importance,
    sourcePlatform: row.source_platform,
    sourceConversationId: row.source_conversation_id,
    sourceMessageId: row.source_message_id,
    status: row.status,
    version: row.current_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createSharedMemory({ workspaceId, candidate, source }) {
  const scope = requireWorkspaceId(workspaceId);
  const validation = validateMemoryCandidate(candidate);
  if (!validation.valid) {
    throw new TypeError(`Invalid memory candidate: ${validation.errors.join(", ")}`);
  }
  if (!source || typeof source.platform !== "string" || !source.platform.trim()) {
    throw new TypeError("Memory source platform is required");
  }
  const supabase = await getSupabase();
  const id = crypto.randomUUID();
  const encrypted = encryptMemoryContent(candidate.content, {
    workspaceId: scope, memoryId: id, version: 1,
  });
  const row = {
    id,
    workspace_id: scope,
    memory_key: candidate.memory_key,
    category: candidate.category,
    ...encrypted,
    current_version: 1,
    confidence: candidate.confidence,
    importance: candidate.importance,
    source_platform: source.platform,
    source_conversation_id: source.conversationId || null,
    source_message_id: source.messageId || null,
    source_actor_ref: source.actorRef || null,
    status: "active",
    search_tokens: createMemorySearchDigests(candidate.content),
  };
  const { data, error } = await supabase
    .from("shared_memories")
    .insert(row)
    .select("*")
    .single();
  if (error) {
    if (error.code === "23505") {
      throw new Error("A memory with this key already exists in the workspace");
    }
    throw new Error("Failed to create shared memory");
  }
  return toPublicMemory(data);
}

export async function getSharedMemory({ workspaceId, memoryId }) {
  const scope = requireWorkspaceId(workspaceId);
  if (typeof memoryId !== "string" || !memoryId) throw new TypeError("memoryId is required");
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from("shared_memories")
    .select("*")
    .eq("workspace_id", scope)
    .eq("id", memoryId)
    .eq("status", "active")
    .maybeSingle();
  if (error) throw new Error("Failed to retrieve shared memory");
  return data ? toPublicMemory(data) : null;
}

export async function listSharedMemories({ workspaceId, limit = 50, offset = 0 }) {
  const scope = requireWorkspaceId(workspaceId);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new TypeError("limit must be between 1 and 100");
  }
  if (!Number.isInteger(offset) || offset < 0) throw new TypeError("offset must be non-negative");
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from("shared_memories")
    .select("*")
    .eq("workspace_id", scope)
    .eq("status", "active")
    .order("updated_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw new Error("Failed to list shared memories");
  return (data || []).map(toPublicMemory);
}

export async function searchSharedMemories({ workspaceId, tokenDigests, limit = 100, signal } = {}) {
  const scope = requireWorkspaceId(workspaceId);
  if (!Array.isArray(tokenDigests) || tokenDigests.length === 0 || tokenDigests.length > 64
    || tokenDigests.some(token => typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))) {
    throw new TypeError("A bounded list of memory search digests is required");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new TypeError("limit must be between 1 and 100");
  }
  const supabase = await getSupabase();
  let query = supabase
    .from("shared_memories")
    .select("*")
    .eq("workspace_id", scope)
    .eq("status", "active")
    .overlaps("search_tokens", tokenDigests)
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (signal && typeof query.abortSignal === "function") query = query.abortSignal(signal);
  const { data, error } = await query;
  if (error) throw new Error("Failed to search shared memories");
  const rows = data || [];
  if (rows.length > 0) return rows.map(toPublicMemory);

  // Legacy records created before the search-index migration have an empty
  // search_tokens array. Only scan a bounded recent window within this workspace.
  let fallback = supabase
    .from("shared_memories")
    .select("*")
    .eq("workspace_id", scope)
    .eq("status", "active")
    .contains("search_tokens", [])
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (signal && typeof fallback.abortSignal === "function") fallback = fallback.abortSignal(signal);
  const { data: legacyRows, error: fallbackError } = await fallback;
  if (fallbackError) throw new Error("Failed to retrieve legacy shared memories");
  return (legacyRows || []).map(toPublicMemory);
}

export async function proposeSharedMemoryUpdate({ workspaceId, memoryId, candidate, source }) {
  const scope = requireWorkspaceId(workspaceId);
  if (typeof memoryId !== "string" || !memoryId) throw new TypeError("memoryId is required");
  const validation = validateMemoryCandidate(candidate);
  if (!validation.valid) {
    throw new TypeError(`Invalid memory candidate: ${validation.errors.join(", ")}`);
  }
  if (!source || typeof source.platform !== "string" || !source.platform.trim()) {
    throw new TypeError("Memory source platform is required");
  }
  const supabase = await getSupabase();
  const { data: existing, error: lookupError } = await supabase
    .from("shared_memories")
    .select("id")
    .eq("workspace_id", scope)
    .eq("id", memoryId)
    .eq("status", "active")
    .maybeSingle();
  if (lookupError) throw new Error("Failed to validate shared memory proposal target");
  if (!existing) return null;

  const encrypted = encryptMemoryContent(candidate.content, {
    workspaceId: scope, memoryId, version: 1,
  });
  const { data, error } = await supabase
    .from("shared_memory_proposals")
    .insert({
      workspace_id: scope,
      memory_id: memoryId,
      operation: "propose_update",
      proposed_content_cipher: encrypted.content_cipher,
      proposed_content_iv: encrypted.iv,
      proposed_content_auth_tag: encrypted.auth_tag,
      enc_version: encrypted.enc_version,
      category: candidate.category,
      confidence: candidate.confidence,
      importance: candidate.importance,
      source_platform: source.platform,
      source_conversation_id: source.conversationId || null,
      source_message_id: source.messageId || null,
      proposer_actor_ref: source.actorRef || null,
      status: "pending",
    })
    .select("id, workspace_id, memory_id, operation, status, created_at")
    .single();
  if (error) throw new Error("Failed to create shared memory proposal");
  return data;
}

export async function deleteSharedMemory({ workspaceId, memoryId, actor }) {
  const scope = requireWorkspaceId(workspaceId);
  requireAdmin(actor);
  if (typeof memoryId !== "string" || !memoryId) throw new TypeError("memoryId is required");
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc("delete_shared_memory_atomic", {
    p_workspace_id: scope,
    p_memory_id: memoryId,
    p_actor_ref: actor.ref,
  });
  if (error) throw new Error("Failed to delete shared memory atomically");
  return data === true;
}

export async function approveSharedMemoryProposal({ workspaceId, proposalId, actor }) {
  const scope = requireWorkspaceId(workspaceId);
  requireAdmin(actor);
  if (typeof proposalId !== "string" || !proposalId) throw new TypeError("proposalId is required");
  const supabase = await getSupabase();

  // Read the proposal and current row to prepare encryption outside SQL.
  // The RPC locks both rows and checks the expected version before any write.
  const { data: proposal, error: proposalLookupError } = await supabase
    .from("shared_memory_proposals")
    .select("*")
    .eq("workspace_id", scope)
    .eq("id", proposalId)
    .eq("status", "pending")
    .maybeSingle();
  if (proposalLookupError) throw new Error("Failed to retrieve shared memory proposal");
  if (!proposal) return false;

  const { data: current, error: currentError } = await supabase
    .from("shared_memories")
    .select("*")
    .eq("workspace_id", scope)
    .eq("id", proposal.memory_id)
    .eq("status", "active")
    .maybeSingle();
  if (currentError || !current) throw new Error("Shared memory proposal target is unavailable");

  const proposedContent = decryptMemoryContent({
    content_cipher: proposal.proposed_content_cipher,
    iv: proposal.proposed_content_iv,
    auth_tag: proposal.proposed_content_auth_tag,
    enc_version: proposal.enc_version,
  }, { workspaceId: scope, memoryId: current.id, version: 1 });
  const nextVersion = current.current_version + 1;
  const encrypted = encryptMemoryContent(proposedContent, {
    workspaceId: scope, memoryId: current.id, version: nextVersion,
  });

  const { data, error } = await supabase.rpc("approve_shared_memory_proposal_atomic", {
    p_workspace_id: scope,
    p_proposal_id: proposalId,
    p_actor_ref: actor.ref,
    p_expected_version: current.current_version,
    p_category: proposal.category,
    p_content_cipher: encrypted.content_cipher,
    p_iv: encrypted.iv,
    p_auth_tag: encrypted.auth_tag,
    p_enc_version: encrypted.enc_version,
    p_confidence: proposal.confidence,
    p_importance: proposal.importance,
    p_source_platform: proposal.source_platform,
    p_source_conversation_id: proposal.source_conversation_id,
    p_source_message_id: proposal.source_message_id,
    p_source_actor_ref: proposal.proposer_actor_ref,
    p_search_tokens: createMemorySearchDigests(proposedContent),
  });
  if (error) throw new Error("Failed to approve shared memory proposal atomically");
  return data === true;
}
