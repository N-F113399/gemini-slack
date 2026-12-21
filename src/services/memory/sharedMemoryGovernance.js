import {
  getSharedMemoryGovernanceState,
  markSharedMemoryNoticeDelivered,
  claimSharedMemoryNotice,
  releaseSharedMemoryNoticeClaim,
} from "../../repositories/sharedMemoryGovernanceRepository.js";
import { sendSlackEphemeralMessage } from "../slackService.js";

export const SHARED_MEMORY_NOTICE_TEXT = [
  "このワークスペースでは、管理者が共有メモリ機能を有効にしています。",
  "Geminiは会話から、今後の回答に役立つ情報（設定・好み・決定事項など）を共有メモリとして保存し、回答時に参照する場合があります。",
  "共有メモリはワークスペース内で共有されます。保存内容の確認は /gemini memory list、利用停止は /gemini memory off、再開は /gemini memory on で行えます。",
  "利用停止しても、すでに保存された情報は削除されません。削除や既存情報の変更承認はワークスペース管理者に依頼してください。",
].join("\n");

export async function isSharedMemoryEligible({ workspaceId, platform, actorRef }) {
  if (process.env.SHARED_MEMORY_EXTRACTION_ENABLED !== "true"
    && process.env.SHARED_MEMORY_RETRIEVAL_ENABLED !== "true") return false;
  try {
    const state = await getSharedMemoryGovernanceState({ workspaceId, platform, actorRef });
    return state.workspaceEnabled && state.noticeDelivered && !state.optedOut;
  } catch { return false; }
}

export async function prepareSlackMemoryEligibility({ teamId, userId, channelId, fetchImpl }) {
  if (!teamId || !userId || !channelId) {
    return { checked: false, allowed: false, reason: "missing_trusted_identity" };
  }
  if (process.env.SHARED_MEMORY_EXTRACTION_ENABLED !== "true"
    && process.env.SHARED_MEMORY_RETRIEVAL_ENABLED !== "true") {
    return { checked: false, allowed: false, reason: "globally_disabled" };
  }
  const workspaceId = `slack:${teamId}`;
  const actorRef = `slack:${userId}`;
  try {
    const state = await getSharedMemoryGovernanceState({ workspaceId, platform: "slack", actorRef });
    if (!state.workspaceEnabled || state.optedOut) {
      return { checked: true, allowed: false, reason: "workspace_disabled_or_user_opted_out" };
    }
    if (!state.noticeDelivered) {
      const claimed = await claimSharedMemoryNotice({ workspaceId, platform: "slack", actorRef, noticeVersion: state.noticeVersion });
      if (!claimed) return { checked: true, allowed: false, reason: "notice_in_progress" };
      try {
        await sendSlackEphemeralMessage(channelId, userId, SHARED_MEMORY_NOTICE_TEXT, { fetchImpl });
        await markSharedMemoryNoticeDelivered({ workspaceId, platform: "slack", actorRef, noticeVersion: state.noticeVersion });
      } catch (error) {
        await releaseSharedMemoryNoticeClaim({ workspaceId, platform: "slack", actorRef }).catch(() => {});
        throw error;
      }
      return { checked: true, allowed: false, reason: "notice_delivered_this_message" };
    }
    return { checked: true, allowed: true, reason: "eligible" };
  } catch {
    return { checked: false, allowed: false, reason: "governance_unavailable" };
  }
}
