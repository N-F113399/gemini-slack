import test from "node:test";
import assert from "node:assert/strict";
import { handleIncomingMessage } from "../src/application/handleIncomingMessage.js";

test("handleIncomingMessage reports missing actor and empty message without entering processing", async () => {
  const sent = [];
  await handleIncomingMessage({
    actor: { id: null },
    conversation: { id: "C123", threadId: "100.1" },
    message: { id: "100.2", text: "", attachments: [] },
  }, {
    sendMessage: async (message) => {
      sent.push(message);
      return { success: true, messageId: "200.1" };
    },
    resolveContents: async () => {
      throw new Error("resolveContents should not be called");
    },
  });

  assert.deepEqual(sent, [{
    conversationId: "C123",
    threadId: "100.1",
    text: "メッセージ情報が不足しています。もう一度メッセージを送ってください。",
  }]);
});

test("handleIncomingMessage asks for text or an attachment when the normalized message is empty", async () => {
  const sent = [];
  await handleIncomingMessage({
    actor: { id: "U123" },
    conversation: { id: "C123", threadId: "100.1" },
    message: { id: "100.2", text: "   ", attachments: [] },
  }, {
    sendMessage: async (message) => {
      sent.push(message);
      return { success: true, messageId: "200.1" };
    },
    resolveContents: async () => {
      throw new Error("resolveContents should not be called");
    },
  });

  assert.deepEqual(sent, [{
    conversationId: "C123",
    threadId: "100.1",
    text: "質問や添付ファイルを入力してください。",
  }]);
});

test("handleIncomingMessage enforces the configured user-message length", async () => {
  const previous = process.env.MAX_USER_MESSAGE_LENGTH;
  process.env.MAX_USER_MESSAGE_LENGTH = "3";
  const sent = [];

  try {
    await handleIncomingMessage({
      actor: { id: "U123" },
      conversation: { id: "C123", threadId: "100.1" },
      message: { id: "100.2", text: "four", attachments: [] },
    }, {
      sendMessage: async (message) => {
        sent.push(message);
        return { success: true, messageId: "200.1" };
      },
      resolveContents: async () => {
        throw new Error("resolveContents should not be called");
      },
    });
  } finally {
    if (previous === undefined) delete process.env.MAX_USER_MESSAGE_LENGTH;
    else process.env.MAX_USER_MESSAGE_LENGTH = previous;
  }

  assert.deepEqual(sent, [{
    conversationId: "C123",
    threadId: "100.1",
    text: "メッセージが長すぎます。3文字以内で入力してください。",
  }]);
});
