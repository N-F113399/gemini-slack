import crypto from "node:crypto";
import { encryptMemoryContent, decryptMemoryContent } from "../services/memory/memoryCrypto.js";
import { validateMemoryCandidate } from "../services/memory/memoryPolicy.js";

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

export async function createSharedMemory({
  workspaceId,
  candidate,
  source,
}) {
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

export async function proposeSharedMemoryUpdate({
  workspaceId,
  memoryId,
  candidate,
  source,
}) {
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

  const { data: target, error: lookupError } = await supabase
    .from("shared_memories")
    .select("id")
    .eq("workspace_id", scope)
    .eq("id", memoryId)
    .maybeSingle();
  if (lookupError) throw new Error("Failed to locate shared memory");
  if (!target) return false;

  // Content-bearing versions and proposals cascade with the logical record.
  // The audit row is a content-free tombstone.
  const { error: deleteError } = await supabase
    .from("shared_memories")
    .delete()
    .eq("workspace_id", scope)
    .eq("id", memoryId);
  if (deleteError) throw new Error("Failed to delete shared memory");
  const { error: auditError } = await supabase
    .from("shared_memory_audit_events")
    .insert({
      workspace_id: scope,
      memory_id: memoryId,
      event_type: "memory_deleted",
      actor_ref: actor.ref,
      outcome: "success",
    });
  if (auditError) throw new Error("Memory deleted but deletion audit event could not be recorded");
  return true;
}

export async function approveSharedMemoryProposal({ workspaceId, proposalId, actor }) {
  const scope = requireWorkspaceId(workspaceId);
  requireAdmin(actor);
  if (typeof proposalId !== "string" || !proposalId) throw new TypeError("proposalId is required");
  const supabase = await getSupabase();
  const { data: proposal, error } = await supabase
    .from("shared_memory_proposals")
    .select("*")
    .eq("workspace_id", scope)
    .eq("id", proposalId)
    .eq("status", "pending")
    .maybeSingle();
  if (error) throw new Error("Failed to retrieve shared memory proposal");
  if (!proposal) return false;

  const { data: current, error: currentError } = await supabase
    .from("shared_memories")
    .select("*")
    .eq("workspace_id", scope)
    .eq("id", proposal.memory_id)
    .eq("status", "active")
    .maybeSingle();
  if (currentError || !current) throw new Error("Shared memory proposal target is unavailable");

  const nextVersion = current.current_version + 1;
  const proposedContent = decryptMemoryContent({
    content_cipher: proposal.proposed_content_cipher,
    iv: proposal.proposed_content_iv,
    auth_tag: proposal.proposed_content_auth_tag,
    enc_version: proposal.enc_version,
  }, { workspaceId: scope, memoryId: current.id, version: 1 });
  const encrypted = encryptMemoryContent(proposedContent, {
    workspaceId: scope, memoryId: current.id, version: nextVersion,
  });
  const { error: versionError } = await supabase
    .from("shared_memory_versions")
    .insert({
      memory_id: current.id,
      workspace_id: scope,
      version: current.current_version,
      category: current.category,
      content_cipher: current.content_cipher,
      iv: current.iv,
      auth_tag: current.auth_tag,
      enc_version: current.enc_version,
      confidence: current.confidence,
      importance: current.importance,
      source_platform: current.source_platform,
      source_conversation_id: current.source_conversation_id,
      source_message_id: current.source_message_id,
      source_actor_ref: current.source_actor_ref,
      created_by_actor_ref: actor.ref,
    });
  if (versionError) throw new Error("Failed to preserve shared memory version");

  const { error: updateError } = await supabase
    .from("shared_memories")
    .update({
      category: proposal.category,
      ...encrypted,
      current_version: nextVersion,
      confidence: proposal.confidence,
      importance: proposal.importance,
      source_platform: proposal.source_platform,
      source_conversation_id: proposal.source_conversation_id,
      source_message_id: proposal.source_message_id,
      source_actor_ref: proposal.proposer_actor_ref,
      updated_at: new Date().toISOString(),
    })
    .eq("workspace_id", scope)
    .eq("id", current.id);
  if (updateError) throw new Error("Failed to apply shared memory update");

  const { error: proposalError } = await supabase
    .from("shared_memory_proposals")
    .update({
      status: "approved",
      reviewer_actor_ref: actor.ref,
      reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("workspace_id", scope)
    .eq("id", proposalId);
  if (proposalError) throw new Error("Memory updated but proposal status could not be recorded");
  return true;
}
