import fetch from "node-fetch";

const SLACK_API_URL = "https://slack.com/api";
const DEFAULT_TIMEOUT_MS = 5_000;

async function callSlackApi(method, payload, { fetchImpl = fetch } = {}) {
  const timeoutMs = Number(process.env.SLACK_API_TIMEOUT_MS) > 0
    ? Math.min(Number(process.env.SLACK_API_TIMEOUT_MS), 10_000)
    : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${SLACK_API_URL}/${method}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = await response.json();
    if (!data?.ok) throw new Error(`Slack API request failed: ${data?.error || "unknown_error"}`);
    return data;
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("Slack API request timed out");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendSlackMessage(channel, thread_ts, text, options = {}) {
  const payloadLength = typeof text === "string" ? text.length : 0;
  const payloadBytes = Buffer.byteLength(typeof text === "string" ? text : "", "utf8");
  const data = await callSlackApi("chat.postMessage", {
    channel,
    ...(thread_ts ? { thread_ts } : {}),
    text,
  }, options);
  return data;
}

export async function sendSlackEphemeralMessage(channel, user, text, options = {}) {
  if (!channel || !user || typeof text !== "string" || !text.trim()) {
    throw new TypeError("channel, user, and text are required");
  }
  return callSlackApi("chat.postEphemeral", { channel, user, text }, options);
}

export async function getSlackUserInfo(userId, { fetchImpl = fetch } = {}) {
  if (typeof userId !== "string" || !userId.trim()) throw new TypeError("userId is required");
  return callSlackApi("users.info", { user: userId }, { fetchImpl });
}
