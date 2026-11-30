import "dotenv/config";
import { SEARCH_QUERY_EVALUATION_CASES } from "../test/fixtures/searchQueryEvaluationCases.js";
import { decideSearch } from "../src/services/search/searchDecision.js";
import { buildSearchQueryPlan, SEARCH_QUERY_SYSTEM_PROMPT } from "../src/services/search/searchQueryBuilder.js";
import { executeSearchQueryPlan } from "../src/services/search/searchQueryExecutor.js";
import { evaluateSearchQualityCase } from "../src/services/search/searchQueryEvaluation.js";
import { generate } from "../src/services/gemini/geminiService.js";
import { createConfiguredSearchService } from "../src/services/search/searchServiceFactory.js";
import { getConfiguredSearchProviderNames } from "../src/services/search/searchProviderFactory.js";

const planOnly = process.argv.includes("--plan-only");
const compareBaseline = process.argv.includes("--compare-baseline");
const caseIdArg = process.argv.find(argument => argument.startsWith("--case-id="));
const requestedCaseId = caseIdArg ? caseIdArg.slice("--case-id=".length) : null;
const evaluationCases = requestedCaseId
  ? SEARCH_QUERY_EVALUATION_CASES.filter(testCase => testCase.id === requestedCaseId)
  : SEARCH_QUERY_EVALUATION_CASES;

if (requestedCaseId && evaluationCases.length === 0) {
  throw new Error("Unknown search quality evaluation case");
}

if (!process.env.GEMINI_API_KEY) {
  throw new Error("GEMINI_API_KEY is required to run the live query-planning evaluation");
}

const searchService = planOnly ? null : createConfiguredSearchService();
if (!planOnly && !searchService) {
  throw new Error("No search provider is configured. Set the provider API key or pass --plan-only.");
}

const caseResults = [];

for (const testCase of evaluationCases) {
  const decision = decideSearch(testCase.message);
  if (!decision.shouldSearch) {
    caseResults.push({
      caseId: testCase.id,
      error: "Search decision did not trigger for this evaluation case",
      decision,
    });
    continue;
  }

  const baselinePlan = {
    originalMessage: testCase.message,
    queries: [{ id: "q1", text: decision.query, intent: "raw_user_query" }],
  };
  const baselineMetrics = evaluateSearchQualityCase({ testCase, plan: baselinePlan });
  const plannerStartedAt = Date.now();
  let plannerUsage = null;
  let plannerError = null;
  const plan = await buildSearchQueryPlan({
    originalMessage: testCase.message,
    decision,
    generateQueryPlan: async ({ originalMessage }) => {
      try {
        const generated = await generate({
          systemPrompt: SEARCH_QUERY_SYSTEM_PROMPT,
          contents: [{ parts: [{ text: JSON.stringify({ userRequest: originalMessage }) }] }],
        });
        plannerUsage = generated.usage || null;
        return generated.text;
      } catch (error) {
        plannerError = { name: error?.name || "Error", code: error?.code || null };
        throw error;
      }
    },
  });
  const plannerLatencyMs = Date.now() - plannerStartedAt;

  let searchResponse = null;
  let retrievalError = null;
  let retrievalErrorDetails = null;
  let baselineSearchResponse = null;
  let baselineRetrievalError = null;
  let baselineRetrievalErrorDetails = null;
  if (searchService) {
    try {
      searchResponse = await executeSearchQueryPlan({
        plan,
        searchService,
        maxResultsPerQuery: 5,
        maxTotalResults: 15,
        concurrency: 2,
      });
    } catch (error) {
      retrievalError = error?.message || "Search failed";
      retrievalErrorDetails = { name: error?.name || "Error", code: error?.code || null, provider: error?.provider || null, status: error?.status || null };
    }
    if (compareBaseline) {
      try {
        baselineSearchResponse = await searchService.search({
          text: decision.query,
          language: testCase.language || null,
          maxResults: 5,
        });
      } catch (error) {
        baselineRetrievalError = error?.message || "Baseline search failed";
        baselineRetrievalErrorDetails = { name: error?.name || "Error", code: error?.code || null, provider: error?.provider || null, status: error?.status || null };
      }
    }
  }

  const metrics = evaluateSearchQualityCase({ testCase, plan, searchResponse });
  const baselineMetricsWithRetrieval = compareBaseline
    ? evaluateSearchQualityCase({ testCase, plan: baselinePlan, searchResponse: baselineSearchResponse })
    : baselineMetrics;
  caseResults.push({
    caseId: testCase.id,
    description: testCase.description,
    planningMode: plan.metadata.generatedBy,
    fallbackReason: plan.metadata.fallbackReason || null,
    plannerError,
    plannerLatencyMs,
    plannerTokens: {
      input: plannerUsage?.promptTokenCount ?? plannerUsage?.inputTokenCount ?? null,
      output: plannerUsage?.candidatesTokenCount ?? plannerUsage?.outputTokenCount ?? null,
      total: plannerUsage?.totalTokenCount ?? null,
    },
    baselineDirect: {
      query: decision.query,
      metrics: baselineMetricsWithRetrieval,
      retrievalError: baselineRetrievalError,
      retrievalErrorDetails: baselineRetrievalErrorDetails,
    },
    queries: plan.queries,
    metrics,
    retrievalError,
    retrievalErrorDetails,
    search: searchResponse ? {
      provider: searchResponse.provider.name,
      usage: searchResponse.usage,
      metadata: searchResponse.metadata,
      results: searchResponse.results.slice(0, 5).map(result => ({
        title: result.source.title,
        url: result.source.url,
        highlights: result.evidence.highlights.slice(0, 2),
        snippet: result.evidence.snippet,
        queryIds: result.metadata.queryIds || [],
      })),
    } : null,
  });
}

const validMetrics = caseResults.map(result => result.metrics).filter(Boolean);
const average = values => {
  const available = values.filter(value => typeof value === "number");
  return available.length > 0
    ? Math.round((available.reduce((sum, value) => sum + value, 0) / available.length) * 1000) / 1000
    : null;
};

const report = {
  generatedAt: new Date().toISOString(),
  mode: planOnly ? "plan-only" : "query-and-retrieval",
  configuredSearchProviders: getConfiguredSearchProviderNames(),
  caseCount: evaluationCases.length,
  completedCaseCount: validMetrics.length,
  aggregate: {
    averagePlanScore: average(validMetrics.map(metrics => metrics.planScore)),
    averageQueryTermCoverage: average(validMetrics.map(metrics => metrics.queryTermCoverage)),
    averageQueryGroupCoverage: average(validMetrics.map(metrics => metrics.queryGroupCoverage)),
    averageQueryLength: average(validMetrics.map(metrics => metrics.averageQueryLength)),
    averageRetrievalScore: average(validMetrics.map(metrics => metrics.retrieval?.retrievalScore ?? null)),
    averageBaselineRetrievalScore: average(caseResults.map(result => result.baselineDirect?.metrics?.retrieval?.retrievalScore ?? null)),
    averageBaselineResultTermCoverage: average(caseResults.map(result => result.baselineDirect?.metrics?.retrieval?.resultTermCoverage ?? null)),
    averageBaselineDomainCoverage: average(caseResults.map(result => result.baselineDirect?.metrics?.retrieval?.domainCoverage ?? null)),
    averageBaselineUrlUniqueness: average(caseResults.map(result => result.baselineDirect?.metrics?.retrieval?.urlUniqueness ?? null)),
    retrievalScoreDeltaVsBaseline: (() => {
      const generated = average(validMetrics.map(metrics => metrics.retrieval?.retrievalScore ?? null));
      const baseline = average(caseResults.map(result => result.baselineDirect?.metrics?.retrieval?.retrievalScore ?? null));
      return generated === null || baseline === null ? null : Math.round((generated - baseline) * 1000) / 1000;
    })(),
    fallbackCount: caseResults.filter(result => result.planningMode === "fallback").length,
    retrievalFailureCount: caseResults.filter(result => result.retrievalError).length,
    totalPlannerLatencyMs: caseResults.reduce((sum, result) => sum + (result.plannerLatencyMs || 0), 0),
    totalPlannerInputTokens: caseResults.reduce((sum, result) => sum + (result.plannerTokens?.input || 0), 0),
    totalPlannerOutputTokens: caseResults.reduce((sum, result) => sum + (result.plannerTokens?.output || 0), 0),
  },
  cases: caseResults,
};

console.log(JSON.stringify(report, null, 2));
