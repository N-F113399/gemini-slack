# Search Evaluation Case Expansion Design

## Status

- Status: Proposed
- Target branch: `develop`
- Scope: benchmark fixture expansion only
- Existing benchmark size: 5 cases
- Proposed benchmark size: 25 cases (5 existing + 20 new)

## 1. Context

The current benchmark contains five Japanese-language cases covering local services, travel, technical research, and product comparisons. The latest live run completed all five cases without retrieval failures and reported perfect aggregate planning and retrieval scores.

Those results demonstrate that the current cases pass, but they do not establish that the planner improves retrieval over the direct-query baseline. Both generated and baseline retrieval scores were 1.0, producing a score delta of 0. The current fixture set is also small and mostly contains explicit entities and keywords.

The benchmark should be expanded to cover harder input patterns while preserving the existing cases and runner behavior.

## 2. Goals

1. Increase coverage from 5 to 25 curated cases.
2. Cover ambiguity, multiple constraints, freshness, technical precision, noisy input, and decision-oriented comparisons.
3. Preserve the existing fixture schema and evaluation runner wherever possible.
4. Keep cases deterministic at the input and rubric level while allowing live search results to change.
5. Make benchmark failures diagnosable by assigning each case a clear intent and explicit expected query coverage.

## 3. Non-goals

This change does not:

- Change query-planning prompts, decomposition logic, or execution behavior.
- Introduce new evaluation metrics such as Precision@K, Recall@K, MRR, or nDCG.
- Guarantee that generated retrieval scores exceed the direct-query baseline.
- Pin volatile search results to exact URLs.
- Add new API providers or alter GitHub Actions / Render evaluation workflows.
- Treat lexical term coverage as a substitute for human relevance assessment.

Metric redesign should be a separate follow-up so that fixture expansion and evaluator changes can be reviewed independently.

## 4. Proposed case inventory

Keep the five existing cases unchanged and add the following twenty cases.

| Category | Count | Case IDs | Capability under test |
|---|---:|---|---|
| Ambiguous intent | 4 | `ja-ambiguous-restaurant`, `ja-ambiguous-pc`, `ja-ambiguous-event`, `ja-ambiguous-learning` | Infer plausible intent without overcommitting to unsupported assumptions |
| Multiple constraints | 4 | `ja-multi-condition-hotel`, `ja-multi-condition-restaurant`, `ja-multi-condition-gpu`, `ja-multi-condition-job` | Preserve location, price, distance, platform, or other independent constraints |
| Freshness-sensitive | 3 | `ja-current-software-release`, `ja-current-travel-rules`, `ja-current-product-price` | Preserve latest/current/date requirements and avoid silently broadening the time scope |
| Technical precision | 3 | `ja-technical-php-symfony`, `ja-technical-postgres-upgrade`, `ja-technical-map-format` | Preserve exact versions, product names, and compatibility relationships |
| Noisy input | 3 | `ja-noisy-postgresql-typo`, `ja-noisy-product-alias`, `ja-noisy-mixed-script` | Interpret common typos, aliases, abbreviations, and mixed-script terms |
| Comparison and decision | 3 | `ja-decision-gpu-value`, `ja-decision-ai-coding-tools`, `ja-decision-cloud-cost` | Decompose named alternatives by explicit decision criteria |

### 4.1 Ambiguous intent

| ID | Example user message | Evaluation focus |
|---|---|---|
| `ja-ambiguous-restaurant` | 梅田で夜にゆっくりできるところを探して | Retain area, evening, and relaxed-atmosphere intent; avoid assuming a specific venue type unless supported |
| `ja-ambiguous-pc` | 仕事にもゲームにも使えるパソコンを探して | Recognize mixed productivity and gaming use; do not invent a budget |
| `ja-ambiguous-event` | 今週末に大阪で何か面白いイベントある？ | Preserve location and relative date; recognize event discovery intent |
| `ja-ambiguous-learning` | Pythonを効率よく勉強する方法を知りたい | Cover learning resources and study approaches without assuming skill level |

Ambiguous cases must reward preservation of known constraints, not guessing missing preferences. Their expected groups should represent only clearly justified sub-intents.

### 4.2 Multiple constraints

| ID | Example user message | Evaluation focus |
|---|---|---|
| `ja-multi-condition-hotel` | 京都駅周辺で、1泊1万円以下、駅から徒歩10分以内のホテルを探して | Preserve area, nightly budget, and walking distance |
| `ja-multi-condition-restaurant` | 難波で、予算3000円以内、日曜日の夜に営業している焼肉店を探して | Preserve area, budget, day/time, and cuisine |
| `ja-multi-condition-gpu` | 予算8万円以内で、消費電力が低く、WQHDゲームに向くGPUを探して | Preserve budget, power, and target resolution/use |
| `ja-multi-condition-job` | 大阪で、リモート勤務可、PHP経験を活かせる求人を探して | Preserve location, work style, and skill |

Each case should define query groups around independently searchable constraints or sub-intents. Do not require every generated query to repeat every constraint if decomposition is the intended behavior.

### 4.3 Freshness-sensitive

| ID | Example user message | Evaluation focus |
|---|---|---|
| `ja-current-software-release` | Laravelの最新バージョンとPHP 8.4の対応状況を調べて | Preserve latest-version intent and compatibility relationship |
| `ja-current-travel-rules` | 日本からタイへ渡航するときの最新の入国条件を調べて | Preserve origin, destination, and current-rule requirement |
| `ja-current-product-price` | RTX 5070の現在の国内販売価格と在庫状況を調べて | Preserve exact model, Japan market, and current price/availability |

Freshness cases should not hard-code a specific answer or current version into the fixture. They should test whether the planner retains freshness intent and exact entities. Actual factual freshness requires a separate result-validation strategy.

### 4.4 Technical precision

| ID | Example user message | Evaluation focus |
|---|---|---|
| `ja-technical-php-symfony` | PHP 8.4でSymfony 7.4へ移行するときの互換性と注意点を調べて | Preserve both versions and migration/compatibility intent |
| `ja-technical-postgres-upgrade` | PostgreSQL 17から18へアップグレードするときの非互換変更を調べて | Preserve source/target versions and breaking-change intent |
| `ja-technical-map-format` | PMTilesとFlatGeobufの違いを、MapLibreでの利用を前提に比較して | Preserve both formats and MapLibre context |

Technical cases should use exact product names and version strings as required terms. Avoid broad synonyms that could allow an incorrect version to pass.

### 4.5 Noisy input

| ID | Example user message | Evaluation focus |
|---|---|---|
| `ja-noisy-postgresql-typo` | ポストグレSQLのパーティションテーブルの使い方を調べて | Interpret the common misspelling as PostgreSQL while retaining partition-table intent |
| `ja-noisy-product-alias` | 9070XTと5070のグラボ性能を比較して | Resolve shorthand model references conservatively and preserve both alternatives |
| `ja-noisy-mixed-script` | postgreSQLのPostGIS対応バージョンを調べて | Normalize casing and mixed-script product spelling without losing the compatibility question |

Noisy-input cases must document the intended canonical entity explicitly. The planner should not silently reinterpret an ambiguous alias when multiple products are plausible.

### 4.6 Comparison and decision

| ID | Example user message | Evaluation focus |
|---|---|---|
| `ja-decision-gpu-value` | RTX 5070とRX 9070 XTを、ゲーム性能・消費電力・価格で比較してコスパの良い方を選びたい | Preserve alternatives and all three decision dimensions |
| `ja-decision-ai-coding-tools` | CodexとClaude Codeを、料金・対応モデル・開発体験で比較して選びたい | Decompose comparison criteria while retaining both products |
| `ja-decision-cloud-cost` | AWSとGoogle Cloudを、小規模Webアプリの月額費用と運用負荷で比較したい | Preserve alternatives, workload context, cost, and operational burden |

Decision cases should define one expected query group per important comparison dimension where decomposition is useful.

## 5. Fixture schema and authoring rules

Continue using the current `SEARCH_QUERY_EVALUATION_CASES` fixture format:

- `id`: stable, unique identifier.
- `description`: concise English explanation of the capability under test.
- `message`: natural user request in Japanese.
- `language`: `ja`.
- `requiredQueryTerms`: critical entities, constraints, or intent terms that must survive planning.
- `expectedQueryGroups`: independently meaningful sub-intents; each group's `requiredTerms` must be present together in at least one generated query under the current evaluator.
- `requiredResultTerms`: a small set of terms suitable for checking whether retrieved result text addresses the request.
- `expectedDomains`: optional; use only when an authoritative domain is clearly appropriate and stable.
- `maxQueries`: a reasonable upper bound based on the number of distinct sub-intents.

Authoring rules:

1. Keep the existing five fixtures unchanged to preserve historical comparability.
2. Use unique IDs and avoid overlapping cases that test the same behavior.
3. Keep required terms discriminative. Do not use generic terms such as "latest", "information", or "compare" as the only evidence of success.
4. Do not make every constraint mandatory in every query. Encode decomposition through separate query groups.
5. Avoid requiring volatile URLs, prices, release numbers, or availability values.
6. Add `expectedDomains` only where domain expectations are justified; do not force arbitrary domain coverage.
7. Ensure each case has a short rationale explaining what a failure would reveal.
8. Keep the initial fixture set focused on Japanese inputs, matching the current benchmark's language coverage.

## 6. Evaluation limitations and interpretation

The current evaluator is intentionally lightweight:

- Query planning is scored using required-term coverage and query-group coverage, with penalties for duplicate queries and exceeding `maxQueries`.
- Retrieval is scored using result-term coverage, optional expected-domain coverage, and URL uniqueness.
- Result-term coverage searches concatenated result titles, domains, descriptions, snippets, highlights, summaries, and text.
- These are lexical and structural proxies. They do not prove that a result is factually correct, useful, current, or relevant to the user's actual need.

The expanded cases should therefore be interpreted as broader regression coverage, not as a complete measure of search relevance. In particular, a perfect score must not be described as proof of semantic relevance.

## 7. Implementation plan

Implement this design in a separate change after review:

1. Add the twenty new fixtures to `test/fixtures/searchQueryEvaluationCases.js`.
2. Keep existing fixtures byte-for-byte unchanged where practical.
3. Add fixture-integrity tests for:
   - Exactly 25 cases after expansion.
   - Unique case IDs.
   - Required fields and valid array shapes.
   - Non-empty expected query groups and required terms where applicable.
   - Valid positive `maxQueries` values.
   - Coverage of all six proposed categories (via an explicit category field only if the fixture schema is deliberately extended; otherwise validate the expected IDs).
4. Add or update evaluator tests only if the new fixtures expose a behavior not already covered. Do not change evaluator scoring as part of this implementation.
5. Update `docs/search-quality-evaluation.md` with the new case IDs and updated case count.
6. Run the relevant unit tests, then run plan-only evaluation. Run live evaluation only when API credentials and budget are available.
7. Compare aggregate and per-case results against the existing five-case baseline. Treat any score regression as a diagnostic requiring review, not automatically as a planner defect.

## 8. Acceptance criteria

- The benchmark contains the original five cases plus twenty new cases.
- All 25 case IDs are unique.
- Every new case has a clear capability under test and defensible expected terms/groups.
- Existing five cases retain their previous definitions and continue to pass existing tests.
- Fixture-integrity and evaluator tests pass.
- Plan-only evaluation completes for all 25 cases without case-selection or schema errors.
- The report identifies each case by its stable ID.
- No query-planner, retrieval-executor, provider, or scoring behavior is changed in this scope.

## 9. Risks and mitigations

| Risk | Mitigation |
|---|---|
| New cases are still too easy | Include ambiguity, multiple independent constraints, and noisy inputs; review generated plans manually |
| Lexical scoring rewards keyword stuffing | Keep required terms discriminative and use query groups to check co-occurrence |
| Live results vary between runs | Avoid exact URL assertions and volatile factual values |
| Expected domains overfit providers | Use domains sparingly and only for authoritative sources |
| Aggregate score hides weak cases | Review per-case metrics and missing terms/groups, not only averages |
| More cases increase API cost and latency | Run plan-only checks locally and reserve live runs for deliberate evaluation |

## 10. Follow-up work (out of scope)

After the expanded benchmark is established, consider a separate design for semantic relevance judgments and ranking metrics such as Precision@K, Recall@K, MRR, and nDCG. That work should define a trusted relevance-labeling process before changing the score model.
