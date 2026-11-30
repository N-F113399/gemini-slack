import test from "node:test";
import assert from "node:assert/strict";
import { executeSearchQueryPlan, normalizeResultUrl } from "../src/services/search/searchQueryExecutor.js";
import { createSearchResult } from "../src/services/search/searchModels.js";
import { buildSearchQueryPlan } from "../src/services/search/searchQueryBuilder.js";

function query(id, text = "query " + id, intent = "intent_" + id) {
  return {
    id,
    text,
    intent,
    language: "en",
    region: null,
    recency: null,
    domains: [],
  };
}

function result({ id, url, score = 0.5, position = 1, title = id, highlights = [] }) {
  return createSearchResult({
    id,
    source: { provider: "test", url, title, domain: new URL(url).hostname },
    ranking: { score, position },
    evidence: { highlights, text: "Evidence for " + title },
  });
}

function response(results, { provider = "test", credits = 1, requests = 1, latencyMs = 10 } = {}) {
  return {
    query: { text: "provider query" },
    provider: { name: provider, latencyMs },
    results,
    usage: { quotaType: "credit", credits, requests },
    metadata: {},
  };
}

function plan(queries) {
  return { originalMessage: "original request", queries, metadata: { generatedBy: "llm" } };
}

test("normalizeResultUrl removes tracking parameters and fragments", () => {
  assert.equal(
    normalizeResultUrl("https://Example.com/path/?utm_source=mail&b=2&a=1#section"),
    "https://example.com/path?a=1&b=2",
  );
});

test("executes queries with bounded concurrency and aggregates usage", async () => {
  let active = 0;
  let maxActive = 0;
  const calls = [];
  const searchService = {
    async search(input) {
      calls.push(input);
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 5));
      active -= 1;
      return response([result({
        id: input.metadata.queryId,
        url: "https://example.com/" + input.metadata.queryId,
      })]);
    },
  };

  const resultSet = await executeSearchQueryPlan({
    plan: plan([query("q1"), query("q2"), query("q3")]),
    searchService,
    concurrency: 2,
  });

  assert.equal(maxActive, 2);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(call => call.metadata.queryId), ["q1", "q2", "q3"]);
  assert.equal(resultSet.results.length, 3);
  assert.equal(resultSet.provider.name, "test");
  assert.equal(resultSet.usage.credits, 3);
  assert.equal(resultSet.usage.requests, 3);
  assert.equal(resultSet.metadata.queryCount, 3);
  assert.equal(resultSet.metadata.successfulQueryCount, 3);
});

test("deduplicates normalized URLs and retains query provenance and stronger evidence", async () => {
  const searchService = {
    async search(input) {
      if (input.metadata.queryId === "q1") {
        return response([
          result({
            id: "first",
            url: "https://example.com/article?utm_source=one",
            score: 0.4,
            title: "First title",
            highlights: ["First highlight"],
          }),
        ]);
      }
      return response([
        result({
          id: "second",
          url: "https://example.com/article/#top",
          score: 0.9,
          title: "Better title",
          highlights: ["Second highlight"],
        }),
      ]);
    },
  };

  const resultSet = await executeSearchQueryPlan({
    plan: plan([query("q1", "first query", "first_intent"), query("q2", "second query", "second_intent")]),
    searchService,
  });

  assert.equal(resultSet.results.length, 1);
  assert.equal(resultSet.metadata.rawResultCount, 2);
  assert.equal(resultSet.metadata.uniqueResultCount, 1);
  assert.equal(resultSet.metadata.deduplicatedResultCount, 1);
  assert.equal(resultSet.results[0].id, "second");
  assert.deepEqual(resultSet.results[0].metadata.queryIds, ["q1", "q2"]);
  assert.deepEqual(resultSet.results[0].metadata.queryIntents, ["first_intent", "second_intent"]);
  assert.deepEqual(resultSet.results[0].evidence.highlights, ["Second highlight", "First highlight"]);
});

test("keeps successful results when one planned query fails", async () => {
  const searchService = {
    async search(input) {
      if (input.metadata.queryId === "q2") throw new Error("provider timeout");
      return response([result({
        id: "success",
        url: "https://example.com/success",
      })]);
    },
  };

  const resultSet = await executeSearchQueryPlan({
    plan: plan([query("q1"), query("q2")]),
    searchService,
  });

  assert.equal(resultSet.results.length, 1);
  assert.equal(resultSet.metadata.successfulQueryCount, 1);
  assert.equal(resultSet.metadata.failedQueryCount, 1);
  assert.equal(resultSet.metadata.failures[0].queryId, "q2");
  assert.equal(resultSet.metadata.failures[0].message, "provider timeout");
});

test("throws when every planned query fails", async () => {
  const searchService = {
    async search() {
      throw new Error("provider unavailable");
    },
  };

  await assert.rejects(
    () => executeSearchQueryPlan({
      plan: plan([query("q1"), query("q2")]),
      searchService,
    }),
    /provider unavailable/,
  );
});

test("caps the number of executed queries and total aggregated results", async () => {
  const calls = [];
  const searchService = {
    async search(input) {
      calls.push(input);
      return response([
        result({ id: input.metadata.queryId + "-1", url: "https://example.com/" + input.metadata.queryId + "-1" }),
        result({ id: input.metadata.queryId + "-2", url: "https://example.com/" + input.metadata.queryId + "-2" }),
      ]);
    },
  };

  const resultSet = await executeSearchQueryPlan({
    plan: plan([query("q1"), query("q2"), query("q3"), query("q4")]),
    searchService,
    maxTotalResults: 4,
  });

  assert.equal(calls.length, 3);
  assert.equal(resultSet.results.length, 4);
  assert.equal(resultSet.metadata.queryCount, 3);
  assert.equal(resultSet.metadata.droppedResultCount, 2);
});


test("generated query plans flow into independent SearchService requests", async () => {
  const originalMessage = "Research Bangkok khao man gai restaurants and recommended souvenirs.";
  const queryPlan = await buildSearchQueryPlan({
    originalMessage,
    decision: { shouldSearch: true, reason: "research_intent", query: originalMessage },
    generateQueryPlan: async () => ({
      queries: [
        { text: "Bangkok khao man gai restaurants", intent: "restaurants", language: "en", region: "TH" },
        { text: "Bangkok Thailand recommended souvenirs", intent: "souvenirs", language: "en", region: "TH" },
      ],
    }),
  });
  const receivedQueries = [];
  const searchService = {
    async search(input) {
      receivedQueries.push(input);
      return response([result({
        id: input.metadata.queryId,
        url: "https://example.com/" + input.metadata.queryId,
      })]);
    },
  };

  const resultSet = await executeSearchQueryPlan({ plan: queryPlan, searchService });

  assert.equal(receivedQueries.length, 2);
  assert.deepEqual(receivedQueries.map(input => input.text), [
    "Bangkok khao man gai restaurants",
    "Bangkok Thailand recommended souvenirs",
  ]);
  assert.deepEqual(receivedQueries.map(input => input.region), ["TH", "TH"]);
  assert.equal(resultSet.results.length, 2);
  assert.equal(resultSet.metadata.queryCount, 2);
});
