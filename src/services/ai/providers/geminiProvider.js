import { generate as generateGemini } from "../../gemini/geminiService.js";
import { createAiGenerationResult } from "../aiProvider.js";


const GEMINI_SCHEMA_FIELDS = new Set([
  "type", "nullable", "required", "format", "description", "properties", "items", "enum", "anyOf",
  "$ref", "$defs", "definitions",
]);

export function toGeminiSchema(schema, depth = 0) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema) || depth > 32) {
    throw new TypeError("Gemini tool schema must be a JSON Schema object with a maximum depth of 32");
  }
  const converted = {};
  for (const [key, value] of Object.entries(schema)) {
    if (!GEMINI_SCHEMA_FIELDS.has(key)) continue;
    if (key === "properties" || key === "$defs" || key === "definitions") {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const targetKey = key === "properties" ? "properties" : "defs";
      converted[targetKey] = Object.fromEntries(
        Object.entries(value).map(([name, child]) => [name, toGeminiSchema(child, depth + 1)]),
      );
    } else if (key === "items") {
      converted.items = toGeminiSchema(value, depth + 1);
    } else if (key === "anyOf") {
      if (!Array.isArray(value)) throw new TypeError("Gemini anyOf schema must be an array");
      converted.anyOf = value.map(child => toGeminiSchema(child, depth + 1));
    } else if (key === "$ref") {
      if (typeof value !== "string" || (!value.startsWith("#/$defs/") && !value.startsWith("#/definitions/"))) {
        throw new TypeError("Gemini tool schemas support only local definitions references");
      }
      converted.ref = value.replace("#/$defs/", "#/defs/").replace("#/definitions/", "#/defs/");
    } else if (key === "type" && Array.isArray(value)) {
      const nonNullTypes = value.filter(type => type !== "null");
      if (nonNullTypes.length === 0) converted.nullable = true;
      else if (nonNullTypes.length === 1) converted.type = nonNullTypes[0];
      else converted.anyOf = nonNullTypes.map(type => ({ type }));
      if (nonNullTypes.length !== value.length) converted.nullable = true;
    } else if (key === "enum" && Array.isArray(value)) {
      converted.enum = value;
    } else if (key === "required" && Array.isArray(value)) {
      converted.required = value.filter(item => typeof item === "string");
    } else if (["type", "nullable", "format", "description"].includes(key)) {
      converted[key] = value;
    }
  }
  return converted;
}

function toGeminiPart(part) {
  if (!part || typeof part !== "object") {
    throw new TypeError("AI message content parts must be objects");
  }
  if (part.type === "text" && typeof part.text === "string") {
    return { text: part.text };
  }
  if (part.type === "binary" && part.data && typeof part.mimeType === "string") {
    return {
      inlineData: {
        mimeType: part.mimeType,
        data: Buffer.from(part.data).toString("base64"),
      },
    };
  }
  if (part.type === "tool-call" && typeof part.name === "string") {
    return {
      functionCall: { name: part.name, args: part.arguments || {} },
      ...(typeof part.providerMetadata?.thoughtSignature === "string"
        ? { thoughtSignature: part.providerMetadata.thoughtSignature }
        : {}),
    };
  }
  if (part.type === "tool-result" && typeof part.name === "string") {
    return { functionResponse: { name: part.name, response: typeof part.content === "string" ? { content: part.content } : (part.content ?? {}) } };
  }
  throw new TypeError(`Unsupported provider-neutral AI content part: ${part.type || "unknown"}`);
}

function toGeminiRequest({ messages = [], tools = [], model, generationOptions = {} } = {}) {
  if (!Array.isArray(messages)) throw new TypeError("messages must be an array");
  if (!Array.isArray(tools)) throw new TypeError("tools must be an array");
  if (!generationOptions || typeof generationOptions !== "object" || Array.isArray(generationOptions)) {
    throw new TypeError("generationOptions must be an object");
  }

  const systemMessage = messages.find(message => message?.role === "system");
  const systemPrompt = (systemMessage?.content || [])
    .filter(part => part?.type === "text")
    .map(part => part.text)
    .join("\n");

  const contents = messages
    .filter(message => message?.role !== "system")
    .map(message => ({
      role: message?.role === "assistant" ? "model" : "user",
      parts: (message?.content || []).map(toGeminiPart),
    }));

  const geminiTools = tools.map(tool => {
    if (!tool || typeof tool.name !== "string" || !tool.name.trim()) {
      throw new TypeError("AI tool name is required");
    }
    if (typeof tool.description !== "string" || !tool.description.trim()) {
      throw new TypeError("AI tool description is required");
    }
    if (!tool.inputSchema || typeof tool.inputSchema !== "object" || Array.isArray(tool.inputSchema)) {
      throw new TypeError("AI tool inputSchema is required");
    }
    return {
      name: tool.name,
      description: tool.description,
      parameters: toGeminiSchema(tool.inputSchema),
    };
  });

  return {
    contents,
    tools: geminiTools,
    systemPrompt,
    ...(typeof model === "string" && model ? { model } : {}),
    generationOptions,
  };
}

export function createGeminiProvider({ generateImpl = generateGemini } = {}) {
  if (typeof generateImpl !== "function") throw new TypeError("generateImpl must be a function");

  return {
    id: "gemini",
    capabilities: Object.freeze({
      textGeneration: true,
      multimodalInput: true,
      toolCalling: true,
    }),
    async generate(request = {}) {
      const normalized = toGeminiRequest(request);
      let result;
      try {
        result = await generateImpl({
          contents: normalized.contents,
          systemPrompt: normalized.systemPrompt,
          ...(normalized.model ? { model: normalized.model } : {}),
          tools: normalized.tools,
          generationOptions: normalized.generationOptions,
          signal: request.signal,
          retryLimit: request.retryLimit,
        });
      } catch (error) {
        const normalizedError = new Error(error?.message || "AI provider request failed", { cause: error });
        normalizedError.code = "AI_PROVIDER_ERROR";
        normalizedError.provider = "gemini";
        normalizedError.providerCode = error?.code || null;
        throw normalizedError;
      }
      const usage = result?.usage || {};
      const toolCalls = Array.isArray(result?.toolCalls) ? result.toolCalls : [];
      return createAiGenerationResult({
        provider: "gemini",
        model: result?.model || process.env.GEMINI_MODEL || "gemini-flash-lite-latest",
        content: typeof result?.text === "string" ? result.text : "",
        toolCalls,
        finishReason: toolCalls.length > 0
          ? "tool_calls"
          : ({
            MAX_TOKENS: "length",
            SAFETY: "content_filter",
            RECITATION: "content_filter",
            BLOCKLIST: "content_filter",
            PROHIBITED_CONTENT: "content_filter",
          }[result?.finishReason] || "stop"),
        usage: {
          inputTokens: usage.promptTokenCount ?? usage.inputTokenCount,
          outputTokens: usage.candidatesTokenCount ?? usage.outputTokenCount,
          totalTokens: usage.totalTokenCount,
        },
      });
    },
  };
}

export { toGeminiPart, toGeminiRequest };
