export const AI_PROVIDER_CAPABILITIES = Object.freeze({
  TEXT_GENERATION: "textGeneration",
  MULTIMODAL_INPUT: "multimodalInput",
  TOOL_CALLING: "toolCalling",
});

export function validateAiProvider(provider) {
  if (!provider || typeof provider !== "object") {
    throw new TypeError("AI provider must be an object");
  }
  if (typeof provider.id !== "string" || !provider.id.trim()) {
    throw new TypeError("AI provider id must be a non-empty string");
  }
  if (typeof provider.generate !== "function") {
    throw new TypeError("AI provider generate must be a function");
  }
  if (!provider.capabilities || typeof provider.capabilities !== "object") {
    throw new TypeError("AI provider capabilities must be declared");
  }
  return provider;
}

export function normalizeAiUsage(usage = {}) {
  const normalize = value => Number.isFinite(Number(value)) && Number(value) >= 0
    ? Number(value)
    : null;
  const inputTokens = normalize(usage.inputTokens);
  const outputTokens = normalize(usage.outputTokens);
  const totalTokens = normalize(usage.totalTokens)
    ?? (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null);

  return Object.freeze({ inputTokens, outputTokens, totalTokens });
}

export function createAiGenerationResult({
  provider,
  model,
  content = "",
  toolCalls = [],
  finishReason = "stop",
  usage = {},
  providerMetadata = {},
} = {}) {
  if (typeof provider !== "string" || !provider) {
    throw new TypeError("AI generation result provider is required");
  }
  if (typeof content !== "string") {
    throw new TypeError("AI generation result content must be a string");
  }
  if (!Array.isArray(toolCalls)) {
    throw new TypeError("AI generation result toolCalls must be an array");
  }

  return Object.freeze({
    provider,
    model: typeof model === "string" && model ? model : "unknown",
    content,
    toolCalls: Object.freeze(toolCalls),
    finishReason,
    usage: normalizeAiUsage(usage),
    providerMetadata: Object.freeze({ ...providerMetadata }),
  });
}
