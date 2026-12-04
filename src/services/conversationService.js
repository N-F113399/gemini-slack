import logger from "../utils/logger.js";
import { saveMessage } from "./messageStore.js";
import { buildContext } from "./contextService.js";
import { updateSummaryIfNeeded } from "./conversationSummaryService.js";
import { sendSlackMessage } from "./slackService.js";
import { generate } from "./gemini/geminiService.js";
import { buildPrompt } from "./gemini/promptBuilder.js";
import { resolveMessageContents } from "./content/messageContentResolver.js";
import { adaptContentsToGeminiParts } from "./content/adapters/geminiContentAdapter.js";
import { ContentError } from "./content/contentErrors.js";
import { createConfiguredSearchService } from "./search/searchServiceFactory.js";
import { decideSearch } from "./search/searchDecision.js";
import { selectEvidence, buildSelectedEvidenceText } from "./search/evidenceSelector.js";
import { wrapExternalGeminiPart, wrapExternalContent } from "./security/externalContentGuard.js";
import { buildAttributionInstruction } from "./search/evidenceAttribution.js";
import { evaluateCitationCoverage } from "./search/citationCoverage.js";
import { evaluateSearchSources, detectSourceConflicts } from "./search/searchSourceEvaluator.js";
import { scoreSearchAnswer } from "./search/searchQualityScorer.js";
import { buildSearchQueryPlan, SEARCH_QUERY_SYSTEM_PROMPT } from "./search/searchQueryBuilder.js";
import { executeSearchQueryPlan } from "./search/searchQueryExecutor.js";
import { usageTracker } from "./usage/usageTracker.js";

const DEFAULT_HISTORY_LIMIT = 10;
const DEFAULT_MAX_USER_MESSAGE_LENGTH = 4000;

export async function handleAppMention(event) {
  const safeEvent = event || {};
  const userId = safeEvent.user;
  const channelId = safeEvent.channel;
  const threadTs = safeEvent.thread_ts || safeEvent.ts;
  const rawText = safeEvent.text || "";

  const missingFields = [];
  if (!userId) missingFields.push("user");
  if (!channelId) missingFields.push("channel");
  if (!safeEvent.text && (!safeEvent.files || safeEvent.files.length === 0)) missingFields.push("text");

  if (missingFields.length > 0) {
    const guidance = "メンションの形式が不正です。もう一度メッセージを送ってください。";
    logger.warn(`Missing required event fields: ${missingFields.join(", ")}`);
    if (channelId) {
      try { await sendSlackMessage(channelId, threadTs, guidance); } catch (err) {
        logger.error(`Failed to send missing-field guidance: ${err.message}`);
      }
    }
    return;
  }

  const userMessage = rawText.replace(/<@[^>]+>\s*/, "").trim();
  const maxUserMessageLengthEnv = Number(process.env.MAX_USER_MESSAGE_LENGTH);
  const maxUserMessageLength = Number.isFinite(maxUserMessageLengthEnv)
    ? maxUserMessageLengthEnv
    : DEFAULT_MAX_USER_MESSAGE_LENGTH;

  if (!userMessage && (!safeEvent.files || safeEvent.files.length === 0)) {
    await sendSlackMessage(channelId, threadTs, "質問や添付ファイルを入力してください。");
    return;
  }

  if (userMessage.length > maxUserMessageLength) {
    await sendSlackMessage(channelId, threadTs, `メッセージが長すぎます。${maxUserMessageLength}文字以内で入力してください。`);
    return;
  }

  try {
    await saveMessage({
      channel_id: channelId,
      thread_ts: threadTs,
      message_ts: event.ts,
      user_id: userId,
      role: "user",
      text: userMessage || "[file attachment]",
    });
    logger.debug("💾 incoming message saved to DB");
  } catch (err) {
    logger.error("Failed to save incoming user message: " + err.message);
  }

  const historyLimitEnv = Number(process.env.HISTORY_MAX);
  const historyLimit = Number.isFinite(historyLimitEnv) && historyLimitEnv > 0
    ? historyLimitEnv
    : DEFAULT_HISTORY_LIMIT;

  let context = { summary: null, summaryMessageCount: 0, recentMessages: [] };
  try {
    context = await buildContext({
      channel_id: channelId,
      thread_ts: threadTs,
      current_message_ts: event.ts,
      recentLimit: historyLimit,
    });
    logger.info(`🔎 Retrieved context: summary=${Boolean(context.summary)} recentMessages=${context.recentMessages.length}`);
  } catch (err) {
    logger.error("Failed to build conversation context: " + err.message);
  }

  const searchDecision = decideSearch(userMessage);
  const inputParts = [];
  let searchSources = [];
  let searchSourceQuality = null;
  let searchSourceConflicts = [];

  if (searchDecision.shouldSearch) {
    const searchService = createConfiguredSearchService();
    if (!searchService) {
      logger.warn("Web search requested but no search provider is configured");
      await sendSlackMessage(channelId, threadTs, "Web検索が設定されていません。検索APIのキーを設定してください。");
      return;
    }

    try {
      const queryPlanningStartedAt = Date.now();
      const queryPlan = await buildSearchQueryPlan({
        originalMessage: userMessage,
        decision: searchDecision,
        generateQueryPlan: process.env.SEARCH_QUERY_GENERATION_ENABLED === "false"
          ? null
          : async ({ originalMessage }) => {
            const generated = await generate({
              systemPrompt: SEARCH_QUERY_SYSTEM_PROMPT,
              contents: [{ parts: [{ text: JSON.stringify({ userRequest: originalMessage }) }] }],
            });
            return generated.text;
          },
      });
      logger.info(
        `🔎 Web search planned: reason=${searchDecision.reason} mode=${queryPlan.metadata.generatedBy} queryCount=${queryPlan.queries.length} intents=${queryPlan.queries.map(query => query.intent).join(",")} planningLatencyMs=${Date.now() - queryPlanningStartedAt} fallbackReason=${queryPlan.metadata.fallbackReason || "none"}`,
      );
      const searchResponse = await executeSearchQueryPlan({
        plan: queryPlan,
        searchService,
        maxResultsPerQuery: 5,
        maxTotalResults: 15,
        concurrency: 2,
      });
      if (searchResponse.metadata.failedQueryCount > 0) {
        logger.warn(
          `Web search partially completed: failedQueries=${searchResponse.metadata.failedQueryCount} deduplicatedResults=${searchResponse.metadata.deduplicatedResultCount}`,
        );
      }

      const selection = selectEvidence(searchResponse, {
        maxResults: 5,
        maxEvidenceChars: 4000,
      });
      const searchContext = buildSelectedEvidenceText(selection);
      if (searchContext) {
        inputParts.push({
          text: buildAttributionInstruction(),
        });
        inputParts.push({
          text: wrapExternalContent(searchContext, {
            source: `web search (${searchResponse.provider.name})`,
          }),
        });
      }
      searchSources = selection.items.map((item, index) => ({
        index: index + 1,
        sourceId: `S${index + 1}`,
        title: item.source?.title || item.source?.url || `Source ${index + 1}`,
        url: item.source?.url || null,
        provider: item.source?.provider || null,
        type: item.source?.type || null,
      }));
      const evaluatedSources = evaluateSearchSources(selection.items.map(item => item.result));
      searchSourceConflicts = detectSourceConflicts(evaluatedSources);
      searchSourceQuality = evaluatedSources.map(item => ({
        index: item.index + 1,
        sourceId: `S${item.index + 1}`,
        domain: item.domain,
        qualityScore: item.qualityScore,
        authorityScore: item.authorityScore,
        ageDays: item.ageDays,
      }));
      logger.info(`🔎 Web search completed: provider=${searchResponse.provider.name} queries=${searchResponse.metadata.queryCount} results=${searchResponse.results.length} deduplicated=${searchResponse.metadata.deduplicatedResultCount} selected=${selection.resultCount}`);
    } catch (err) {
      logger.error(`Web search failed: ${err.message}`);
      await sendSlackMessage(channelId, threadTs, "Web検索に失敗しました。検索サービスの設定または利用状況を確認してください。");
      return;
    }
  }

  try {
    const resolved = await resolveMessageContents({
      files: safeEvent.files || [],
      text: userMessage,
    });
    const resolvedParts = adaptContentsToGeminiParts(resolved.contents);
    inputParts.push(...resolvedParts.flatMap((part) => (
      wrapExternalGeminiPart(part, { source: "message content" })
    )));
    logger.info(`📎 Prepared ${resolved.fileCount} attachment(s) and ${resolved.urlCount} URL(s) for Gemini`);

    if (resolved.unsupportedFiles.length > 0) {
      logger.info(`Ignoring ${resolved.unsupportedFiles.length} unsupported attachment(s)`);
      if (resolved.contents.length === 0 && (safeEvent.files || []).length > 0) {
        await sendSlackMessage(channelId, threadTs, "添付されたファイル形式には現在対応していません。");
        return;
      }
    }
  } catch (err) {
    const message = err instanceof ContentError
      ? `外部コンテンツを処理できませんでした: ${err.message}`
      : "外部コンテンツの処理中にエラーが発生しました。";
    logger.error(`Failed to process external content: ${err.message}`);
    await sendSlackMessage(channelId, threadTs, message);
    return;
  }

  const systemPrompt = process.env.SYSTEM_PROMPT || "";
  const contents = buildPrompt({
    systemPrompt,
    history: context.recentMessages,
    summary: context.summary,
    userMessage: userMessage || "添付したファイルを確認してください。",
    inputParts,
  });

  let result;
  const geminiStartedAt = Date.now();
  try {
    result = await generate({ contents, systemPrompt });
    const usage = result.usage || {};
    const citationCoverage = searchSources.length > 0
      ? evaluateCitationCoverage(result.text || "", searchSources.length)
      : null;
    const qualityScore = searchSources.length > 0
      ? scoreSearchAnswer({
        citationCoverage,
        evaluatedSources: searchSourceQuality || [],
        conflicts: searchSourceConflicts,
      })
      : null;
    usageTracker.record({
      provider: "gemini",
      service: "gemini",
      operation: "generate",
      success: true,
      latencyMs: Date.now() - geminiStartedAt,
      inputTokens: usage.promptTokenCount ?? usage.inputTokenCount,
      outputTokens: usage.candidatesTokenCount ?? usage.outputTokenCount,
      totalTokens: usage.totalTokenCount,
      metadata: {
        model: result.model,
        citationCoverage,
        sourceQuality: searchSourceQuality,
        sourceConflicts: searchSourceConflicts,
        qualityScore,
      },
    });
    if (citationCoverage?.hasInvalidCitation) {
      logger.warn(`Citation evaluation found invalid source IDs: ${citationCoverage.invalidCitations.join(", ")}`);
    }
    if (qualityScore?.lowQuality) {
      logger.warn(`Search answer quality score is low: score=${qualityScore.score} flags=${qualityScore.flags.join(",")}`);
    }
  } catch (err) {
    usageTracker.record({
      provider: "gemini",
      service: "gemini",
      operation: "generate",
      success: false,
      latencyMs: Date.now() - geminiStartedAt,
      metadata: { code: err?.code || null },
    });
    logger.error(`Gemini API Error: ${err.message}`);
    await sendSlackMessage(channelId, threadTs, "Gemini でエラーが発生しました。少し時間をおいて再度お試しください。");
    return;
  }

  const cleanReply = result.text || "（応答がありませんでした）";
  const sourceText = searchSources.length > 0
    ? `\n\nSources:\n${searchSources
      .map(source => `[${source.sourceId}] ${source.url ? `<${source.url}|${source.title}>` : source.title}`)
      .join("\n")}`
    : "";
  const displayReply = `${cleanReply}${sourceText}\n\n---\n使用モデル: ${result.model}`;

  try {
    const slackResp = await sendSlackMessage(channelId, threadTs, displayReply);
    if (slackResp && slackResp.ok) {
      const botTs = slackResp.ts || (slackResp.message && slackResp.message.ts) || String(Date.now() / 1000);
      await saveMessage({
        channel_id: channelId,
        thread_ts: threadTs || botTs,
        message_ts: botTs,
        user_id: null,
        role: "bot",
        text: cleanReply,
      });
      updateSummaryIfNeeded({ channel_id: channelId, thread_ts: threadTs })
        .catch((err) => logger.error(`Detached summary update failed: ${err.message}`));
    } else {
      logger.error("Slack post returned not-ok when trying to send Gemini reply");
    }
  } catch (err) {
    logger.error("Failed to send or save bot message: " + err.message);
    try { await sendSlackMessage(channelId, threadTs, "返信の送信中にエラーが発生しました。"); } catch (_) {}
  }
}
