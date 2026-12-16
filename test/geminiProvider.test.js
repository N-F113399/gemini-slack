import test from "node:test";
import assert from "node:assert/strict";
import {
  createGeminiProvider,
  toGeminiPart,
  toGeminiRequest,
} from "../src/services/ai/providers/geminiProvider.js";

test("toGeminiRequest translates neutral messages and multimodal parts", () => {
  const request = toGeminiRequest({
    messages: [
      { role: "system", content: [{ type: "text", text: "system" }] },
      { role: "user", content: [
        { type: "text", text: "describe this" },
        { type: "binary", mimeType: "image/png", data: Buffer.from("image-bytes") },
      ] },
      { role: "assistant", content: [{ type: "text", text: "prior answer" }] },
    ],
  });

  assert.equal(request.systemPrompt, "system");
  assert.deepEqual(request.contents, [
    { role: "user", parts: [
      { text: "describe this" },
      { inlineData: { mimeType: "image/png", data: Buffer.from("image-bytes").toString("base64") } },
    ] },
    { role: "model", parts: [{ text: "prior answer" }] },
  ]);
});

test("toGeminiPart rejects unknown provider-neutral content types", () => {
  assert.throws(() => toGeminiPart({ type: "audio", data: Buffer.from("x") }), /Unsupported/);
});

test("Gemini provider returns provider-neutral content and usage", async () => {
  let received;
  const provider = createGeminiProvider({
    generateImpl: async request => {
      received = request;
      return {
        text: "generated answer",
        model: "gemini-test",
        usage: { promptTokenCount: 11, candidatesTokenCount: 7, totalTokenCount: 18 },
      };
    },
  });

  const result = await provider.generate({
    messages: [
      { role: "system", content: [{ type: "text", text: "rules" }] },
      { role: "user", content: [{ type: "text", text: "hello" }] },
    ],
  });

  assert.equal(received.systemPrompt, "rules");
  assert.equal(result.provider, "gemini");
  assert.equal(result.model, "gemini-test");
  assert.equal(result.content, "generated answer");
  assert.deepEqual(result.usage, { inputTokens: 11, outputTokens: 7, totalTokens: 18 });
  assert.deepEqual(result.toolCalls, []);
  assert.equal(provider.capabilities.toolCalling, false);
});

test("Gemini provider rejects unsupported message content parts", async () => {
  const provider = createGeminiProvider({ generateImpl: async () => ({ text: "unused" }) });
  await assert.rejects(
    provider.generate({ messages: [{ role: "user", content: [{ type: "audio" }] }] }),
    /Unsupported/,
  );
});
