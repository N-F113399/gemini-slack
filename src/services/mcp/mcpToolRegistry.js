import Ajv2020 from "ajv/dist/2020.js";
import { wrapExternalContent } from "../security/externalContentGuard.js";
import { normalizeAiToolDefinition } from "../ai/aiProvider.js";

const MAX_TOOL_DESCRIPTION_LENGTH = 1000;
const MAX_SCHEMA_BYTES = 32 * 1024;
const MAX_RESULT_BYTES = 32 * 1024;
const MAX_ARGUMENT_BYTES = 16 * 1024;
const MAX_DISCOVERED_TOOLS = 200;
const ajv = new Ajv2020({ allErrors: false, strict: false, validateSchema: true });

function byteLength(value) {
  return Buffer.byteLength(value, "utf8");
}

function sanitizeSchemaMetadata(value, depth = 0) {
  if (depth > 20) throw new Error("MCP tool schema nesting is too deep");
  if (Array.isArray(value)) return value.map(item => sanitizeSchemaMetadata(item, depth + 1));
  if (!value || typeof value !== "object") return value;
  const sanitized = {};
  for (const [key, child] of Object.entries(value)) {
    sanitized[key] = (key === "description" || key === "title") && typeof child === "string"
      ? wrapExternalContent(child.slice(0, MAX_TOOL_DESCRIPTION_LENGTH), { source: "MCP schema metadata" })
      : sanitizeSchemaMetadata(child, depth + 1);
  }
  return sanitized;
}

function normalizeToolResult(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const safeBlocks = blocks.map((block) => {
    if (block?.type === "text" && typeof block.text === "string") {
      return { type: "text", text: wrapExternalContent(block.text, { source: "MCP tool result" }) };
    }
    if (block?.type === "image") return { type: "image", text: "[image content omitted]" };
    return { type: "text", text: "[unsupported MCP content omitted]" };
  });
  if (safeBlocks.length === 0 && result?.structuredContent !== undefined) {
    const structuredText = JSON.stringify(result.structuredContent);
    if (typeof structuredText === "string") {
      safeBlocks.push({ type: "text", text: wrapExternalContent(structuredText, { source: "MCP structured tool result" }) });
    }
  }
  const normalized = {
    isError: result?.isError === true,
    content: safeBlocks,
  };
  let serialized = JSON.stringify(normalized);
  if (byteLength(serialized) > MAX_RESULT_BYTES) {
    serialized = JSON.stringify({
      isError: true,
      content: [{ type: "text", text: "MCP tool result exceeded the configured size limit." }],
    });
  }
  return serialized;
}

export function createMcpToolRegistry({ logger = null } = {}) {
  const servers = new Map();
  const tools = new Map();

  function registerServer(serverConfig, client) {
    if (!serverConfig.enabled) return;
    servers.set(serverConfig.id, { config: serverConfig, client, available: false });
  }

  async function discover() {
    await Promise.all([...servers.entries()].map(async ([serverId, entry]) => {
      try {
        const response = await entry.client.listTools();
        const discovered = Array.isArray(response?.tools) ? response.tools : [];
        if (discovered.length > MAX_DISCOVERED_TOOLS) throw new Error("MCP server returned too many tools");
        const candidateTools = [];
        const names = new Set();
        for (const tool of discovered) {
          if (!tool || typeof tool.name !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(tool.name)) {
            throw new Error("MCP server returned an invalid tool name");
          }
          if (!entry.config.allowedTools.includes(tool.name)) continue;
          if (tool.annotations?.readOnlyHint !== true || tool.annotations?.destructiveHint === true) {
            throw new Error("MCP tool is not explicitly annotated as read-only");
          }
          const name = `${serverId}__${tool.name}`;
          if (tools.has(name) || names.has(name)) throw new Error("MCP tool name collision");
          const description = typeof tool.description === "string" ? tool.description.slice(0, MAX_TOOL_DESCRIPTION_LENGTH) : "";
          if (!description.trim()) throw new Error("MCP tool description is missing");
          const schema = tool.inputSchema;
          if (!schema || typeof schema !== "object" || Array.isArray(schema) || schema.type !== "object") {
            throw new Error("MCP tool input schema must be a JSON Schema object");
          }
          if (byteLength(JSON.stringify(schema)) > MAX_SCHEMA_BYTES) throw new Error("MCP tool schema is too large");
          const safeSchema = sanitizeSchemaMetadata(schema);
          const validate = ajv.compile(schema);
          const definition = normalizeAiToolDefinition({
            name,
            description: wrapExternalContent(description, { source: "MCP tool description" }),
            inputSchema: safeSchema,
            source: "mcp",
            serverId,
            originalName: tool.name,
            policy: { readOnly: true },
          });
          candidateTools.push({ definition, validate, originalName: tool.name });
          names.add(name);
        }
        for (const candidate of candidateTools) tools.set(candidate.definition.name, { ...candidate, server: entry });
        entry.available = true;
      } catch (error) {
        entry.available = false;
        try { await entry.client.close(); } catch {}
        logger?.warn?.(`MCP server unavailable (${serverId}): discovery_failed`);
      }
    }));
  }

  function getDefinitions() {
    return [...tools.values()]
      .filter(entry => entry.server.available)
      .map(entry => entry.definition);
  }

  async function execute(toolCall, { signal } = {}) {
    const entry = tools.get(toolCall?.name);
    if (!entry || !entry.server.available) {
      logger?.warn?.("MCP tool request denied: unknown_or_unavailable");
      return { name: toolCall?.name || "unknown", content: JSON.stringify({ error: "Tool unavailable." }), isError: true };
    }
    if (signal?.aborted) {
      return { name: toolCall.name, content: JSON.stringify({ error: "Request deadline exceeded." }), isError: true };
    }
    if (!toolCall.arguments || typeof toolCall.arguments !== "object" || Array.isArray(toolCall.arguments)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(toolCall.arguments))) {
      logger?.warn?.(`MCP tool request denied (${entry.server.config.id}/${entry.originalName}): argument_validation`);
      return { name: toolCall.name, content: JSON.stringify({ error: "Invalid tool arguments." }), isError: true };
    }
    let argumentBytes;
    try { argumentBytes = byteLength(JSON.stringify(toolCall.arguments)); } catch {
      return { name: toolCall.name, content: JSON.stringify({ error: "Invalid tool arguments." }), isError: true };
    }
    if (argumentBytes > MAX_ARGUMENT_BYTES || !entry.validate(toolCall.arguments)) {
      logger?.warn?.(`MCP tool request denied (${entry.server.config.id}/${entry.originalName}): argument_validation`);
      return { name: toolCall.name, content: JSON.stringify({ error: "Tool arguments failed schema validation." }), isError: true };
    }
    const startedAt = Date.now();
    try {
      const result = await entry.server.client.callTool(entry.originalName, toolCall.arguments, signal);
      const isError = result?.isError === true;
      const content = normalizeToolResult(result);
      logger?.info?.(`MCP tool invocation completed (${entry.server.config.id}/${entry.originalName}): durationMs=${Date.now() - startedAt} outcome=${isError ? "remote_error" : "success"}`);
      return { name: toolCall.name, content, isError };
    } catch (error) {
      const timedOut = error?.code === "MCP_TIMEOUT" || error?.code === "REQUEST_TIMEOUT"
        || /timeout/i.test(error?.name || "") || /timed out/i.test(error?.message || "");
      const category = timedOut ? "Tool timed out." : "Tool execution failed.";
      if (timedOut) entry.server.available = false;
      logger?.warn?.(`MCP tool invocation failed (${entry.server.config.id}/${entry.originalName}): durationMs=${Date.now() - startedAt} category=${timedOut ? "timeout" : "remote_error"}`);
      return { name: toolCall.name, content: JSON.stringify({ error: category }), isError: true };
    }
  }

  async function close() {
    await Promise.all([...servers.values()].map(async entry => {
      try { await entry.client.close(); } catch {}
    }));
    servers.clear();
    tools.clear();
  }

  return Object.freeze({ registerServer, discover, getDefinitions, execute, close });
}
