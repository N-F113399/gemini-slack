import test from "node:test";
import assert from "node:assert/strict";
import {
  createAiProvider,
  createConfiguredAiProvider,
  registerAiProvider,
} from "../src/services/ai/aiProviderRegistry.js";

test("Gemini is the default configured AI provider", () => {
  const previous = process.env.AI_PROVIDER;
  delete process.env.AI_PROVIDER;
  try {
    assert.equal(createConfiguredAiProvider().id, "gemini");
  } finally {
    if (previous === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = previous;
  }
});

test("provider registry supports additional providers without changing the factory", async () => {
  registerAiProvider("test-provider", () => ({
    id: "test-provider",
    capabilities: { textGeneration: true, multimodalInput: false, toolCalling: false },
    async generate() { return { provider: "test-provider", content: "ok" }; },
  }));
  const provider = createAiProvider("test-provider");
  assert.equal(provider.id, "test-provider");
  assert.deepEqual(await provider.generate({ messages: [] }), {
    provider: "test-provider",
    content: "ok",
  });
  assert.throws(() => createAiProvider("missing-provider"), /Unsupported AI provider/);
});
