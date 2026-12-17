import { handleSlackConversationEvent } from "../adapters/slack/slackConversationAdapter.js";

/**
 * Backwards-compatible entry point for existing Slack event handlers.
 * Slack-specific normalization and delivery live in the adapter.
 */
export function handleAppMention(event, options = {}) {
  return handleSlackConversationEvent(event, options);
}
