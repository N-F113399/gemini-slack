import fetch from "node-fetch";
import logger from "../utils/logger.js";

const SLACK_API_URL = "https://slack.com/api";
const DEFAULT_TIMEOUT_MS = 10_000;

function getTimeoutMs() {
  const value = Number(process.env.SLACK_API_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_TIMEOUT_MS;
}

async function callSlackApi(method, payload, { fetchImpl = fetch, allowErrorResponse = false } = {}) {
  const controller = new AbortController();
  const timeoutMs = getTimeoutMs();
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
    if (!data?.ok && !allowErrorResponse) throw new Error(`Slack API request failed: ${data?.error || "unknown_error"}`);
    return data;
  } catch (error) {
    if (error?.name === "AbortError") throw new Error(`Slack API request timed out after ${timeoutMs}ms`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendSlackMessage(channel, thread_ts, text, { fetchImpl = fetch } = {}) {
  const payloadLength = typeof text === "string" ? text.length : 0;
  const payloadBytes = Buffer.byteLength(typeof text === "string" ? text : "", "utf8");
  logger.info(`Slack message send started: channel=${channel}, threadTs=${thread_ts || "none"}, textLength=${payloadLength}, textBytes=${payloadBytes}`);
  try {
    const data = await callSlackApi("chat.postMessage", {
      channel, ...(thread_ts ? { thread_ts } : {}), text,
    }, { fetchImpl, allowErrorResponse: true });
    if (!data?.ok) logger.error(`Slack API error: ${data?.error || "unknown_error"} (channel=${channel}, textLength=${payloadLength}, textBytes=${payloadBytes})`);
    const warnings = Array.isArray(data?.response_metadata?.warnings) ? data.response_metadata.warnings : [];
    if (warnings.length > 0) {
      logger.warn(`Slack API returned message warnings: ${JSON.stringify(warnings)} (channel=${channel}, threadTs=${thread_ts || "none"}, textLength=${payloadLength}, textBytes=${payloadBytes})`);
    }
    if (warnings.some(warning => String(warning).toLowerCase().includes("truncat"))) {
      logger.warn(`Slack may have truncated the message (channel=${channel}, threadTs=${thread_ts || "none"}, textLength=${payloadLength}, textBytes=${payloadBytes})`);
    }
    logger.info(`Slack message send completed: ok=${Boolean(data?.ok)}, channel=${channel}, threadTs=${thread_ts || "none"}, textLength=${payloadLength}, textBytes=${payloadBytes}`);
    return data;
  } catch (error) {
    logger.error(`Slack message send failed: channel=${channel}, category=${error?.name === "AbortError" ? "timeout" : "api_error"}`);
    throw error;
  }
}

export async function sendSlackEphemeralMessage(channel, user, text, options = {}) {
  if (!channel || !user || typeof text !== "string" || !text.trim()) {
    throw new TypeError("channel, user, and text are required");
  }
  return callSlackApi("chat.postEphemeral", { channel, user, text }, options);
}

export async function getSlackUserInfo(userId, options = {}) {
  if (typeof userId !== "string" || !userId.trim()) throw new TypeError("userId is required");
  return callSlackApi("users.info", { user: userId }, options);
}

export async function sendSlackCommandResponse(responseUrl, text, { fetchImpl = fetch } = {}) {
  let target;
  try { target = new URL(responseUrl); } catch { throw new TypeError("A valid Slack response_url is required"); }
  if (target.protocol !== "https:" || target.hostname !== "hooks.slack.com"
    || target.username || target.password || target.port) {
    throw new TypeError("Untrusted Slack response_url");
  }
  const controller = new AbortController();
  const timeoutMs = 5_000;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(target.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ response_type: "ephemeral", replace_original: true, text }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("Slack command response delivery failed");
    return true;
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("Slack command response timed out");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
