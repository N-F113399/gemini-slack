import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSlackEvent,
  createSlackMessageSender,
} from "../src/adapters/slack/slackConversationAdapter.js";

test("normalizeSlackEvent maps actor, conversation, message, and attachments", () => {
  assert.deepEqual(normalizeSlackEvent({
    event_id: "Ev123",
    user: "U123",
    channel: "C123",
    thread_ts: "100.1",
    ts: "100.2",
    text: "<@UBOT> summarize this",
    files: [{
      id: "F123",
      name: "report.pdf",
      title: "Report",
      mimetype: "application/pdf",
      size: 1234,
      url_private_download: "https://files.example/report.pdf",
    }],
  }), {
    actor: { id: "U123" },
    workspace: { id: null },
    memoryEligibility: { checked: false, allowed: false },
    conversation: { id: "C123", threadId: "100.1" },
    message: {
      id: "100.2",
      text: "summarize this",
      attachments: [{
        id: "F123",
        name: "report.pdf",
        title: "Report",
        mimeType: "application/pdf",
        size: 1234,
        downloadUrl: "https://files.example/report.pdf",
      }],
    },
    metadata: { platform: "slack", eventId: "Ev123" },
  });
});

test("normalizeSlackEvent uses the message timestamp when the event starts a thread", () => {
  const request = normalizeSlackEvent({ user: "U123", channel: "C123", ts: "100.2" });
  assert.equal(request.conversation.threadId, "100.2");
  assert.deepEqual(request.message.attachments, []);
});

test("createSlackMessageSender adapts Slack's API response to the common delivery result", async () => {
  let received;
  const sender = createSlackMessageSender(async (...args) => {
    received = args;
    return { ok: true, ts: "200.3" };
  });
  const result = await sender({ conversationId: "C123", threadId: "100.1", text: "hello" });
  assert.deepEqual(received, ["C123", "100.1", "hello"]);
  assert.deepEqual(result, { success: true, messageId: "200.3" });
});

test("createSlackMessageSender reports unsuccessful delivery", async () => {
  const sender = createSlackMessageSender(async () => ({ ok: false }));
  assert.deepEqual(
    await sender({ conversationId: "C123", threadId: null, text: "hello" }),
    { success: false, messageId: null },
  );
});

test("normalizeSlackEvent derives workspace scope from trusted Slack team metadata", () => {
  const request = normalizeSlackEvent(
    { user: "U123", channel: "C123", ts: "100.2" },
    { workspaceId: "T123" },
  );
  assert.equal(request.workspace.id, "slack:T123");
  assert.deepEqual(request.memoryEligibility, { checked: false, allowed: false });
});
