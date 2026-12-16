import test from "node:test";
import assert from "node:assert/strict";
import { createAiMessages, createTextPart } from "../src/services/ai/aiMessageBuilder.js";

test("createAiMessages preserves system prompt, summary, history, user text, and multimodal parts", () => {
  const binary = { type: "binary", mimeType: "image/png", data: Buffer.from("image") };
  const messages = createAiMessages({
    systemPrompt: "system rules",
    summary: "summary text",
    history: [
      { role: "user", text: "question" },
      { role: "bot", text: "answer" },
    ],
    userMessage: "current request",
    inputParts: [binary],
  });

  assert.deepEqual(messages[0], { role: "system", content: [createTextPart("system rules")] });
  assert.deepEqual(messages[1], { role: "user", content: [createTextPart("system rules")] });
  assert.equal(messages[2].content[0].text, "Conversation Summary:\nsummary text");
  assert.equal(messages[3].content[0].text, "User: question");
  assert.equal(messages[4].content[0].text, "Bot: answer");
  assert.equal(messages[5].content[0].text, "User: current request");
  assert.equal(messages[5].content[1], binary);
});

test("createAiMessages validates collection inputs", () => {
  assert.throws(() => createAiMessages({ history: "invalid" }), /history/);
  assert.throws(() => createAiMessages({ inputParts: "invalid" }), /inputParts/);
  assert.throws(() => createTextPart(1), /string/);
});
