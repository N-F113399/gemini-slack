import test from "node:test";
import assert from "node:assert/strict";
import {
  createAiGenerationResult,
  normalizeAiUsage,
  validateAiProvider,
} from "../src/services/ai/aiProvider.js";

test("validateAiProvider requires an identifier, generate method, and capabilities", () => {
  assert.throws(() => validateAiProvider({}), /id/);
  assert.throws(() => validateAiProvider({ id: "mock" }), /generate/);
  assert.throws(() => validateAiProvider({ id: "mock", generate() {} }), /capabilities/);
  assert.equal(validateAiProvider({
    id: "mock",
    capabilities: { textGeneration: true },
    generate() {},
  }).id, "mock");
});

test("normalizeAiUsage returns provider-neutral token fields", () => {
  assert.deepEqual(normalizeAiUsage({
    inputTokens: 12,
    outputTokens: 8,
  }), { inputTokens: 12, outputTokens: 8, totalTokens: 20 });
  assert.deepEqual(normalizeAiUsage({
    inputTokens: -1,
    outputTokens: "invalid",
    totalTokens: 0,
  }), { inputTokens: null, outputTokens: null, totalTokens: 0 });
});

test("createAiGenerationResult validates and freezes normalized output", () => {
  const result = createAiGenerationResult({
    provider: "mock",
    model: "mock-v1",
    content: "hello",
    usage: { inputTokens: 3, outputTokens: 4 },
  });
  assert.equal(result.content, "hello");
  assert.equal(result.provider, "mock");
  assert.deepEqual(result.usage, { inputTokens: 3, outputTokens: 4, totalTokens: 7 });
  assert.equal(Object.isFrozen(result), true);
  assert.throws(() => createAiGenerationResult({ provider: "mock", content: {} }), /content/);
});
