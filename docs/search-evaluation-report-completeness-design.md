# Search Evaluation Report Completeness Design

## 1. Summary

The live search-quality evaluation currently executes every planned query and aggregates the returned results, but the JSON report only serializes the first five aggregated results. This hides valid results from later queries and makes query-level retrieval analysis incomplete.

This proposal changes the evaluation report serialization so that it includes every result retained by the existing aggregation pipeline, together with the query attribution already attached to each result.

This is a reporting-only change. It does not change query planning, provider requests, result aggregation, ranking, evaluation metrics, or the protected Render endpoint.

## 2. Background and Observed Behavior

The PostgreSQL 18 / PostGIS benchmark exposed the issue:

- The generated plan contains two queries: `q1` for PostgreSQL 18 features and `q2` for PostGIS compatibility.
- Tavily successfully returns five results for each query.
- The query executor aggregates ten results with ten unique URLs.
- The report metadata records both queries and their result counts.
- The report's `search.results` array contains only five entries, all attributed to `q1`.

The current report construction in `scripts/evaluateSearchQueryQuality.js` applies:

```js
results: searchResponse.results.slice(0, 5).map(result => ({
  title: result.source.title,
  url: result.source.url,
  highlights: result.evidence.highlights.slice(0, 2),
  snippet: result.evidence.snippet,
  queryIds: result.metadata.queryIds || [],
}))
```

The truncation occurs during report serialization, after search execution and evaluation metrics have already been calculated. The search executor itself supports up to 15 aggregated results by default, while the benchmark currently requests at most three queries with five results each.

## 3. Goals

- Preserve all results retained in `searchResponse.results` in the evaluation JSON report.
- Preserve query attribution for each result so consumers can identify which planned query returned it.
- Include both query IDs and query intents when available.
- Keep the report deterministic and bounded by the existing search executor result limit.
- Make the serialization behavior independently testable.
- Keep existing evaluation scores and benchmark semantics unchanged.

## 4. Non-Goals

- Changing the number of results requested from a search provider.
- Increasing `maxTotalResults` or changing the executor's result limit.
- Changing deduplication, result ordering, ranking, or concurrency.
- Changing the query planner prompt, generated queries, or domain handling.
- Changing retrieval scoring or benchmark fixtures.
- Fetching full page contents, adding new provider metadata, or storing credentials.
- Changing the Render endpoint, authentication, timeout, or deployment configuration.

## 5. Proposed Design

### 5.1 Serialize all aggregated results

Replace the hard-coded `slice(0, 5)` report limit with serialization of the complete `searchResponse.results` array.

The resulting report will contain all unique results retained by `executeSearchQueryPlan`. With the current evaluation configuration, the maximum is 15 results (three planned queries multiplied by five provider results per query), subject to URL deduplication and the executor's `maxTotalResults` cap.

This keeps output size bounded without silently discarding results at the reporting layer.

### 5.2 Preserve query attribution

Each serialized result should include:

- `queryIds`: the query IDs attached by the executor (for example, `["q1"]` or `["q1", "q2"]` when a URL is shared).
- `queryIntents`: the corresponding query intents attached by the executor.

Use empty arrays when attribution metadata is absent, matching the existing defensive behavior for `queryIds`.

The report should continue to include the existing fields:

- `title`
- `url`
- `highlights` (limited to the first two highlights)
- `snippet`

Do not serialize full extracted page text or other potentially large evidence fields.

### 5.3 Keep query execution metadata

Retain the existing `search.metadata.queryResults` entries. They provide per-query execution counts and success information, while each result's `queryIds` and `queryIntents` provide result-level attribution.

Together, these fields allow a report consumer to compare planned queries, per-query provider counts, and the results that survived aggregation and deduplication.

### 5.4 Keep evaluation metrics independent

The report's `metrics` and `baselineDirect` values must remain calculated exactly as they are today.

The metrics are computed from the full `searchResponse` before the report's `search.results` projection is constructed. The change must not alter this ordering or pass the serialized report projection into the evaluator.

This is important: the purpose is to make the existing retrieval evidence inspectable, not to change the benchmark score.

## 6. Report Shape

The change is additive for each result: `queryIntents` is added, and the number of serialized result entries increases from at most five to all retained results.

Example:

```json
{
  "search": {
    "metadata": {
      "queryResults": [
        {
          "queryId": "q1",
          "intent": "postgresql_18_features",
          "resultCount": 5
        },
        {
          "queryId": "q2",
          "intent": "postgis_postgresql_18_compatibility",
          "resultCount": 5
        }
      ]
    },
    "results": [
      {
        "title": "PostgreSQL 18 feature overview",
        "url": "https://example.com/postgresql-18",
        "highlights": [],
        "snippet": null,
        "queryIds": ["q1"],
        "queryIntents": ["postgresql_18_features"]
      },
      {
        "title": "PostGIS compatibility notes",
        "url": "https://example.com/postgis-compatibility",
        "highlights": [],
        "snippet": null,
        "queryIds": ["q2"],
        "queryIntents": ["postgis_postgresql_18_compatibility"]
      }
    ]
  }
}
```

The example is illustrative; actual titles, URLs, and result counts come from the provider response.

## 7. Implementation Plan

1. Extract the report-result projection into a small pure helper (or an equivalently isolated function) so its behavior can be unit tested without making live API calls.
2. Serialize every supplied aggregated result instead of applying a fixed five-result slice.
3. Add `queryIntents` from `result.metadata.queryIntents`, defaulting to an empty array.
4. Preserve the existing output fields and highlight limit.
5. Keep the evaluator invocation and metric calculation unchanged.
6. Add focused unit tests for the projection.
7. Run the relevant test file, `npm run check`, and `npm test`.

## 8. Test Plan

The focused tests should verify:

- All supplied results are included, including results beyond index four.
- Results attributed only to a later query (such as `q2`) remain present.
- `queryIds` and `queryIntents` are preserved for each result.
- A result attributed to multiple queries retains all attribution values.
- Missing attribution metadata defaults to empty arrays.
- Only the first two highlights are serialized.
- Existing title, URL, and snippet values are preserved.
- Empty input produces an empty result array.
- The helper does not mutate the input results.

Regression validation should also confirm that evaluation metrics and baseline metrics are unchanged for the same search response.

No live API evaluation is required in CI. After implementation is deployed, one per-case live evaluation can be used to confirm that the report includes results from all planned queries.

## 9. Compatibility and Operational Considerations

- The JSON report remains backward-compatible for consumers that read the existing fields; it adds `queryIntents` and may contain more result entries.
- Consumers that assume `search.results` always contains no more than five entries must be updated or confirmed to tolerate the executor's bounded maximum.
- The report remains bounded by the existing `maxTotalResults` setting. Do not remove that executor-level cap as part of this change.
- The additional JSON size is expected to be modest because only titles, URLs, snippets, and up to two highlights are serialized.
- No environment variables, secrets, database migrations, or Render configuration changes are required.

## 10. Acceptance Criteria

- [ ] The report serializes every result retained in `searchResponse.results`; it no longer truncates the array to five entries.
- [ ] Each serialized result includes `queryIds` and `queryIntents` arrays.
- [ ] Results returned only by later planned queries are visible in the JSON report.
- [ ] Existing result fields and the two-highlight limit are preserved.
- [ ] Evaluation and baseline metric calculations are unchanged.
- [ ] Focused unit tests cover complete serialization and attribution behavior.
- [ ] `npm run check` and `npm test` pass.
- [ ] Documentation and PR accurately state which checks were run.

## 11. Scope and Review Boundary

This branch is documentation-only. It records the proposed implementation and acceptance criteria; it does not modify application code or tests. Implementation should be handled in a separate follow-up branch after this design is reviewed.
