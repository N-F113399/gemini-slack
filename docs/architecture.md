# gemini-slack Development and Architecture Guide

## 1. Overview

`gemini-slack` is a bot that uses Gemini from Slack.

It currently supports not only simple mention-based questions, but also conversation context, summaries, Message Shortcuts, attachments, and URL references.

This document summarizes the implementation from Phase 0 through Phase 4 and the direction for future extensions.

---

## 2. Development Roadmap

```text
Phase 0  Add tests for the current implementation
    ↓
Phase 1  Separate responsibilities
 ・Slack
 ・Conversation
 ・Gemini
 ・Retry
 ・Prompt
 ・DB
    ↓
Phase 2  Improve conversation context
 ・Thread-based context
 ・Conversation Summary
 ・History + Summary
    ↓
Phase 3  Improve Slack operations
 ・detail
 ・concise
 ・summarize
 ・English translation
 ・rewrite
    ↓
Phase 4  Multimodal / External Content
 ・Images
 ・PDF
 ・Text
 ・CSV
 ・URL
 ・Multiple content types
    ↓
Phase 5  Web Search
    ↓
Phase 6  Operations improvement
 ・Rate Limit
 ・Usage
 ・Cost
 ・Monitoring
```

---

## 3. Phase 0-2

### Phase 0: Add tests

Before modifying existing functionality, the project protects major services with unit tests.

Tests are primarily built around Node.js `node:test`.

### Phase 1: Separate responsibilities

The major responsibilities are separated as follows.

```text
Slack
  ↓
Conversation
  ↓
Prompt
  ↓
Gemini Service
  ↓
Gemini Client
```

Database access, retry handling, and Shortcuts are also treated as independent services.

### Phase 2: Improve conversation context

Conversations are primarily scoped by Slack `channel_id + thread_ts`.

Conceptually, context is ordered as follows.

```text
System Prompt
Conversation Summary
Recent Messages
Current User Message
```

Summary is used to retain compressed information from long-term history and is combined with recent messages.

---

## 4. Phase 3: Slack Operations

Message Shortcuts provide operations on existing messages.

The main operations are:

| Shortcut | Purpose |
| --- | --- |
| `detail` | Expand the answer |
| `concise` | Make the answer more concise |
| `summarize` | Summarize |
| `translate` / English operations | Translate into natural English |
| `rewrite` | Rewrite the answer |

Slack limits the number of Message Shortcuts to five, so the available features are intentionally limited.

Dedicated Shortcuts for regeneration or Japanese translation are not currently included.

---

## 5. Phase 4: Content Architecture

### 5.1 Basic concept

Files and URLs are not handled as separate application-specific features. Internally, all inputs are unified as `Content`.

```text
Slack File ─┐
URL ────────┼→ Resolver → Content → Processor → Gemini Adapter
Text ───────┘
```

This makes it possible to add future input sources such as Google Drive, Notion, GitHub, or Storage without significantly changing the existing Gemini processing flow.

### 5.2 Content model

The basic structure is:

```js
{
  version,
  id,
  kind,
  source,
  original,
  representations,
  metadata
}
```

#### `version`

The version of the internal data format. It is retained to absorb future schema changes.

#### `id`

An ID that uniquely identifies the Content.

#### `kind`

The broad Content category. The current values are `text`, `file`, and `remote`.

#### `source`

Describes where the Content originated.

Examples:

```js
{ type: "slack_file", ref: "F123" }
{ type: "url", ref: "https://example.com" }
```

#### `original`

Stores information about the original content, such as MIME type, size, and URL.

#### `representations`

Stores different representations of the same Content.

Example:

```text
PDF(binary)
  ↓
text(text)
```

Derived data can be added without losing the original format.

The current representative Representations are `original`, `binary`, `text`, and `structured`.

#### `metadata`

Stores additional information that is not part of the Content itself, such as processing results, retrieval timestamps, and row counts.

---

## 6. Resolver / Processor / Adapter

Responsibilities are divided into three stages.

### Resolver

Safely retrieves and normalizes Content from an input source.

```text
Slack file → SlackFileResolver
URL        → UrlResolver
```

### Processor

Analyzes retrieved Content and generates the required Representations.

```text
Image → ImageProcessor
PDF   → PdfProcessor
Text  → TextProcessor
CSV   → CsvProcessor
HTML  → HtmlProcessor
```

### Adapter

Converts application-internal Content into the input format required by the Gemini API.

```text
Content
  ↓
Gemini Content Adapter
  ↓
Gemini Part
```

Separating the application model from the Gemini API-specific format also makes future support for other LLMs possible.

---

## 7. Representation Selection

When a Content has multiple Representations, only the most appropriate Representation is normally sent to Gemini.

The conceptual priority is:

```text
structured
   ↓
text
   ↓
binary directly supported by Gemini
```

For example, an HTML URL is sent to Gemini as text extracted by the HTML Processor rather than as the original HTML binary.

This prevents duplicate submission of derived data from the same Content.

---

## 8. Supported Content

### Images

Currently supported formats:

- PNG
- JPEG
- WEBP
- HEIC
- HEIF

Binary data retrieved from Slack is used as inline data for Gemini.

### PDF

`application/pdf` is supported and PDF binary data can be passed to Gemini.

### Text

The supported MIME types currently include:

```text
text/plain
text/markdown
text/x-markdown
application/json
application/xml
text/xml
```

The content is read as UTF-8 and converted into a text Representation.

### CSV

CSV generates both text and structured Representations.

```text
text/csv
    ↓
text representation
structured representation
```

The structured Representation retains column information and row data.

### URL

HTTP/HTTPS URLs are retrieved and routed to the appropriate Processor based on the response Content-Type.

For example:

```text
HTML → HtmlProcessor
PDF  → PdfProcessor
Image → ImageProcessor
CSV → CsvProcessor
Text → TextProcessor
```

---

## 9. URL Security

Because URLs are accessed from the bot server, SSRF protection is required.

The current Resolver conceptually controls the following:

```text
scheme validation
DNS resolution
private/local address blocking
embedded credential blocking
redirect validation
redirect count limit
request timeout
response size limit
Content-Type allowlist
```

Most importantly, the resolved IP address is validated in addition to the URL string itself.

Redirect targets are also revalidated.

### External Content and Prompt Injection

Content retrieved from URLs must be treated as external data separate from user instructions.

The design does not trust text embedded in external pages as system instructions.

---

## 10. File Storage Policy

The current design does not store files retrieved from Slack directly in Supabase DB.

The basic flow is:

```text
Slack
 ↓
Download
 ↓
Process
 ↓
Gemini
```

If files need to be reused or persisted in the future, Object Storage is preferred over storing binary data in the DB, with only metadata kept in the DB.

```text
DB
 └─ metadata

Object Storage
 └─ binary
```

---

## 11. Multiple Content Types

A single message can contain multiple Content items.

Example:

```text
text
+ image
+ PDF
+ CSV
+ URL
```

Each Content is processed independently, and the results are combined into a single Gemini input.

```text
Content[]
  ↓
Gemini Parts[]
```


---

## 12. Web Search Query Planning

The live Slack request path determines whether external search is required, then builds a provider-facing query before calling the shared SearchService.

```text
Slack Message
    ↓
Conversation Service
    ↓
Search Decision
    ↓
Search Query Builder
  ├─ Direct keyword query
  ├─ Gemini-generated focused queries (up to 3)
  └─ Deterministic fallback
    ↓
Bounded Query Executor (concurrency: 2)
  ├─ SearchService per query
  ├─ Partial-failure handling
  └─ URL deduplication + query provenance
    ↓
Aggregated SearchResponse
    ↓
Evidence Selection / Attribution
    ↓
Gemini Answer
```

The Query Builder keeps the original user message unchanged for answer generation while producing up to three concise queries, each with its own intent, language, optional region, freshness, and domain filters. Independent information needs are searched separately rather than concatenated into one provider query.

The Query Executor runs at most two queries concurrently, caps the plan at three queries and the aggregate at fifteen results, tolerates partial failures, deduplicates canonicalized URLs, and retains query IDs/intents on each result. All requests continue through SearchService so provider fallback and usage tracking remain active.

Set `SEARCH_QUERY_GENERATION_ENABLED=false` to disable the additional Gemini planning call. In that mode, the search flow uses the deterministic fallback query. The default is enabled.


## 13. Search Quality Evaluation

A curated evaluation set lives in `test/fixtures/searchQueryEvaluationCases.js`. It covers Japanese local discovery, multi-intent travel research, technical version/compatibility research, AI coding-tool comparisons, and GPU comparisons.

Run the live query-planning evaluation:

```bash
npm run evaluate:search:plan
```

This calls Gemini to generate query plans and reports term preservation, information-group coverage, duplicate queries, fallback usage, planner latency, and token usage. It does not call a web-search provider.

Run the query-and-retrieval evaluation:

```bash
npm run evaluate:search
```

To also issue one baseline search using the original unoptimized message for each case and compare its retrieval metrics with the generated plan, run:

```bash
npm run evaluate:search -- --compare-baseline
```

Baseline comparison adds one provider request per evaluation case and therefore increases usage.

This additionally calls the configured search provider(s), reports result-term coverage, expected-domain coverage where configured, URL uniqueness, provider usage, and representative result URLs/snippets for manual review.

Both commands require `GEMINI_API_KEY`. The retrieval mode also requires at least one configured search provider API key. These commands make live API calls and may incur usage charges; they are intentionally excluded from CI.

The metrics are diagnostic proxies, not a substitute for human relevance assessment. In particular, lexical term coverage can miss semantically relevant results and can overrate results that merely repeat query terms. Use the returned URLs and snippets for manual relevance review before changing the planner prompt or routing heuristics.
