import test from "node:test";
import assert from "node:assert/strict";
import { sendSlackMessage } from "../src/services/slackService.js";

test("sendSlackMessage passes Slack auth, UTF-8 JSON charset, and message payload", async () => {
  const originalToken = process.env.SLACK_BOT_TOKEN;
  process.env.SLACK_BOT_TOKEN = "test-token";

  let received;
  try {
    const result = await sendSlackMessage("C123", "123.456", "こんにちは", {
      fetchImpl: async (url, options) => {
        received = { url, options };
        return {
          async json() {
            return { ok: true, ts: "999.1" };
          },
        };
      },
    });

    assert.deepEqual(result, { ok: true, ts: "999.1" });
    assert.equal(received.url, "https://slack.com/api/chat.postMessage");
    assert.equal(received.options.headers.Authorization, "Bearer test-token");
    assert.equal(received.options.headers["Content-Type"], "application/json; charset=utf-8");
    assert.deepEqual(JSON.parse(received.options.body), {
      channel: "C123",
      thread_ts: "123.456",
      text: "こんにちは",
    });
    assert.ok(received.options.signal instanceof AbortSignal);
  } finally {
    if (originalToken === undefined) delete process.env.SLACK_BOT_TOKEN;
    else process.env.SLACK_BOT_TOKEN = originalToken;
  }
});

test("sendSlackMessage aborts after configured timeout", async () => {
  const originalTimeout = process.env.SLACK_API_TIMEOUT_MS;
  process.env.SLACK_API_TIMEOUT_MS = "10";

  try {
    await assert.rejects(
      () =>
        sendSlackMessage("C123", null, "hello", {
          fetchImpl: async (_url, { signal }) =>
            new Promise((_resolve, reject) => {
              signal.addEventListener("abort", () => {
                const error = new Error("aborted");
                error.name = "AbortError";
                reject(error);
              });
            }),
        }),
      /Slack API request timed out after 10ms/,
    );
  } finally {
    if (originalTimeout === undefined) delete process.env.SLACK_API_TIMEOUT_MS;
    else process.env.SLACK_API_TIMEOUT_MS = originalTimeout;
  }
});

import { sendSlackEphemeralMessage, getSlackUserInfo } from "../src/services/slackService.js";

test("Slack ephemeral messages use UTF-8 JSON and remain private to the target user", async () => {
  const originalToken = process.env.SLACK_BOT_TOKEN;
  process.env.SLACK_BOT_TOKEN = "test-token";
  let received;
  try {
    await sendSlackEphemeralMessage("C123", "U123", "Shared memory notice", {
      fetchImpl: async (url, options) => {
        received = { url, options };
        return { json: async () => ({ ok: true, message_ts: "1.2" }) };
      },
    });
    assert.equal(received.url, "https://slack.com/api/chat.postEphemeral");
    assert.equal(received.options.headers["Content-Type"], "application/json; charset=utf-8");
    assert.deepEqual(JSON.parse(received.options.body), {
      channel: "C123", user: "U123", text: "Shared memory notice",
    });
  } finally {
    if (originalToken === undefined) delete process.env.SLACK_BOT_TOKEN;
    else process.env.SLACK_BOT_TOKEN = originalToken;
  }
});

test("Slack user info uses the users.info API", async () => {
  const originalToken = process.env.SLACK_BOT_TOKEN;
  process.env.SLACK_BOT_TOKEN = "test-token";
  try {
    const result = await getSlackUserInfo("U123", {
    fetchImpl: async (url, options) => {
      assert.equal(url, "https://slack.com/api/users.info");
      assert.equal(options.headers.Authorization, "Bearer test-token");
      return { json: async () => ({ ok: true, user: { id: "U123" } }) };
    },
  });
    assert.equal(result.user.id, "U123");
  } finally {
    if (originalToken === undefined) delete process.env.SLACK_BOT_TOKEN;
    else process.env.SLACK_BOT_TOKEN = originalToken;
  }
});

test("Slack slash command follow-up only posts to the Slack response host", async () => {
  let received;
  await (await import("../src/services/slackService.js")).sendSlackCommandResponse(
    "https://hooks.slack.com/commands/test",
    "Completed",
    { fetchImpl: async (url, options) => {
      received = { url, options };
      return { ok: true };
    } },
  );
  assert.equal(received.url, "https://hooks.slack.com/commands/test");
  assert.deepEqual(JSON.parse(received.options.body), {
    response_type: "ephemeral", replace_original: true, text: "Completed",
  });
  await assert.rejects(
    async () => (await import("../src/services/slackService.js")).sendSlackCommandResponse(
      "https://evil.example/commands/test", "No",
    ),
    /Untrusted Slack response_url/,
  );
});
