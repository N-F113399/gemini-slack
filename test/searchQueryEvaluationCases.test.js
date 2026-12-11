import test from "node:test";
import assert from "node:assert/strict";
import { SEARCH_QUERY_EVALUATION_CASES } from "./fixtures/searchQueryEvaluationCases.js";

const EXPECTED_CASE_IDS = [
  "ja-local-barber",
  "ja-bangkok-trip",
  "ja-postgresql-postgis",
  "ja-ai-coding-tool-comparison",
  "ja-gpu-comparison",
  "ja-ambiguous-restaurant",
  "ja-ambiguous-pc",
  "ja-ambiguous-event",
  "ja-ambiguous-learning",
  "ja-multi-condition-hotel",
  "ja-multi-condition-restaurant",
  "ja-multi-condition-gpu",
  "ja-multi-condition-job",
  "ja-current-software-release",
  "ja-current-travel-rules",
  "ja-current-product-price",
  "ja-technical-php-symfony",
  "ja-technical-postgres-upgrade",
  "ja-technical-map-format",
  "ja-noisy-postgresql-typo",
  "ja-noisy-product-alias",
  "ja-noisy-mixed-script",
  "ja-decision-gpu-value",
  "ja-decision-ai-coding-tools",
  "ja-decision-cloud-cost",
];

test("contains the original five cases and twenty planned additions", () => {
  assert.equal(SEARCH_QUERY_EVALUATION_CASES.length, 25);
  assert.deepEqual(
    SEARCH_QUERY_EVALUATION_CASES.slice(0, 5).map(testCase => testCase.id),
    EXPECTED_CASE_IDS.slice(0, 5),
  );
  assert.deepEqual(
    SEARCH_QUERY_EVALUATION_CASES.map(testCase => testCase.id),
    EXPECTED_CASE_IDS,
  );
});

test("uses unique stable case IDs", () => {
  const ids = SEARCH_QUERY_EVALUATION_CASES.map(testCase => testCase.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("all cases satisfy the evaluation fixture contract", () => {
  for (const testCase of SEARCH_QUERY_EVALUATION_CASES) {
    assert.equal(typeof testCase.id, "string", testCase.id);
    assert.ok(testCase.id.length > 0, testCase.id);
    assert.equal(typeof testCase.description, "string", testCase.id);
    assert.ok(testCase.description.length > 0, testCase.id);
    assert.equal(typeof testCase.message, "string", testCase.id);
    assert.ok(testCase.message.length > 0, testCase.id);
    assert.equal(testCase.language, "ja", testCase.id);
    assert.ok(Array.isArray(testCase.requiredQueryTerms), testCase.id);
    assert.ok(testCase.requiredQueryTerms.length > 0, testCase.id);
    assert.ok(Array.isArray(testCase.expectedQueryGroups), testCase.id);
    assert.ok(testCase.expectedQueryGroups.length > 0, testCase.id);
    assert.ok(Array.isArray(testCase.requiredResultTerms), testCase.id);
    assert.ok(testCase.requiredResultTerms.length > 0, testCase.id);
    assert.ok(Number.isInteger(testCase.maxQueries) && testCase.maxQueries > 0, testCase.id);

    for (const group of testCase.expectedQueryGroups) {
      assert.equal(typeof group.id, "string", testCase.id);
      assert.ok(group.id.length > 0, testCase.id);
      assert.ok(Array.isArray(group.requiredTerms) && group.requiredTerms.length > 0, testCase.id);
      assert.ok(group.requiredTerms.every(term => typeof term === "string" && term.length > 0), testCase.id);
    }

    if (testCase.expectedDomains !== undefined) {
      assert.ok(Array.isArray(testCase.expectedDomains), testCase.id);
      assert.ok(testCase.expectedDomains.every(domain => typeof domain === "string" && domain.length > 0), testCase.id);
    }
  }
});

test("covers all six planned benchmark categories through stable case IDs", () => {
  const ids = new Set(SEARCH_QUERY_EVALUATION_CASES.map(testCase => testCase.id));
  const categoryCases = {
    ambiguousIntent: [
      "ja-ambiguous-restaurant",
      "ja-ambiguous-pc",
      "ja-ambiguous-event",
      "ja-ambiguous-learning",
    ],
    multipleConstraints: [
      "ja-multi-condition-hotel",
      "ja-multi-condition-restaurant",
      "ja-multi-condition-gpu",
      "ja-multi-condition-job",
    ],
    freshnessSensitive: [
      "ja-current-software-release",
      "ja-current-travel-rules",
      "ja-current-product-price",
    ],
    technicalPrecision: [
      "ja-technical-php-symfony",
      "ja-technical-postgres-upgrade",
      "ja-technical-map-format",
    ],
    noisyInput: [
      "ja-noisy-postgresql-typo",
      "ja-noisy-product-alias",
      "ja-noisy-mixed-script",
    ],
    comparisonAndDecision: [
      "ja-decision-gpu-value",
      "ja-decision-ai-coding-tools",
      "ja-decision-cloud-cost",
    ],
  };

  for (const [category, caseIds] of Object.entries(categoryCases)) {
    assert.ok(caseIds.length > 0, category);
    for (const caseId of caseIds) {
      assert.ok(ids.has(caseId), `${category}: missing ${caseId}`);
    }
  }
});
