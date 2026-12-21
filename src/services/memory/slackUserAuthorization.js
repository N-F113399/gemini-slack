import { getSlackUserInfo } from "../slackService.js";

export async function verifySlackWorkspaceAdmin({ userId, teamId, fetchImpl }) {
  if (typeof userId !== "string" || !userId.trim()
    || typeof teamId !== "string" || !teamId.trim()) {
    return { authorized: false, reason: "missing_identity" };
  }

  try {
    const response = await getSlackUserInfo(userId, { fetchImpl });
    const user = response?.user;
    if (!response?.ok || !user || user.id !== userId || user.team_id !== teamId) {
      return { authorized: false, reason: "identity_mismatch" };
    }
    const enterprise = user.enterprise_user || {};
    if (user.deleted === true || user.is_bot === true
      || user.is_restricted === true || user.is_ultra_restricted === true || user.is_stranger === true
      || enterprise.is_guest === true || enterprise.is_restricted === true) {
      return { authorized: false, reason: "ineligible_account" };
    }
    const isAdmin = user.is_admin === true || user.is_owner === true || user.is_primary_owner === true;
    return isAdmin
      ? { authorized: true, actorRef: `slack:${userId}` }
      : { authorized: false, reason: "not_workspace_admin" };
  } catch {
    return { authorized: false, reason: "verification_failed" };
  }
}
