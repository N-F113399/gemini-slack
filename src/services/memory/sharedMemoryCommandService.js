import {
  getSharedMemoryGovernanceState,
  setSharedMemoryUserOptOut,
  setSharedMemoryWorkspaceEnabled,
  listPendingSharedMemoryProposals,
  rejectSharedMemoryProposal,
} from "../../repositories/sharedMemoryGovernanceRepository.js";
import { listSharedMemories, approveSharedMemoryProposal, deleteSharedMemory } from "../../repositories/sharedMemoryRepository.js";
import { verifySlackWorkspaceAdmin } from "./slackUserAuthorization.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const reply = text => ({ supported: true, executed: true, responseText: text });

export async function handleSharedMemoryCommand(payload, args = []) {
  const [action = "help", id] = args;
  const teamId = payload?.team_id;
  const userId = payload?.user_id;
  const channelId = payload?.channel_id;
  if (!teamId || !userId || !channelId) return reply("Slackのワークスペース・ユーザー・チャンネル情報を確認できません。");
  const workspaceId = `slack:${teamId}`;
  const actorRef = `slack:${userId}`;
  const platform = "slack";

  if (action === "help") {
    return reply("共有メモリ: status / off / on / list。ワークスペース管理者: enable / disable / proposals / approve <UUID> / reject <UUID> / delete <UUID>。");
  }
  if (action === "status") {
    try {
      const state = await getSharedMemoryGovernanceState({ workspaceId, platform, actorRef });
      return reply(`共有メモリ: ワークスペース=${state.workspaceEnabled ? "有効" : "無効"}、あなたの設定=${state.optedOut ? "利用停止" : "利用可能"}、通知=${state.noticeDelivered ? "確認済み" : "未確認"}。`);
    } catch { return reply("共有メモリの状態を取得できませんでした。"); }
  }
  if (action === "off" || action === "on") {
    try {
      await setSharedMemoryUserOptOut({ workspaceId, platform, actorRef, optedOut: action === "off" });
      return reply(action === "off"
        ? "共有メモリの保存と参照を停止しました。既存の保存内容は削除されません。"
        : "共有メモリの利用を再開しました。ワークスペース側が有効で、通知確認済みの場合に利用されます。");
    } catch { return reply("設定を保存できませんでした。変更は適用されていません。"); }
  }
  if (action === "list") {
    try {
      const state = await getSharedMemoryGovernanceState({ workspaceId, platform, actorRef });
      if (!state.workspaceEnabled || state.optedOut || !state.noticeDelivered) return reply("共有メモリを利用できる状態ではありません。/gemini memory status で確認してください。");
      const memories = await listSharedMemories({ workspaceId, limit: 20 });
      if (!memories.length) return reply("保存されている共有メモリはありません。");
      return reply("共有メモリ（最大20件）:\n" + memories.map(item => `• ${item.memoryKey}: ${item.content}`).join("\n"));
    } catch { return reply("共有メモリを取得できませんでした。"); }
  }

  const admin = await verifySlackWorkspaceAdmin({ userId, teamId });
  if (!admin.authorized) return reply("この操作にはSlackワークスペース管理者権限が必要です。権限を確認できない場合も操作は拒否されます。");
  const adminActor = { isWorkspaceAdmin: true, ref: admin.actorRef };

  try {
    if (action === "enable" || action === "disable") {
      await setSharedMemoryWorkspaceEnabled({ workspaceId, enabled: action === "enable", actorRef: admin.actorRef });
      return reply(action === "enable" ? "このワークスペースの共有メモリを有効にしました。各ユーザーには初回利用時に通知されます。" : "このワークスペースの共有メモリを無効にしました。保存と参照は停止されます。");
    }
    if (action === "proposals") {
      const proposals = await listPendingSharedMemoryProposals({ workspaceId, limit: 20 });
      return reply(proposals.length
        ? "承認待ちの提案:\n" + proposals.map(item => `• ${item.id} (${item.operation}, ${item.created_at})`).join("\n")
        : "承認待ちの提案はありません。");
    }
    if (["approve", "reject", "delete"].includes(action)) {
      if (!id || !UUID_PATTERN.test(id)) return reply(`使用方法: /gemini memory ${action} <UUID>`);
      let changed = false;
      if (action === "approve") changed = await approveSharedMemoryProposal({ workspaceId, proposalId: id, actor: adminActor });
      if (action === "reject") changed = await rejectSharedMemoryProposal({ workspaceId, proposalId: id, actorRef: admin.actorRef });
      if (action === "delete") changed = await deleteSharedMemory({ workspaceId, memoryId: id, actor: adminActor });
      return reply(changed ? "操作を完了しました。" : "対象が見つからないか、すでに処理済みです。");
    }
    return reply("不明な操作です。/gemini memory help を確認してください。");
  } catch {
    return reply("操作に失敗しました。変更が適用されたか確認できないため、状態を再確認してください。");
  }
}
