import test from "node:test";
import assert from "node:assert/strict";
import { evaluateSearchQualityCase } from "../src/services/search/searchQueryEvaluation.js";

test("evaluates preservation of query terms and independent information needs", () => {
  const metrics = evaluateSearchQualityCase({
    testCase: {
      id: "travel",
      requiredQueryTerms: ["バンコク", "カオマンガイ", "お土産"],
      expectedQueryGroups: [
        { id: "food", requiredTerms: ["バンコク", "カオマンガイ"] },
        { id: "souvenirs", requiredTerms: ["バンコク", "お土産"] },
      ],
      maxQueries: 3,
    },
    plan: {
      queries: [
        { text: "バンコク カオマンガイ おすすめ店" },
        { text: "バンコク お土産 おすすめ" },
      ],
    },
  });

  assert.equal(metrics.queryCount, 2);
  assert.equal(metrics.queryCountWithinLimit, true);
  assert.equal(metrics.queryTermCoverage, 1);
  assert.equal(metrics.queryGroupCoverage, 1);
  assert.equal(metrics.planScore, 1);
  assert.deepEqual(metrics.missingQueryTerms, []);
  assert.deepEqual(metrics.missingQueryGroups, []);
});

test("reports missing required terms and uncovered query groups", () => {
  const metrics = evaluateSearchQualityCase({
    testCase: {
      id: "comparison",
      requiredQueryTerms: ["Codex", "Claude Code", "pricing"],
      expectedQueryGroups: [
        { id: "codex", requiredTerms: ["Codex"] },
        { id: "claude", requiredTerms: ["Claude Code"] },
        { id: "pricing", requiredTerms: ["pricing"] },
      ],
    },
    plan: {
      queries: [{ text: "Codex pricing" }],
    },
  });

  assert.deepEqual(metrics.missingQueryTerms, ["Claude Code"]);
  assert.deepEqual(metrics.missingQueryGroups, ["claude"]);
  assert.equal(metrics.queryTermCoverage, 0.667);
  assert.equal(metrics.queryGroupCoverage, 0.667);
});

test("penalizes duplicate queries and query-count limit violations", () => {
  const metrics = evaluateSearchQualityCase({
    testCase: {
      id: "duplicate",
      requiredQueryTerms: ["PostgreSQL"],
      maxQueries: 2,
    },
    plan: {
      queries: [
        { text: "PostgreSQL 18" },
        { text: " postgresql   18 " },
        { text: "PostgreSQL release notes" },
      ],
    },
  });

  assert.equal(metrics.duplicateQueryCount, 1);
  assert.equal(metrics.queryCountWithinLimit, false);
  assert.equal(metrics.planScore, 0.65);
});

test("evaluates retrieval terms, expected domains, and URL uniqueness", () => {
  const metrics = evaluateSearchQualityCase({
    testCase: {
      id: "docs",
      requiredQueryTerms: ["PostgreSQL"],
      requiredResultTerms: ["PostgreSQL 18", "PostGIS"],
      expectedDomains: ["postgresql.org", "postgis.net"],
    },
    plan: { queries: [{ text: "PostgreSQL 18 PostGIS" }] },
    searchResponse: {
      results: [
        {
          source: { url: "https://www.postgresql.org/docs/18/", domain: "www.postgresql.org", title: "PostgreSQL 18" },
          evidence: { highlights: ["PostgreSQL 18 release notes"] },
        },
        {
          source: { url: "https://postgis.net/documentation/", domain: "postgis.net", title: "PostGIS documentation" },
          evidence: { snippet: "PostGIS compatibility" },
        },
        {
          source: { url: "https://www.postgresql.org/docs/18/", domain: "www.postgresql.org", title: "Duplicate" },
          evidence: {},
        },
      ],
    },
  });

  assert.equal(metrics.retrieval.resultCount, 3);
  assert.equal(metrics.retrieval.uniqueUrlCount, 2);
  assert.equal(metrics.retrieval.duplicateUrlCount, 1);
  assert.equal(metrics.retrieval.resultTermCoverage, 1);
  assert.equal(metrics.retrieval.domainCoverage, 1);
  assert.equal(metrics.retrieval.urlUniqueness, 0.667);
  assert.equal(metrics.retrieval.retrievalScore, 0.889);
});

test("supports query-plan-only evaluation when no retrieval results are supplied", () => {
  const metrics = evaluateSearchQualityCase({
    testCase: { id: "simple", requiredQueryTerms: ["Rust"] },
    plan: { queries: [{ text: "Rust language release notes" }] },
  });

  assert.equal(metrics.queryTermCoverage, 1);
  assert.equal(metrics.retrieval, null);
});
