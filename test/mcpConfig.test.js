import test from "node:test";
import assert from "node:assert/strict";
import { parseMcpServerConfig } from "../src/services/mcp/mcpConfig.js";

const valid = {
  servers: [{
    id: "demo",
    enabled: true,
    transport: "streamable-http",
    url: "http://localhost:4318/mcp",
    headersEnv: ["DEMO_MCP_AUTHORIZATION"],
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
    env: { DEMO_MCP_AUTHORIZATION: "Bearer test-secret" },
    nodeEnv: "test",
  });
  assert.equal(server.id, "demo");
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
      env: { DEMO_MCP_AUTHORIZATION: "Bearer test" },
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
    env: { DEMO_MCP_AUTHORIZATION: "Bearer test" },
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
    env: { DEMO_MCP_AUTHORIZATION: "Bearer bad\r\nInjected: yes" },
    nodeEnv: "test",
  }), /secret is missing or invalid/);
});

test("MCP header environment names support multi-part header names", () => {
  const config = structuredClone(valid);
  config.servers[0].headersEnv = ["DEMO_MCP_X_API_KEY"];
  const [server] = parseMcpServerConfig(config, {
    env: { DEMO_MCP_X_API_KEY: "test-api-key" },
    nodeEnv: "test",
  });
  assert.deepEqual(server.headers, { "x-api-key": "test-api-key" });
});

test("MCP namespaced tool names stay within Gemini's 64-character limit", () => {
  const config = structuredClone(valid);
  config.servers[0].allowedTools = ["a".repeat(59)];
  assert.throws(() => parseMcpServerConfig(config, {
    env: { DEMO_MCP_AUTHORIZATION: "Bearer test" },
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
  assert.deepEqual(rejected, ["demo"]);
});


test("GitHub MCP config requires the official read-only endpoint and exact tool header", () => {
  const config = {
    servers: [{
      id: "github",
      enabled: true,
      transport: "streamable-http",
      url: "https://api.githubcopilot.com/mcp/readonly",
      headersEnv: ["GITHUB_MCP_AUTHORIZATION", "GITHUB_MCP_X_MCP_TOOLS"],
      allowedTools: ["get_file_contents", "issue_read", "search_issues", "pull_request_read"],
      readOnly: true,
      timeoutMs: 15000,
    }],
  };
  const env = {
    GITHUB_MCP_AUTHORIZATION: "Bearer test-token",
    GITHUB_MCP_X_MCP_TOOLS: "get_file_contents,issue_read,search_issues,pull_request_read",
  };
  const [server] = parseMcpServerConfig(config, { env, nodeEnv: "production" });
  assert.equal(server.url, "https://api.githubcopilot.com/mcp/readonly");
  assert.deepEqual(server.headers, {
    authorization: "Bearer test-token",
    "x-mcp-tools": "get_file_contents,issue_read,search_issues,pull_request_read",
  });
});

test("GitHub MCP config rejects alternate endpoints and unapproved tools", () => {
  const config = {
    servers: [{
      id: "github",
      enabled: true,
      transport: "streamable-http",
      url: "https://api.githubcopilot.com/mcp/readonly",
      headersEnv: ["GITHUB_MCP_AUTHORIZATION", "GITHUB_MCP_X_MCP_TOOLS"],
      allowedTools: ["get_file_contents", "create_pull_request"],
      readOnly: true,
      timeoutMs: 15000,
    }],
  };
  const env = {
    GITHUB_MCP_AUTHORIZATION: "Bearer test-token",
    GITHUB_MCP_X_MCP_TOOLS: "get_file_contents,create_pull_request",
  };
  assert.throws(() => parseMcpServerConfig(config, { env, nodeEnv: "production" }), /approved read-only allowlist/);
  const alternate = structuredClone(config);
  alternate.servers[0].allowedTools = ["get_file_contents"];
  alternate.servers[0].url = "https://example.com/mcp";
  alternate.servers[0].headersEnv[1] = "GITHUB_MCP_X_MCP_TOOLS";
  env.GITHUB_MCP_X_MCP_TOOLS = "get_file_contents";
  assert.throws(() => parseMcpServerConfig(alternate, { env, nodeEnv: "production" }), /official hosted read-only endpoint/);
});

test("disabled GitHub MCP config does not require deployment secrets", () => {
  const config = {
    servers: [{
      id: "github",
      enabled: false,
      transport: "streamable-http",
      url: "https://api.githubcopilot.com/mcp/readonly",
      headersEnv: ["GITHUB_MCP_AUTHORIZATION", "GITHUB_MCP_X_MCP_TOOLS"],
      allowedTools: ["get_file_contents"],
      readOnly: true,
      timeoutMs: 15000,
    }],
  };
  const [server] = parseMcpServerConfig(config, { env: {}, nodeEnv: "production" });
  assert.deepEqual(server.headers, {});
});


test("Context7 MCP config accepts the exact core tools without authentication", () => {
  const config = {
    servers: [{
      id: "context7",
      enabled: true,
      transport: "streamable-http",
      url: "https://mcp.context7.com/mcp",
      headersEnv: [],
      allowedTools: ["resolve-library-id", "query-docs"],
      readOnly: true,
      timeoutMs: 20000,
    }],
  };
  const [server] = parseMcpServerConfig(config, { env: {}, nodeEnv: "production" });
  assert.equal(server.id, "context7");
  assert.deepEqual(server.allowedTools, ["resolve-library-id", "query-docs"]);
  assert.deepEqual(server.headers, {});
});

test("Context7 MCP config supports optional Bearer authentication", () => {
  const config = {
    servers: [{
      id: "context7",
      enabled: true,
      transport: "streamable-http",
      url: "https://mcp.context7.com/mcp",
      headersEnv: ["CONTEXT7_MCP_AUTHORIZATION"],
      allowedTools: ["resolve-library-id", "query-docs"],
      readOnly: true,
      timeoutMs: 20000,
    }],
  };
  const [server] = parseMcpServerConfig(config, {
    env: { CONTEXT7_MCP_AUTHORIZATION: "Bearer context7-test-key" },
    nodeEnv: "production",
  });
  assert.deepEqual(server.headers, { authorization: "Bearer context7-test-key" });
});

test("Context7 MCP config rejects alternate endpoints and expanded tool allowlists", () => {
  const config = {
    servers: [{
      id: "context7",
      enabled: true,
      transport: "streamable-http",
      url: "https://mcp.context7.com/mcp",
      headersEnv: [],
      allowedTools: ["resolve-library-id", "query-docs"],
      readOnly: true,
      timeoutMs: 20000,
    }],
  };
  const alternate = structuredClone(config);
  alternate.servers[0].url = "https://example.com/mcp";
  assert.throws(() => parseMcpServerConfig(alternate, { env: {}, nodeEnv: "production" }), /official hosted endpoint/);

  for (const allowedTools of [
    ["resolve-library-id"],
    ["resolve-library-id", "query-docs", "experimental-tool"],
    ["resolve-library-id", "query-docs", "query-docs"],
  ]) {
    const expanded = structuredClone(config);
    expanded.servers[0].allowedTools = allowedTools;
    assert.throws(() => parseMcpServerConfig(expanded, { env: {}, nodeEnv: "production" }), /exact approved core tool allowlist/);
  }
});

test("Context7 MCP config rejects non-read-only mode and unsupported headers", () => {
  const config = {
    servers: [{
      id: "context7",
      enabled: true,
      transport: "streamable-http",
      url: "https://mcp.context7.com/mcp",
      headersEnv: [],
      allowedTools: ["resolve-library-id", "query-docs"],
      readOnly: true,
      timeoutMs: 20000,
    }],
  };
  const writable = structuredClone(config);
  writable.servers[0].readOnly = false;
  assert.throws(() => parseMcpServerConfig(writable, { env: {}, nodeEnv: "production" }), /readOnly/);

  const extraHeader = structuredClone(config);
  extraHeader.servers[0].headersEnv = ["CONTEXT7_MCP_X_API_KEY"];
  assert.throws(() => parseMcpServerConfig(extraHeader, {
    env: { CONTEXT7_MCP_X_API_KEY: "not-allowed" },
    nodeEnv: "production",
  }), /only supports optional Bearer authentication/);
});
