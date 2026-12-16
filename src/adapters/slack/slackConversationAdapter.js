import { handleIncomingMessage } from "../../application/handleIncomingMessage.js";
import { sendSlackMessage } from "../../services/slackService.js";
import { resolveMessageContents } from "../../services/content/messageContentResolver.js";

export function normalizeSlackEvent(event = {}) {
  const files = Array.isArray(event.files) ? event.files : [];

  return {
    actor: { id: event.user || null },
    conversation: {
      id: event.channel || null,
      threadId: event.thread_ts || event.ts || null,
    },
    message: {
      id: event.ts || null,
      text: typeof event.text === "string" ? event.text.replace(/<@[^>]+>\\s*/, "") : "",
      attachments: files.map(file => ({
        id: file.id,
        name: file.name || null,
        title: file.title || null,
        mimeType: file.mimetype || file.mime_type || "application/octet-stream",
        size: file.size ?? null,
        downloadUrl: file.url_private_download || file.url_private || null,
      })),
    },
    metadata: { platform: "slack", eventId: event.event_id || null },
  };
}

export function createSlackMessageSender(sendSlackMessageImpl = sendSlackMessage) {
  return async ({ conversationId, threadId, text }) => {
    const response = await sendSlackMessageImpl(conversationId, threadId, text);
    return {
      success: Boolean(response?.ok),
      messageId: response?.ts || response?.message?.ts || null,
    };
  };
}

export function handleSlackConversationEvent(event) {
  return handleIncomingMessage(normalizeSlackEvent(event), {
    sendMessage: createSlackMessageSender(),
    resolveContents: ({ attachments, text }) => resolveMessageContents({
      files: attachments,
      text,
    }),
  });
}
