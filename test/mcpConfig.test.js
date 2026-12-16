import test from "node:test";
import assert from "node:assert/strict";
import { parseMcpServerConfig } from "../src/services/mcp/mcpConfig.js";

const valid = {
  servers: [{
    id: "github",
    enabled: true,
    transport: "streamable-http",
    url: "http://localhost:4318/mcp",
    headersEnv: ["GITHUB_MCP_AUTHORIZATION"],
    allowedTools: ["get_issue"],
    readOnly: true,
    timeoutMs: 5000,
  }],
};

test("MCP config is disabled when unset", () => {
  assert.deepEqual(parseMcpServerConfig(undefined, { env: {}, nodeEnv: "production" }), []);
});

test("MCP config resolves secret references without changing the configured URL", () => {
  const [server] = parseMcpServerConfig(JSON.stringify(valid), {
    env: { GITHUB_MCP_AUTHORIZATION: "Bearer test-secret" },
    nodeEnv: "test",
  });
  assert.equal(server.id, "github");
  assert.equal(server.url, "http://localhost:4318/mcp");
  assert.deepEqual(server.headers, { authorization: "Bearer test-secret" });
  assert.equal(server.allowedTools[0], "get_issue");
});

test("MCP config rejects insecure non-local production URLs", () => {
  const config = structuredClone(valid);
  config.servers[0].url = "http://example.com/mcp";
  assert.throws(() => parseMcpServerConfig(config, { env: {}, nodeEnv: "production" }), /HTTPS/);
});

test("MCP config rejects URL credentials and fragments", () => {
  for (const url of ["https://user:pass@example.com/mcp", "https://example.com/mcp#fragment"]) {
    const config = structuredClone(valid);
    config.servers[0].url = url;
    assert.throws(() => parseMcpServerConfig(config, { env: {}, nodeEnv: "production" }), /credentials|fragment/);
  }
});

test("MCP config rejects wildcard, duplicate, and invalid tool names", () => {
  for (const allowedTools of [["*"], ["get_issue", "get_issue"], ["bad tool"]]) {
    const config = structuredClone(valid);
    config.servers[0].allowedTools = allowedTools;
    assert.throws(() => parseMcpServerConfig(config, {
      env: { GITHUB_MCP_AUTHORIZATION: "Bearer test" },
      nodeEnv: "test",
    }));
  }
});

test("MCP config rejects non-read-only and unknown server fields", () => {
  const writeConfig = structuredClone(valid);
  writeConfig.servers[0].readOnly = false;
  assert.throws(() => parseMcpServerConfig(writeConfig, { env: {}, nodeEnv: "test" }), /readOnly/);
  const unknownConfig = structuredClone(valid);
  unknownConfig.servers[0].extra = true;
  assert.throws(() => parseMcpServerConfig(unknownConfig, { env: {}, nodeEnv: "test" }), /Unknown server field/);
});

test("MCP config rejects missing secrets and duplicate server identifiers", () => {
  assert.throws(() => parseMcpServerConfig(valid, { env: {}, nodeEnv: "test" }), /secret is missing/);
  const duplicate = structuredClone(valid);
  duplicate.servers.push(structuredClone(valid.servers[0]));
  assert.throws(() => parseMcpServerConfig(duplicate, {
    env: { GITHUB_MCP_AUTHORIZATION: "Bearer test" },
    nodeEnv: "test",
  }), /unique/);
});

test("disabled MCP servers do not require their referenced secrets", () => {
  const config = structuredClone(valid);
  config.servers[0].enabled = false;
  const [server] = parseMcpServerConfig(config, { env: {}, nodeEnv: "test" });
  assert.deepEqual(server.headers, {});
});

test("MCP header values reject control characters", () => {
  assert.throws(() => parseMcpServerConfig(valid, {
    env: { GITHUB_MCP_AUTHORIZATION: "Bearer bad\r\nInjected: yes" },
    nodeEnv: "test",
  }), /secret is missing or invalid/);
});

test("MCP header environment names support multi-part header names", () => {
  const config = structuredClone(valid);
  config.servers[0].headersEnv = ["GITHUB_MCP_X_API_KEY"];
  const [server] = parseMcpServerConfig(config, {
    env: { GITHUB_MCP_X_API_KEY: "test-api-key" },
    nodeEnv: "test",
  });
  assert.deepEqual(server.headers, { "x-api-key": "test-api-key" });
});

test("MCP namespaced tool names stay within Gemini's 64-character limit", () => {
  const config = structuredClone(valid);
  config.servers[0].allowedTools = ["a".repeat(57)];
  assert.throws(() => parseMcpServerConfig(config, {
    env: { GITHUB_MCP_AUTHORIZATION: "Bearer test" },
    nodeEnv: "test",
  }), /invalid or duplicate/);
});

test("runtime config mode isolates an invalid server entry", () => {
  const invalid = structuredClone(valid.servers[0]);
  invalid.readOnly = false;
  const healthy = structuredClone(valid.servers[0]);
  healthy.id = "drive";
  healthy.url = "https://mcp.example.com/mcp";
  healthy.headersEnv = [];
  healthy.allowedTools = [];
  const rejected = [];
  const servers = parseMcpServerConfig({ servers: [invalid, healthy] }, {
    env: {},
    nodeEnv: "production",
    isolateServerErrors: true,
    onServerError: id => rejected.push(id),
  });
  assert.deepEqual(servers.map(server => server.id), ["drive"]);
  assert.deepEqual(rejected, ["github"]);
});
