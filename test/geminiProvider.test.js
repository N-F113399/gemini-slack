import test from "node:test";
import assert from "node:assert/strict";
import {
  createGeminiProvider,
  toGeminiPart,
  toGeminiRequest,
  toGeminiSchema,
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
  assert.equal(provider.capabilities.toolCalling, true);
});

test("Gemini provider rejects unsupported message content parts", async () => {
  const provider = createGeminiProvider({ generateImpl: async () => ({ text: "unused" }) });
  await assert.rejects(
    provider.generate({ messages: [{ role: "user", content: [{ type: "audio" }] }] }),
    /Unsupported/,
  );
});

test("toGeminiRequest maps neutral tool definitions and tool result messages", () => {
  const request = toGeminiRequest({
    messages: [
      { role: "assistant", content: [{ type: "tool-call", name: "github__get_issue", arguments: { number: 12 } }] },
      { role: "tool", content: [{ type: "tool-result", name: "github__get_issue", content: { title: "Bug" } }] },
    ],
    tools: [{
      name: "github__get_issue",
      description: "Read an issue",
      inputSchema: { type: "object", properties: { number: { type: "integer" } } },
      source: "mcp",
      serverId: "github",
    }],
    generationOptions: { temperature: 0.2 },
  });

  assert.deepEqual(request.tools, [{
    name: "github__get_issue",
    description: "Read an issue",
    parameters: { type: "object", properties: { number: { type: "integer" } } },
  }]);
  assert.deepEqual(request.contents, [
    { role: "model", parts: [{ functionCall: { name: "github__get_issue", args: { number: 12 } } }] },
    { role: "user", parts: [{ functionResponse: { name: "github__get_issue", response: { title: "Bug" } } }] },
  ]);
  assert.deepEqual(request.generationOptions, { temperature: 0.2 });
});

test("Gemini provider normalizes returned function calls", async () => {
  const provider = createGeminiProvider({
    generateImpl: async () => ({
      text: "",
      model: "gemini-test",
      toolCalls: [{ name: "github__get_issue", arguments: { number: 12 } }],
      usage: {},
    }),
  });
  const result = await provider.generate({ messages: [] });
  assert.deepEqual(result.toolCalls, [{
    id: null,
    name: "github__get_issue",
    arguments: { number: 12 },
  }]);
  assert.equal(result.finishReason, "tool_calls");
});

test("Gemini provider normalizes finish reasons and provider errors", async () => {
  const provider = createGeminiProvider({
    generateImpl: async () => ({
      text: "partial answer",
      model: "gemini-test",
      finishReason: "MAX_TOKENS",
      toolCalls: [],
      usage: {},
    }),
  });
  const result = await provider.generate({ messages: [] });
  assert.equal(result.finishReason, "length");

  const failingProvider = createGeminiProvider({
    generateImpl: async () => {
      const error = new Error("quota exceeded");
      error.code = "GEMINI_API_ERROR";
      throw error;
    },
  });
  await assert.rejects(failingProvider.generate({ messages: [] }), error => (
    error.code === "AI_PROVIDER_ERROR"
      && error.provider === "gemini"
      && error.providerCode === "GEMINI_API_ERROR"
  ));
});

test("toGeminiSchema projects JSON Schema onto Gemini-supported fields", () => {
  const converted = toGeminiSchema({
    type: "object",
    required: ["name"],
    additionalProperties: false,
    properties: {
      name: { type: "string", description: "A name", minLength: 2 },
      nullableValue: { type: ["string", "null"] },
      slug: { $ref: "#/$defs/slug" },
    },
    $defs: { slug: { type: "string", pattern: "^[a-z]+$" } },
  });
  assert.deepEqual(converted, {
    type: "object",
    required: ["name"],
    properties: {
      name: { type: "string", description: "A name" },
      nullableValue: { type: "string", nullable: true },
      slug: { ref: "#/defs/slug" },
    },
    defs: { slug: { type: "string" } },
  });
});

test("toGeminiSchema rejects external references", () => {
  assert.throws(() => toGeminiSchema({
    type: "object",
    properties: { value: { $ref: "https://example.com/schema.json" } },
  }), /local/);
});

test("Gemini tool-call history preserves thought signatures", () => {
  assert.deepEqual(toGeminiPart({
    type: "tool-call",
    name: "github__get_issue",
    arguments: { number: 4 },
    providerMetadata: { thoughtSignature: "signature-value" },
  }), {
    functionCall: { name: "github__get_issue", args: { number: 4 } },
    thoughtSignature: "signature-value",
  });
});
