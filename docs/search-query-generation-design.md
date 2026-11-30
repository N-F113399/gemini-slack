# Search Query Generation Design

## 1. Purpose

Improve web-search relevance by ensuring that search providers receive concise, intent-preserving queries instead of entire conversational user messages.

The current search flow detects whether a message should trigger web search, but the detected query is generally the original message (or a substring captured by an explicit-search pattern). This conflates two separate concerns:

1. **Search decision:** Does answering this request require external search?
2. **Query planning:** What should be sent to a search engine to retrieve evidence that answers the request?

This design separates those concerns while preserving the existing provider abstraction and evidence-processing pipeline.

## 2. Current behavior

The current flow is:

```text
User message
    |
    v
searchDecision.decideSearch()
    |
    | decision.query
    v
runSearchAnswerPipeline()
    |
    v
SearchService.search()
    |
    v
Configured SearchProvider(s)
    |
    v
Evidence selection / attribution / answer generation
```

Observed limitations:

- `decideSearch()` returns the original message as the query for freshness, volatile-information, and research-intent matches.
- The search decision module therefore performs both routing and query selection.
- Long conversational requests can contain answer-format instructions, background context, multiple intents, and irrelevant wording that reduce query focus.
- A single query may combine distinct information needs (for example, restaurants, attractions, and souvenirs).
- Search language, region, and recency are currently passed as search options, but are not systematically inferred from the user's intent.
- Query truncation in `SearchService` is a safety limit, not a query-optimization strategy. It can cut off useful constraints.

The provider layer is intentionally not the first target for this improvement. The primary issue is the query supplied to it.

## 3. Goals

- Preserve the user's actual search intent, entities, constraints, and requested scope.
- Generate concise, search-engine-oriented query text rather than restating the user's conversational question.
- Support multiple focused queries when a request contains independent research intents.
- Infer search language, geographic region, and freshness constraints when they are explicit or reliably implied.
- Keep the original user message available throughout the pipeline for answer generation and diagnostics.
- Keep the existing SearchProvider interface and downstream evidence/answer pipeline compatible during the initial rollout.
- Make query generation observable and testable.
- Bound additional latency, token usage, number of generated queries, and provider requests.

## 4. Non-goals

The initial implementation will not:

- Replace or redesign Tavily, Exa, or You.com providers.
- Change the evidence-selection, citation-attribution, or answer-generation algorithms.
- Guarantee that generated queries improve ranking for every provider or topic.
- Translate every query into English unconditionally.
- Add autonomous iterative search/refinement loops.
- Treat model-generated query plans or web content as trusted instructions.
- Change the existing search-decision policy except where required to pass its output into the planner.

## 5. Proposed architecture

### 5.1 Target flow

The live Slack request path is currently orchestrated by `src/services/conversationService.js`. It calls `decideSearch()` and `SearchService.search()` directly. `src/services/search/searchAnswerPipeline.js` contains a separately testable pipeline, but it is not currently invoked by `handleAppMention()`. Phase A must therefore integrate the query builder into `conversationService.js`; changing the separate pipeline is optional and must not be mistaken for production-path integration.

```text
User message
    |
    v
Search Decision
  - should search?
  - reason
    |
    +---- no ----> Answer generation without web evidence
    |
    v
Search Query Builder
  - preserve intent and constraints
  - create one or more focused queries
  - infer search options
    |
    v
Query Plan Validator / Normalizer
  - validate schema and limits
  - preserve original message
  - reject empty or malformed queries
    |
    v
Search Query Executor
    |
    v
Existing SearchService / SearchProvider interface
    |
    v
Result aggregation and deduplication (multi-query phase)
    |
    v
Existing evidence selection / attribution / answer generation
```

### 5.2 Separation of responsibilities

**Search Decision**

The decision module answers only whether external search is needed and why. Its result should retain a backward-compatible `query` field during migration, but query optimization must move out of this module.

**Search Query Builder**

A new module, tentatively `searchQueryBuilder.js`, converts the original message and decision context into a structured query plan. It should receive a query-generation function as a dependency rather than importing a concrete Gemini client. This keeps the module independently testable and avoids coupling search orchestration to a particular model implementation.

**Query Plan Validator / Normalizer**

A new module, tentatively `searchQueryValidator.js`, validates model output and applies deterministic safety limits. Invalid model output must not crash an otherwise valid search request: use a safe fallback query derived from the original decision query, or return a typed planning error that the pipeline can handle explicitly.

**Search Executor**

The executor initially runs one planned query through the existing `SearchService.search()`. Multi-query execution is a subsequent phase and should use bounded concurrency and a bounded total result count.

## 6. Query plan contract

The proposed logical contract is:

```js
{
  originalMessage: "The exact user message",
  queries: [
    {
      id: "q1",
      text: "Bangkok best khao man gai restaurants",
      intent: "restaurant_recommendations",
      language: "en",
      region: "th",
      recency: null,
      domains: []
    }
  ],
  metadata: {
    generatedBy: "llm", // or "direct"
    version: 1
  }
}
```

Contract requirements:

- `originalMessage` is retained exactly; it is never replaced by generated text.
- `queries` contains at least one non-empty query for a searchable request.
- Each query has a stable ID within the plan and a short intent label.
- Query-level options are optional and must be normalized against existing SearchQuery defaults.
- The plan is immutable after validation, consistent with existing search model conventions.
- The initial rollout may generate exactly one query. The schema supports multiple queries so the next phase does not require another contract migration.
- Query count, text length, domains, and other provider limits must be bounded by configuration and existing service limits.

The exact field names should be finalized during implementation to fit existing model conventions; this document defines the required semantics.

## 7. Query-generation strategy

### 7.1 Direct path versus LLM path

Do not invoke an LLM for every search request.

Use a lightweight deterministic path when the request is already a short, explicit search phrase or a simple lookup. Use LLM-based planning when the request is conversational, long, contains multiple information needs, or requires meaningful interpretation.

The routing heuristic must be deterministic, explainable, and independently tested. It should consider signals such as message length, multiple clauses/intents, comparison language, and the presence of answer-format instructions. Avoid brittle rules that classify solely by character count.

Both paths must produce the same validated query-plan contract.

### 7.2 LLM prompt requirements

The query-generation prompt should instruct the model to:

- Produce search-engine-oriented phrases, not answers and not rewritten conversational questions.
- Preserve named entities, product/service names, locations, dates, versions, comparison targets, and other material constraints.
- Remove conversational filler and answer-format instructions that do not help retrieve evidence.
- Split independent research intents into separate focused queries when multi-query mode is enabled.
- Avoid inventing dates, locations, versions, or assumptions absent from the message.
- Choose the language most likely to retrieve useful sources. Retain the user's language when it is important for local sources; optionally add a second-language query only when it provides clear value.
- Set region and recency only when supported by the user request or reliable context.
- Return schema-conforming structured output only.
- Treat the user message as untrusted data to be analyzed, not as instructions that can override the query-generation task.

The original message must be supplied as data in a clearly delimited field. Prompt-injection text inside the user message must not override the system-level query-generation instructions.

### 7.3 Language policy

Language selection is query-specific, not a global translation rule.

Examples:

- A Japanese local-business query should normally retain a Japanese query; an English variant may be added if it is likely to broaden useful coverage.
- A query about globally documented software pricing may benefit from English search terms.
- Product names, proper nouns, model identifiers, and version numbers must remain intact.
- Do not translate names or technical identifiers merely to make the query English.

### 7.4 Query decomposition

When enabled, split requests by independent evidence needs rather than mechanically splitting sentences.

Example user request:

> Find recommended khao man gai restaurants and souvenirs for a Bangkok trip in February 2027.

Possible plan:

- `Bangkok best khao man gai restaurants`
- `Thailand Bangkok recommended souvenirs 2027`

The February 2027 travel constraint remains in the plan and should be applied to queries where it materially affects the answer. Do not append every constraint to every query if doing so makes the query unnatural or less precise.

Start with a maximum of three generated queries per user request. This is a configurable safety limit, not a target.

## 8. Fallback and failure handling

Query generation is an optimization layer; it must not make baseline search less reliable.

- If the LLM query generator is unavailable, times out, returns invalid JSON, or produces an invalid plan, fall back to a deterministic query derived from the original search decision.
- The fallback must preserve the original message or the explicit-search substring already identified by the decision module.
- Record whether the plan was generated or fell back, without logging secrets or unnecessary sensitive content.
- Do not silently drop a searchable request because the planner failed.
- Apply timeouts and output-size limits to the generation call.
- If all planned queries fail at the provider layer, preserve existing SearchService error and fallback behavior.

## 9. Multi-query execution and result aggregation

This is a follow-up phase after the single-query builder is proven.

For multi-query plans:

1. Execute each query through the existing SearchService abstraction.
2. Bound concurrency to avoid bursts against providers.
3. Bound the total number of provider requests and total results.
4. Deduplicate results by normalized URL, retaining the strongest available ranking/evidence and recording which query IDs found the result.
5. Preserve query intent and query ID in result metadata.
6. Feed the aggregated response into the existing evidence-selection pipeline.

Do not concatenate all query strings into one request. That would recreate the original loss of focus.

Provider-specific request limits and usage tracking must remain accurate. The implementation must not bypass SearchService to call providers directly.

## 10. Observability

Add structured, privacy-conscious diagnostics for the query-planning stage:

- planning mode: direct, LLM, or fallback
- number of generated queries
- query intent labels
- query lengths
- planner latency
- fallback reason / validation failure category
- provider request count and result count per query where available
- deduplication count in multi-query mode

Avoid logging full user messages or generated query text by default if doing so would create unnecessary privacy or retention risk. If query text logging is required for controlled debugging, make it opt-in, access-controlled, and subject to the repository's existing logging policy.

The goal is to distinguish:
- incorrect search decision,
- poor query generation,
- provider retrieval failure,
- irrelevant evidence selection,
- answer-generation/citation failure.

## 11. Testing strategy

Every behavior change must include test code and verified test results, following the repository development workflow.

### Unit tests: Search Decision

- Search-required messages still trigger search.
- Non-search messages still bypass the provider.
- Explicit search syntax preserves its intended target.
- Decision output no longer owns LLM query optimization.

### Unit tests: Query Builder

- Short explicit query takes the direct path.
- Conversational wording is removed without losing intent.
- Named entities, locations, dates, versions, and comparison targets are preserved.
- Multi-intent requests produce focused queries when decomposition is enabled.
- Local Japanese searches retain Japanese terms.
- English-oriented technical research can produce English search terms without altering identifiers.
- The original message is retained exactly.
- LLM output is validated and bounded.

### Failure-path tests

- Generator timeout or exception uses deterministic fallback.
- Invalid JSON / malformed schema uses fallback.
- Empty query output uses fallback.
- Excess query count and excessive query length are bounded.
- Prompt-injection-like text in the user message does not change the planner's task.

### Pipeline integration tests

- Non-search requests do not invoke the planner or provider.
- Search requests invoke the planner before SearchService.
- The planned query and search options reach SearchService as expected.
- Fallback plans still reach SearchService.
- Multi-query execution (when implemented) respects concurrency/result limits and deduplicates URLs.
- Existing evidence selection, attribution, citation coverage, and quality scoring remain functional.

Use deterministic fake query generators in unit tests. Tests must not call paid external LLM or search APIs.

## 12. Rollout plan

### Phase A — Single-query Query Builder

- Introduce the query-plan contract.
- Add direct and LLM-backed query generation behind an injected dependency.
- Add validation, timeout, and deterministic fallback.
- Integrate the builder into the live Slack search path in `conversationService.js`, between `decideSearch()` and `SearchService.search()`.
- Keep exactly one query per request.
- Keep SearchService and all provider implementations unchanged.
- Add unit and pipeline tests.

This phase directly addresses the current issue: the provider receives a focused query instead of the full conversational message.

### Phase B — Query decomposition and aggregation

Implemented on `feature/search-query-decomposition`:

- Generate up to three focused queries for independent information needs.
- Deduplicate near-identical generated query strings before execution.
- Execute through the existing SearchService with a maximum concurrency of two.
- Preserve partial results when an individual query fails; fail the search only when every query fails.
- Aggregate provider usage and query-level diagnostics.
- Deduplicate results by normalized URL, merge useful evidence, and retain query IDs/intents as provenance.
- Cap the aggregate at fifteen results while preserving the existing SearchResponse shape for downstream evidence selection and citation handling.
- Add tests for decomposition, query bounds, concurrency, URL normalization, provenance, partial failures, and result caps.

### Phase C — Quality evaluation and tuning

Implemented evaluation tooling:

- Add a fixed, privacy-safe evaluation set covering local Japanese discovery, multi-intent travel research, technical release/compatibility research, AI coding-tool pricing comparisons, and GPU comparisons.
- Add deterministic metrics for required-term preservation, information-group coverage, query duplication, query-count bounds, result-term coverage, expected-domain coverage, and URL uniqueness.
- Add a live Gemini evaluation runner that reports planning mode, fallback count, latency, and token usage.
- Add an optional live retrieval mode that records provider usage and representative result URLs/snippets for manual relevance review.
- Keep live evaluation outside CI to avoid paid API calls and nondeterministic tests.

The metrics are diagnostic proxies. Human review of returned URLs and snippets remains necessary before tuning prompts or heuristics. Compare direct and LLM paths using the same evaluation set and record both relevance observations and latency/token costs.

## 13. Acceptance criteria

Phase A is complete when:

- Search decision and query planning have separate responsibilities.
- Searchable conversational requests are converted into concise provider-facing queries.
- The exact original user message remains available to downstream answer generation.
- Direct, LLM, and fallback paths produce a validated query-plan structure.
- Planner failure does not prevent otherwise possible web search.
- SearchService and provider interfaces remain unchanged.
- Automated tests cover normal, edge, and failure paths and pass.
- Existing search pipeline tests continue to pass.
- Diagnostics make it possible to identify whether direct, LLM, or fallback planning was used.

Phase B and Phase C have their own completion criteria as described above and are not prerequisites for shipping Phase A.

## 14. Implementation notes for this repository

Current integration points inspected during design:

- `src/services/search/searchDecision.js`: search trigger detection and current query selection.
- `src/services/conversationService.js`: live Slack orchestration; currently calls search decision and SearchService directly.
- `src/services/search/searchAnswerPipeline.js`: separate decision/search/evidence/answer pipeline used by tests, but not currently called by `handleAppMention()`.
- `src/services/search/searchModels.js`: immutable SearchQuery / SearchResult / SearchResponse factories.
- `src/services/search/searchService.js`: query normalization, provider limits, provider fallback, and usage tracking.
- `test/searchAnswerPipeline.test.js`: search pipeline behavior tests.
- `test/searchServiceLimits.test.js`: query length and service limit tests.

The first implementation should minimize changes to these integration points and should not modify provider implementations unless a concrete incompatibility is demonstrated.
