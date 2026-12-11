# Search Quality Evaluation

The benchmark runner compares generated search queries with the direct-query baseline. Live evaluation makes external Gemini and search-provider API calls and is intentionally excluded from CI.

## Benchmark cases

The curated Japanese-language benchmark contains 25 cases across six categories. The original five cases are retained:

- `ja-local-barber` — local-service discovery.
- `ja-bangkok-trip` — travel research with food and souvenirs.
- `ja-postgresql-postgis` — PostgreSQL/PostGIS technical research.
- `ja-ai-coding-tool-comparison` — AI coding-tool comparison.
- `ja-gpu-comparison` — GPU comparison.

The 20 additional cases cover:

| Category | Case IDs |
|---|---|
| Ambiguous intent | `ja-ambiguous-restaurant`, `ja-ambiguous-pc`, `ja-ambiguous-event`, `ja-ambiguous-learning` |
| Multiple constraints | `ja-multi-condition-hotel`, `ja-multi-condition-restaurant`, `ja-multi-condition-gpu`, `ja-multi-condition-job` |
| Freshness-sensitive | `ja-current-software-release`, `ja-current-travel-rules`, `ja-current-product-price` |
| Technical precision | `ja-technical-php-symfony`, `ja-technical-postgres-upgrade`, `ja-technical-map-format` |
| Noisy input | `ja-noisy-postgresql-typo`, `ja-noisy-product-alias`, `ja-noisy-mixed-script` |
| Comparison and decision | `ja-decision-gpu-value`, `ja-decision-ai-coding-tools`, `ja-decision-cloud-cost` |

The evaluator uses lexical and structural proxies. A perfect score does not establish semantic relevance, factual correctness, or freshness. Freshness-sensitive cases check whether the plan retains the current/latest intent; they do not independently verify that retrieved facts are up to date.

## Run live evaluation on Render Free

Render Free does not provide an interactive Shell. The application exposes a protected, per-case endpoint so each benchmark case runs in its own HTTP request and stays within the platform request timeout.

1. In the Render Web Service environment settings, add `SEARCH_EVALUATION_TOKEN` with a long, randomly generated secret value. Keep the existing `GEMINI_API_KEY` and search-provider key(s) on Render; do not copy those API keys to GitHub.
2. Deploy the branch containing this endpoint to the Render service.
3. From a trusted local terminal, submit each benchmark case with the bearer token:

```bash
export RENDER_URL="https://YOUR-SERVICE.onrender.com"
read -s SEARCH_EVALUATION_TOKEN
export SEARCH_EVALUATION_TOKEN

for case_id in \
  ja-local-barber \
  ja-bangkok-trip \
  ja-postgresql-postgis \
  ja-ai-coding-tool-comparison \
  ja-gpu-comparison \
  ja-ambiguous-restaurant \
  ja-ambiguous-pc \
  ja-ambiguous-event \
  ja-ambiguous-learning \
  ja-multi-condition-hotel \
  ja-multi-condition-restaurant \
  ja-multi-condition-gpu \
  ja-multi-condition-job \
  ja-current-software-release \
  ja-current-travel-rules \
  ja-current-product-price \
  ja-technical-php-symfony \
  ja-technical-postgres-upgrade \
  ja-technical-map-format \
  ja-noisy-postgresql-typo \
  ja-noisy-product-alias \
  ja-noisy-mixed-script \
  ja-decision-gpu-value \
  ja-decision-ai-coding-tools \
  ja-decision-cloud-cost
do
  curl --fail-with-body --silent --show-error \
    --request POST \
    --header "Authorization: Bearer ${SEARCH_EVALUATION_TOKEN}" \
    "${RENDER_URL}/internal/search-quality-evaluation/${case_id}" \
    --output "search-quality-${case_id}.json"
done
```

The endpoint returns one JSON report per case. Combine the 25 reports locally for aggregate analysis. A request may take up to 25 seconds; a timeout returns HTTP 504. Only one live evaluation request is allowed at a time.

The token is separate from the Gemini and search-provider API keys. Never put any of these secrets in source control, request bodies, or logs. Rotate `SEARCH_EVALUATION_TOKEN` in Render if it is exposed.

## Local evaluation

- `npm run evaluate:search:plan` runs query-plan evaluation only.
- `npm run evaluate:search` runs live query and retrieval evaluation.
- `node scripts/evaluateSearchQueryQuality.js --compare-baseline` compares generated queries with the original direct-query baseline.
- `node --test test/searchQueryEvaluationCases.test.js` validates fixture count, IDs, schema shape, and category coverage.

The plan-only runner still uses the configured Gemini planner; it does not make retrieval-provider calls.
