import test from "node:test";
import assert from "node:assert/strict";
import { buildSearchQueryPlan } from "../src/services/search/searchQueryBuilder.js";

test("explicit search syntax uses the supplied query without an LLM call", async () => {
  let generatorCalled = false;
  const plan = await buildSearchQueryPlan({
    originalMessage: "search: PostgreSQL 18 latest features",
    decision: {
      shouldSearch: true,
      reason: "explicit",
      query: "PostgreSQL 18 latest features",
    },
    generateQueryPlan: async () => {
      generatorCalled = true;
      return null;
    },
  });

  assert.equal(generatorCalled, false);
  assert.equal(plan.queries[0].text, "PostgreSQL 18 latest features");
  assert.equal(plan.queries[0].language, "en");
  assert.equal(plan.metadata.generatedBy, "direct");
});

test("short keyword-style Japanese queries use the direct path", async () => {
  const originalMessage = "大阪 床屋 評判 安い";
  const plan = await buildSearchQueryPlan({
    originalMessage,
    decision: { shouldSearch: true, reason: "freshness", query: originalMessage },
  });

  assert.equal(plan.queries[0].text, originalMessage);
  assert.equal(plan.queries[0].language, "ja");
  assert.equal(plan.metadata.generatedBy, "direct");
});

test("conversational requests are converted into a structured search query", async () => {
  const originalMessage = "大阪で評判のいい、なるべく安い床屋を探して。駅から近いところがいい";
  let received;
  const plan = await buildSearchQueryPlan({
    originalMessage,
    decision: { shouldSearch: true, reason: "research_intent", query: originalMessage },
    generateQueryPlan: async input => {
      received = input;
      return {
        queries: [{
          text: "大阪駅 近く 安い 評判の良い 理容室",
          intent: "local_barber_recommendations",
          language: "ja",
          region: "jp",
          recency: null,
          domains: [],
        }],
      };
    },
  });

  assert.equal(received.originalMessage, originalMessage);
  assert.equal(plan.originalMessage, originalMessage);
  assert.equal(plan.queries.length, 1);
  assert.equal(plan.queries[0].text, "大阪駅 近く 安い 評判の良い 理容室");
  assert.equal(plan.queries[0].intent, "local_barber_recommendations");
  assert.equal(plan.queries[0].language, "ja");
  assert.equal(plan.queries[0].region, "JP");
  assert.equal(plan.metadata.generatedBy, "llm");
});

test("LLM JSON in a markdown fence is parsed", async () => {
  const fence = String.fromCharCode(96).repeat(3);
  const plan = await buildSearchQueryPlan({
    originalMessage: "Compare the latest pricing of Claude Code and Codex.",
    decision: { shouldSearch: true, reason: "research_intent", query: "Compare the latest pricing of Claude Code and Codex." },
    generateQueryPlan: async () => [
      fence + "json",
      '{"queries":[{"text":"Claude Code pricing 2026","intent":"pricing_comparison","language":"en","region":null,"recency":"month","domains":[]}]}',
      fence,
    ].join("\n"),
  });

  assert.equal(plan.queries[0].text, "Claude Code pricing 2026");
  assert.equal(plan.queries[0].recency, "month");
  assert.equal(plan.metadata.generatedBy, "llm");
});

test("planner failure falls back to the original search target", async () => {
  const originalMessage = "最新のOpenAI API料金を調べて";
  const plan = await buildSearchQueryPlan({
    originalMessage,
    decision: { shouldSearch: true, reason: "research_intent", query: originalMessage },
    generateQueryPlan: async () => {
      throw new Error("Gemini unavailable");
    },
  });

  assert.equal(plan.originalMessage, originalMessage);
  assert.equal(plan.queries[0].text, "最新のOpenAI API料金");
  assert.equal(plan.queries[0].language, "ja");
  assert.equal(plan.metadata.generatedBy, "fallback");
  assert.equal(plan.metadata.fallbackReason, "planner_failed");
});

test("missing planner uses deterministic fallback", async () => {
  const plan = await buildSearchQueryPlan({
    originalMessage: "Please research the latest PostgreSQL release notes",
    decision: {
      shouldSearch: true,
      reason: "research_intent",
      query: "Please research the latest PostgreSQL release notes",
    },
  });

  assert.equal(plan.queries[0].text, "Please research the latest PostgreSQL release notes");
  assert.equal(plan.metadata.generatedBy, "fallback");
  assert.equal(plan.metadata.fallbackReason, "planner_unavailable");
});

test("invalid JSON and invalid query plans fall back safely", async t => {
  await t.test("invalid JSON", async () => {
    const plan = await buildSearchQueryPlan({
      originalMessage: "最新のPostgreSQL情報を調べて",
      decision: { shouldSearch: true, reason: "research_intent", query: "最新のPostgreSQL情報を調べて" },
      generateQueryPlan: async () => "not json",
    });
    assert.equal(plan.metadata.fallbackReason, "invalid_json");
    assert.equal(plan.queries[0].text, "最新のPostgreSQL情報");
  });

  await t.test("empty query", async () => {
    const plan = await buildSearchQueryPlan({
      originalMessage: "Compare two products",
      decision: { shouldSearch: true, reason: "research_intent", query: "Compare two products" },
      generateQueryPlan: async () => ({ queries: [{ text: " " }] }),
    });
    assert.equal(plan.metadata.fallbackReason, "planner_failed");
    assert.equal(plan.queries[0].text, "Compare two products");
  });
});

test("generated query fields are normalized and bounded", async () => {
  const longText = "x".repeat(400);
  const plan = await buildSearchQueryPlan({
    originalMessage: "Find the latest information about this long topic, please.",
    decision: {
      shouldSearch: true,
      reason: "research_intent",
      query: "Find the latest information about this long topic, please.",
    },
    generateQueryPlan: async () => ({
      queries: [
        {
          text: longText,
          intent: "x".repeat(100),
          language: "EN",
          region: "us",
          recency: "decade",
          domains: ["a.example", "", 1, "b.example", "c.example", "d.example", "e.example", "f.example"],
        },
        { text: "This second query must not be executed" },
      ],
    }),
  });

  assert.equal(plan.queries.length, 1);
  assert.equal(plan.queries[0].text.length, 300);
  assert.equal(plan.queries[0].intent.length, 80);
  assert.equal(plan.queries[0].language, "en");
  assert.equal(plan.queries[0].region, "US");
  assert.equal(plan.queries[0].recency, null);
  assert.deepEqual(plan.queries[0].domains, ["a.example", "b.example", "c.example", "d.example", "e.example"]);
});

test("non-search decisions are rejected", async () => {
  await assert.rejects(
    () => buildSearchQueryPlan({
      originalMessage: "Explain this code",
      decision: { shouldSearch: false, reason: "none", query: null },
    }),
    /searchable decision/,
  );
});


test("independent information needs are decomposed into focused queries", async () => {
  const originalMessage = "バンコク旅行でおすすめのカオマンガイ店と、お土産を教えて。2月に行く予定";
  const plan = await buildSearchQueryPlan({
    originalMessage,
    decision: { shouldSearch: true, reason: "research_intent", query: originalMessage },
    generateQueryPlan: async () => ({
      queries: [
        {
          text: "バンコク おすすめ カオマンガイ 有名店",
          intent: "restaurant_recommendations",
          language: "ja",
          region: "jp",
        },
        {
          text: "タイ バンコク おすすめ お土産 2026",
          intent: "souvenir_recommendations",
          language: "ja",
          region: "jp",
        },
      ],
    }),
  });

  assert.equal(plan.originalMessage, originalMessage);
  assert.equal(plan.queries.length, 2);
  assert.deepEqual(plan.queries.map(query => query.id), ["q1", "q2"]);
  assert.deepEqual(plan.queries.map(query => query.intent), [
    "restaurant_recommendations",
    "souvenir_recommendations",
  ]);
  assert.match(plan.queries[0].text, /カオマンガイ/);
  assert.match(plan.queries[1].text, /お土産/);
});

test("query plans remove duplicates and enforce the three-query limit", async () => {
  const plan = await buildSearchQueryPlan({
    originalMessage: "Research several aspects of a Bangkok trip and compare the options.",
    decision: {
      shouldSearch: true,
      reason: "research_intent",
      query: "Research several aspects of a Bangkok trip and compare the options.",
    },
    generateQueryPlan: async () => ({
      queries: [
        { text: "Bangkok food markets", intent: "food" },
        { text: " bangkok   food markets ", intent: "food_duplicate" },
        { text: "Bangkok temples", intent: "attractions" },
        { text: "Bangkok hotels", intent: "hotels" },
        { text: "Bangkok transport", intent: "transport" },
      ],
    }),
  });

  assert.equal(plan.queries.length, 3);
  assert.deepEqual(plan.queries.map(query => query.id), ["q1", "q2", "q3"]);
  assert.deepEqual(plan.queries.map(query => query.text), [
    "Bangkok food markets",
    "Bangkok temples",
    "Bangkok hotels",
  ]);
});
