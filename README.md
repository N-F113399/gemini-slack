# gemini-slack

A Slack bot with a provider-neutral AI integration. Gemini is the default provider.

In addition to normal mention-based questions, it handles conversation context, Conversation Summary, Message Shortcuts, images/PDFs/text/CSV/URLs, web search, usage tracking, rate limiting, and monitoring.

## Features

### Conversation
- Ask the assistant questions from Slack mentions
- AI provider registry with Gemini as the default implementation
- Optional MCP client integration for allowlisted read-only tools (GitHub and Context7 profiles)
- Optional workspace-scoped shared memory extraction and lexical retrieval (disabled by default; requires workspace admin enablement, private user notice, and per-user opt-in)
- Thread-scoped conversation context
- Recent messages + Conversation Summary
- Gemini API retry / model fallback

### Slack operations
- Shared memory controls: `/gemini memory status`, `off`, `on`, and `list`; workspace-admin controls for enable/disable and proposal review
Message Shortcuts can transform existing answers.

- `detail` - Expand the answer
- `concise` - Make the answer more concise
- `summarize` - Summarize the answer
- English translation - Translate the answer into natural English
- `rewrite` - Rewrite the answer

The available features are intentionally limited to account for Slack's Message Shortcut limits.

### Content / Multimodal
- Images: PNG / JPEG / WEBP / HEIC / HEIF
- PDF
- Text: TXT / Markdown / JSON / XML
- CSV
- HTTP/HTTPS URLs
- Multiple content types in a single request

### Web Search
For questions determined to require search, Tavily / Exa / You.com are used through a common SearchProvider interface.

```text
Search Decision
  ↓
Provider Router
  ├─ Tavily
  ├─ Exa
  └─ You.com
  ↓
Evidence Selection
  ↓
Gemini
  ↓
Sources
```

Only Providers with configured API keys are considered, and retryable / quota-related errors trigger fallback. External search results are treated as untrusted data.

### Operations
- User-level rate limiting
- Gemini / Search Provider usage tracking
- Usage Event persistence to Supabase
- Usage Report API
- Free-tier usage / quota monitoring
- Failure rate / latency / quota utilization monitoring
- Slack alert notifications
- Usage Event retention

## Usage / Operations

```text
GET /usage
Authorization: Bearer <USAGE_REPORT_TOKEN>
```

```text
GET /usage/quota
Authorization: Bearer <USAGE_REPORT_TOKEN>
```

The application does not calculate pricing. It reports free-tier usage, remaining quota, and utilization.

See [`docs/operations.md`](docs/operations.md) for detailed operational settings, incident response, and post-deployment checks.

## Architecture

```text
Slack
  ↓
Application Orchestration
  ├─ Conversation Context
  ├─ Content Resolver / Processor
  ├─ Search Decision / Provider Router
  ├─ AI Provider Registry
  │    └─ Gemini Adapter (default)
  ├─ MCP Client Runtime (optional)
  │    └─ Streamable HTTP / allowlisted tools
  ├─ Usage / Rate Limit
  └─ Monitoring / Alert
  ↓
AI Provider Contract
  ↓
Slack Reply
```

See [`docs/architecture.md`](docs/architecture.md) for details.

## URL Security

Because the bot server retrieves external URLs, SSRF protections are applied.

- Allow only `http` / `https`
- Reject localhost / private network addresses
- Validate IP addresses after DNS resolution
- Reject embedded credentials
- Re-validate redirect targets
- Limit the number of redirects
- Set request timeouts
- Limit response size
- Restrict Content-Type through an allowlist

URL retrieval results and web search results are treated as external content separate from user instructions.

## Environment

```env
AI_PROVIDER=gemini
GEMINI_API_KEY=...
GEMINI_MODEL=...
SLACK_BOT_TOKEN=...
SUPABASE_URL=...
SUPABASE_KEY=...
SYSTEM_PROMPT=...

TAVILY_API_KEY=...
EXA_API_KEY=...
YDC_API_KEY=...
SEARCH_PROVIDER_ORDER=tavily,exa,you

RATE_LIMIT_MAX_REQUESTS=10
RATE_LIMIT_WINDOW_MS=60000
USAGE_TRACKER_MAX_EVENTS=10000
USAGE_REPORT_TOKEN=...
USAGE_ALERT_FAILURE_RATE=0.3
USAGE_ALERT_LATENCY_MS=5000
USAGE_ALERT_QUOTA_UTILIZATION=0.8
ALERT_SLACK_CHANNEL=...
USAGE_MONITOR_INTERVAL_MS=300000
USAGE_RETENTION_DAYS=90
USAGE_RETENTION_INTERVAL_MS=86400000

# Optional MCP client configuration (disabled when unset)
# MCP_SERVERS_CONFIG={"servers":[]}

# URL HTML text extraction limits (characters)
MAX_URL_HTML_TEXT_LENGTH=30000
MAX_TOTAL_URL_HTML_TEXT_LENGTH=50000

# Shared memory global kill switches (both disabled by default)
SHARED_MEMORY_EXTRACTION_ENABLED=false
SHARED_MEMORY_RETRIEVAL_ENABLED=false
```

Do not commit `.env` to Git.

## Development

```bash
npm test
npm run check
```

## Database

The primary persistent data store is Supabase PostgreSQL.

- `public.slack_messages` - Conversation history
- `public.conversation_summaries` - Conversation Summary
- `public.usage_events` - AI Provider usage information
- `public.shared_memories` / related tables - encrypted workspace-shared memories and review history

Conversation data is stored encrypted. Usage Events generally do not store generated or searched content; they record operational metadata such as Provider, token/credit usage, latency, and errors.

## Repository documentation

```text
README.md   Repository entry point, setup, usage, current status, and roadmap

design/     Design documents covering features, DB, APIs, and data structures

docs/       Technical documentation covering Architecture, development, operations, and Troubleshooting
```

- [`design/feature-design.yaml`](design/feature-design.yaml)
- [`design/usage-quota.yaml`](design/usage-quota.yaml)
- [`docs/architecture.md`](docs/architecture.md)
- [`docs/operations.md`](docs/operations.md)
- [`docs/mcp-runtime.md`](docs/mcp-runtime.md)
- [`docs/github-mcp-server.md`](docs/github-mcp-server.md)
- [`docs/context7-mcp-server.md`](docs/context7-mcp-server.md)
- [`docs/shared-memory-extraction.md`](docs/shared-memory-extraction.md)
- [`docs/shared-memory-retrieval.md`](docs/shared-memory-retrieval.md)
- [`docs/shared-memory-governance.md`](docs/shared-memory-governance.md)

## Roadmap

```text
Phase 0  Add tests for the current implementation          ✅
Phase 1  Separate responsibilities                          ✅
Phase 2  Improve conversation context                       ✅
Phase 3  Improve Slack operations                           ✅
Phase 4  Multimodal / external content                      ✅
Phase 5  Web search                                        ✅ Implemented / operational tuning
Phase 6  Operations improvement                            ✅ Implemented
Phase 7  Quality / reliability improvement                  ⏳ Next phase
```

### Phase 6 completed

- Rate Limit
- Usage Tracking / Persistence
- Usage Report / Free Quota Report
- Monitoring / Alerting
- Slack Alert Notification
- Usage Event Retention

### Phase 7 planned

- Improve Search Decision accuracy
- Source quality / conflict handling
- Prompt Injection hardening
- Hallucination reduction
- Answer quality evaluation

## Design principles

1. Do not expose external-service-specific formats directly to the domain model.
2. Limit Resolver to retrieval, Processor to transformation, and Adapter to LLM-format conversion.
3. Distinguish source data from derived Representations.
4. Do not trust external URLs or search results.
5. Keep usage measurement and monitoring loosely coupled to the main processing flow.
6. Do not store API keys or credentials in the repository.
7. Use interfaces and factories to support future Provider / LLM / Storage additions.
