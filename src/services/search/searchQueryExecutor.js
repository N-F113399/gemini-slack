import { createSearchQuery, createSearchResponse, createSearchResult, SEARCH_QUOTA_TYPES } from "./searchModels.js";

const DEFAULT_MAX_QUERIES = 3;
const DEFAULT_MAX_CONCURRENCY = 2;
const DEFAULT_MAX_RESULTS_PER_QUERY = 5;
const DEFAULT_MAX_TOTAL_RESULTS = 15;
const TRACKING_PARAMETERS = /^(?:utm_.+|fbclid|gclid|mc_cid|mc_eid|ref_src)$/i;

export function normalizeResultUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMETERS.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
    return url.toString();
  } catch {
    return value.trim();
  }
}

function uniqueStrings(values) {
  return [...new Set(values.filter(value => typeof value === "string" && value.trim()))];
}

function hasBetterRanking(candidate, current) {
  const candidateScore = candidate?.ranking?.score;
  const currentScore = current?.ranking?.score;
  if (typeof candidateScore === "number" && typeof currentScore === "number") {
    return candidateScore > currentScore;
  }
  if (typeof candidateScore === "number") return true;
  if (typeof currentScore === "number") return false;
  const candidatePosition = candidate?.ranking?.position;
  const currentPosition = current?.ranking?.position;
  return Number.isInteger(candidatePosition)
    && (!Number.isInteger(currentPosition) || candidatePosition < currentPosition);
}

function mergeDuplicateResults(current, candidate, query) {
  const winner = hasBetterRanking(candidate, current) ? candidate : current;
  const other = winner === candidate ? current : candidate;
  const queryIds = uniqueStrings([
    ...(current.metadata?.queryIds || []),
    ...(candidate.metadata?.queryIds || []),
    query.id,
  ]);
  const queryIntents = uniqueStrings([
    ...(current.metadata?.queryIntents || []),
    ...(candidate.metadata?.queryIntents || []),
    query.intent,
  ]);

  return createSearchResult({
    ...winner,
    evidence: {
      description: winner.evidence.description || other.evidence.description,
      snippet: winner.evidence.snippet || other.evidence.snippet,
      snippets: uniqueStrings([...(winner.evidence.snippets || []), ...(other.evidence.snippets || [])]),
      highlights: uniqueStrings([...(winner.evidence.highlights || []), ...(other.evidence.highlights || [])]),
      text: winner.evidence.text || other.evidence.text,
      summary: winner.evidence.summary || other.evidence.summary,
    },
    publication: {
      publishedAt: winner.publication.publishedAt || other.publication.publishedAt,
      author: winner.publication.author || other.publication.author,
    },
    media: {
      thumbnailUrl: winner.media.thumbnailUrl || other.media.thumbnailUrl,
      faviconUrl: winner.media.faviconUrl || other.media.faviconUrl,
    },
    metadata: {
      ...winner.metadata,
      queryIds,
      queryIntents,
    },
  });
}

function annotateResult(result, query) {
  return createSearchResult({
    ...result,
    metadata: {
      ...result.metadata,
      queryIds: uniqueStrings([...(result.metadata?.queryIds || []), query.id]),
      queryIntents: uniqueStrings([...(result.metadata?.queryIntents || []), query.intent]),
    },
  });
}

async function runWithConcurrency(items, concurrency, task) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, items.length);

  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      try {
        results[index] = { status: "fulfilled", value: await task(items[index], index) };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  }));

  return results;
}

function sumIfAllFinite(values) {
  return values.every(value => typeof value === "number" && Number.isFinite(value))
    ? values.reduce((total, value) => total + value, 0)
    : null;
}

/**
 * Execute a bounded query plan through SearchService and aggregate the results.
 * Partial failures are tolerated when at least one query succeeds.
 */
export async function executeSearchQueryPlan({
  plan,
  searchService,
  maxResultsPerQuery = DEFAULT_MAX_RESULTS_PER_QUERY,
  maxTotalResults = DEFAULT_MAX_TOTAL_RESULTS,
  concurrency = DEFAULT_MAX_CONCURRENCY,
} = {}) {
  if (!plan || !Array.isArray(plan.queries) || plan.queries.length === 0) {
    throw new TypeError("A query plan with at least one query is required");
  }
  if (!searchService || typeof searchService.search !== "function") {
    throw new TypeError("searchService.search must be a function");
  }
  if (!Number.isInteger(maxResultsPerQuery) || maxResultsPerQuery <= 0) {
    throw new TypeError("maxResultsPerQuery must be a positive integer");
  }
  if (!Number.isInteger(maxTotalResults) || maxTotalResults <= 0) {
    throw new TypeError("maxTotalResults must be a positive integer");
  }
  if (!Number.isInteger(concurrency) || concurrency <= 0) {
    throw new TypeError("concurrency must be a positive integer");
  }

  const queries = plan.queries.slice(0, DEFAULT_MAX_QUERIES);
  const outcomes = await runWithConcurrency(queries, concurrency, async query => {
    const response = await searchService.search({
      text: query.text,
      language: query.language,
      region: query.region,
      recency: query.recency,
      domains: query.domains,
      maxResults: maxResultsPerQuery,
      metadata: {
        queryId: query.id,
        queryIntent: query.intent,
        queryPlanGeneratedBy: plan.metadata?.generatedBy || "unknown",
      },
    });
    return { query, response };
  });

  const successful = outcomes
    .filter(outcome => outcome?.status === "fulfilled")
    .map(outcome => outcome.value);
  const failures = outcomes
    .map((outcome, index) => outcome?.status === "rejected"
      ? { queryId: queries[index].id, intent: queries[index].intent, message: outcome.reason?.message || "Search failed" }
      : null)
    .filter(Boolean);

  if (successful.length === 0) {
    throw outcomes.find(outcome => outcome?.status === "rejected")?.reason
      || new Error("All planned search queries failed");
  }

  const deduplicated = new Map();
  let rawResultCount = 0;
  for (const { query, response } of successful) {
    for (const result of response.results || []) {
      rawResultCount += 1;
      const annotated = annotateResult(result, query);
      const key = normalizeResultUrl(result?.source?.url) || (result?.id ? "id:" + result.id : null);
      if (!key) continue;
      const existing = deduplicated.get(key);
      deduplicated.set(
        key,
        existing ? mergeDuplicateResults(existing, annotated, query) : annotated,
      );
    }
  }

  const allUniqueResults = [...deduplicated.values()];
  const results = allUniqueResults.slice(0, maxTotalResults);
  const providerNames = uniqueStrings(successful.map(item => item.response.provider?.name));
  const quotaTypes = uniqueStrings(successful.map(item => item.response.usage?.quotaType));
  const totalLatencyMs = sumIfAllFinite(successful.map(item => item.response.provider?.latencyMs));
  const credits = sumIfAllFinite(successful.map(item => item.response.usage?.credits));
  const requests = successful.reduce(
    (total, item) => total + (Number.isFinite(item.response.usage?.requests) ? item.response.usage.requests : 1),
    0,
  );

  return createSearchResponse({
    query: createSearchQuery({
      text: queries.map(query => query.text).join(" | "),
      maxResults: maxTotalResults,
      metadata: {
        queryIds: queries.map(query => query.id),
        queryIntents: queries.map(query => query.intent),
      },
    }),
    provider: {
      name: providerNames.length === 1 ? providerNames[0] : "multi",
      latencyMs: totalLatencyMs,
    },
    results,
    usage: {
      quotaType: quotaTypes.length === 1 ? quotaTypes[0] : SEARCH_QUOTA_TYPES.UNKNOWN,
      credits,
      requests,
    },
    metadata: {
      aggregated: successful.length > 1 || queries.length > 1,
      queryCount: queries.length,
      successfulQueryCount: successful.length,
      failedQueryCount: failures.length,
      rawResultCount,
      uniqueResultCount: allUniqueResults.length,
      deduplicatedResultCount: rawResultCount - allUniqueResults.length,
      droppedResultCount: allUniqueResults.length - results.length,
      failures,
      queryResults: successful.map(({ query, response }) => ({
        queryId: query.id,
        intent: query.intent,
        provider: response.provider?.name || null,
        resultCount: response.results?.length || 0,
      })),
    },
  });
}
