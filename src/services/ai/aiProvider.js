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

export function normalizeAiToolDefinition(tool = {}) {
  if (typeof tool.name !== "string" || !tool.name.trim()) {
    throw new TypeError("AI tool name must be a non-empty string");
  }
  if (typeof tool.description !== "string" || !tool.description.trim()) {
    throw new TypeError("AI tool description must be a non-empty string");
  }
  if (!tool.inputSchema || typeof tool.inputSchema !== "object" || Array.isArray(tool.inputSchema)) {
    throw new TypeError("AI tool inputSchema must be an object");
  }
  const source = tool.source === "mcp" ? "mcp" : "builtin";
  return Object.freeze({
    name: tool.name.trim(),
    description: tool.description,
    inputSchema: Object.freeze({ ...tool.inputSchema }),
    source,
    serverId: typeof tool.serverId === "string" ? tool.serverId : null,
    originalName: typeof tool.originalName === "string" ? tool.originalName : null,
    policy: tool.policy && typeof tool.policy === "object" ? Object.freeze({ ...tool.policy }) : null,
  });
}

export function normalizeAiToolCall(toolCall = {}) {
  if (typeof toolCall.name !== "string" || !toolCall.name.trim()) {
    throw new TypeError("AI tool call name must be a non-empty string");
  }
  const args = toolCall.arguments ?? {};
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    throw new TypeError("AI tool call arguments must be an object");
  }
  const providerMetadata = toolCall.providerMetadata && typeof toolCall.providerMetadata === "object"
    && !Array.isArray(toolCall.providerMetadata)
    ? Object.freeze({ ...toolCall.providerMetadata })
    : null;
  return Object.freeze({
    id: typeof toolCall.id === "string" ? toolCall.id : null,
    name: toolCall.name.trim(),
    arguments: Object.freeze({ ...args }),
    ...(providerMetadata ? { providerMetadata } : {}),
  });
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

  const normalizedToolCalls = toolCalls.map(normalizeAiToolCall);

  return Object.freeze({
    provider,
    model: typeof model === "string" && model ? model : "unknown",
    content,
    toolCalls: Object.freeze(normalizedToolCalls),
    finishReason,
    usage: normalizeAiUsage(usage),
    providerMetadata: Object.freeze({ ...providerMetadata }),
  });
}
