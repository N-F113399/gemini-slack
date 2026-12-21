let supabasePromise;

async function getSupabase() {
  if (!supabasePromise) {
    supabasePromise = import("../db.js").then(module => module.default);
  }
  return supabasePromise;
}

function required(value, name) {
  if (typeof value !== "string" || !value.trim() || value.length > 255) {
    throw new TypeError(`A valid ${name} is required`);
  }
  return value;
}

export async function getSharedMemoryGovernanceState({ workspaceId, platform, actorRef }) {
  const workspace = required(workspaceId, "workspaceId");
  const platformValue = required(platform, "platform");
  const actor = required(actorRef, "actorRef");
  const supabase = await getSupabase();
  const [workspaceResult, preferenceResult] = await Promise.all([
    supabase.from("shared_memory_workspace_settings")
      .select("enabled, notice_version")
      .eq("workspace_id", workspace)
      .maybeSingle(),
    supabase.from("shared_memory_user_preferences")
      .select("notice_version, notice_delivered_at, opted_out")
      .eq("workspace_id", workspace)
      .eq("platform", platformValue)
      .eq("actor_ref", actor)
      .maybeSingle(),
  ]);
  if (workspaceResult.error || preferenceResult.error) {
    throw new Error("Failed to read shared memory governance state");
  }
  const settings = workspaceResult.data;
  const preference = preferenceResult.data;
  const noticeVersion = settings?.notice_version || 1;
  return {
    workspaceEnabled: settings?.enabled === true,
    noticeVersion,
    noticeDelivered: Boolean(preference?.notice_delivered_at)
      && preference?.notice_version === noticeVersion,
    optedOut: preference?.opted_out === true,
  };
}

export async function markSharedMemoryNoticeDelivered({ workspaceId, platform, actorRef, noticeVersion }) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc("mark_shared_memory_notice_delivered_atomic", {
    p_workspace_id: required(workspaceId, "workspaceId"),
    p_platform: required(platform, "platform"),
    p_actor_ref: required(actorRef, "actorRef"),
    p_notice_version: noticeVersion,
  });
  if (error) throw new Error("Failed to persist shared memory notice delivery");
  return data === true;
}

export async function setSharedMemoryUserOptOut({ workspaceId, platform, actorRef, optedOut }) {
  const supabase = await getSupabase();
  const actor = required(actorRef, "actorRef");
  const { data, error } = await supabase.rpc("set_shared_memory_user_opt_out_atomic", {
    p_workspace_id: required(workspaceId, "workspaceId"),
    p_platform: required(platform, "platform"),
    p_actor_ref: actor,
    p_opted_out: optedOut === true,
    p_updated_by_actor_ref: actor,
  });
  if (error) throw new Error("Failed to update shared memory user preference");
  return data === true;
}

export async function setSharedMemoryWorkspaceEnabled({ workspaceId, enabled, actorRef }) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc("set_shared_memory_workspace_enabled_atomic", {
    p_workspace_id: required(workspaceId, "workspaceId"),
    p_enabled: enabled === true,
    p_actor_ref: required(actorRef, "actorRef"),
  });
  if (error) throw new Error("Failed to update shared memory workspace setting");
  return data === true;
}

export async function listPendingSharedMemoryProposals({ workspaceId, limit = 20 }) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new TypeError("Invalid limit");
  const supabase = await getSupabase();
  const { data, error } = await supabase.from("shared_memory_proposals")
    .select("id, memory_id, operation, source_platform, created_at")
    .eq("workspace_id", required(workspaceId, "workspaceId"))
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error("Failed to list shared memory proposals");
  return data || [];
}

export async function rejectSharedMemoryProposal({ workspaceId, proposalId, actorRef }) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc("reject_shared_memory_proposal_atomic", {
    p_workspace_id: required(workspaceId, "workspaceId"),
    p_proposal_id: required(proposalId, "proposalId"),
    p_actor_ref: required(actorRef, "actorRef"),
  });
  if (error) throw new Error("Failed to reject shared memory proposal");
  return data === true;
}

export async function claimSharedMemoryNotice({ workspaceId, platform, actorRef, noticeVersion }) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc("claim_shared_memory_notice_atomic", {
    p_workspace_id: required(workspaceId, "workspaceId"),
    p_platform: required(platform, "platform"),
    p_actor_ref: required(actorRef, "actorRef"),
    p_notice_version: noticeVersion,
  });
  if (error) throw new Error("Failed to claim shared memory notice");
  return data === true;
}

export async function releaseSharedMemoryNoticeClaim({ workspaceId, platform, actorRef }) {
  const supabase = await getSupabase();
  const { error } = await supabase.rpc("release_shared_memory_notice_claim_atomic", {
    p_workspace_id: required(workspaceId, "workspaceId"),
    p_platform: required(platform, "platform"),
    p_actor_ref: required(actorRef, "actorRef"),
  });
  if (error) throw new Error("Failed to release shared memory notice claim");
}
