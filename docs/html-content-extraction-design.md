# URL HTML Content Extraction and Gemini Input Optimization Design

## 1. Purpose

When passing external URL HTML to Gemini, reduce unnecessary information such as navigation, advertisements, footers, and scripts while preserving the content required for answers, thereby reducing input token usage and Gemini processing time.

The primary optimization target is not URL retrieval time, but the processing that converts retrieved HTML into Gemini input and the resulting input size.

## 2. Current State

Target branch: `phase4/content-foundation`

Primary target files:

- `src/services/content/processors/htmlProcessor.js`
- `src/services/content/contentLimits.js`
- `src/services/content/messageContentResolver.js`
- `src/services/content/adapters/geminiContentAdapter.js`
- `src/services/gemini/geminiService.js`

### 2.1 Current HTML processing

The current `htmlProcessor.js` converts HTML to text by removing `script`, `style`, `noscript`, tags, and other elements with regular expressions.

Problems:

- It does not analyze the DOM structure or identify the main content area.
- Navigation, sidebars, advertisements, cookie-consent UI, footers, and similar content may remain.
- Headings, code blocks, tables, and other structures are not sufficiently preserved.
- The common `maxTextLength` limit (currently 200,000 characters) also applies to HTML.

### 2.2 Currently observed measurements

Render Laravel URL retrieval log:

- Retrieved HTML size: 1,723,989 bytes
- URL retrieval completion time: approximately 353 ms
- Gemini input tokens: 44,619
- Gemini output tokens: 128

The 44,619 tokens may include the system prompt, conversation history, and other inputs, so this value cannot be attributed solely to the URL content. After the change, URL text length and total Gemini input tokens should both be recorded to evaluate the contribution.

## 3. Basic Policy

- Do not change URL retrieval, DNS validation, SSRF protection, or redirect control.
- Improve the content extraction process after HTML retrieval independently.
- Do not affect processing of non-HTML content such as PDF, images, CSV, or general text.
- Prioritize extraction quality rather than optimizing only for character reduction.
- Measure extracted content size, processing time, and extraction method in logs.
- Provide a safe fallback where possible when main-content extraction fails.

## 4. HTML Parsing Approach

### 4.1 Proposed approach

Use DOM parsing with Cheerio and custom main-content extraction rules.

Readability is another candidate, but target URLs include not only news articles but also technical documents such as Wikipedia and Laravel documentation. Because code blocks, headings, lists, tables, and similar structures need to be handled, an approach that allows direct DOM control is preferred.

### 4.2 Extraction flow

1. Parse the HTML string as a DOM.
2. Remove clearly unnecessary elements.
3. Select the main-content candidate according to priority.
4. Convert the selected candidate to text while preserving structure.
5. Normalize whitespace and line breaks.
6. Apply the URL-specific character limit.
7. Attach extraction metadata to the Content metadata.

### 4.3 Removing unnecessary elements

First remove:

- `script`
- `style`
- `noscript`
- `svg`
- `iframe`
- `form`
- `button`
- `input`
- `select`
- `textarea`

Also consider removing elements representing the following semantic regions or attributes:

- `nav`
- `[role="navigation"]`
- `[role="complementary"]`
- `[aria-hidden="true"]`
- class/id values indicating advertisements, cookie consent, share buttons, related content, sidebars, and similar UI

Class/id-based removal varies significantly between sites, so it should be limited to generic keyword rules. Avoid broad regular-expression deletion because it may accidentally remove main content.

Do not unconditionally remove `header` or `footer` solely based on tag name because they may contain article titles or relevant content.

### 4.4 Main-content candidate selection

Search for content regions in this order:

1. `[itemprop="articleBody"]`
2. `main`
3. `[role="main"]`
4. `article`
5. `body` (fallback)

When multiple candidates exist, confirm that they are non-empty and select a candidate using text length and other signals. If no main-content candidate is found, use the body after unnecessary elements have been removed.

Record the extraction method using values such as:

- `article`
- `main`
- `role_main`
- `body_fallback`

### 4.5 Text conversion and structure preservation

Preserve the following structures in text form where possible:

- Headings: preserve enough information to identify heading levels.
- Paragraphs: insert line breaks between paragraphs.
- Lists: preserve line breaks and list items.
- Tables: use a text representation that minimizes loss of row/column information.
- Code blocks: keep them distinguishable from surrounding text.
- Links: generally retain link text. Link URLs may be retained when necessary, but do not enumerate every link on the page unconditionally.

Do not pass HTML attributes, CSS, or JavaScript content to Gemini.

## 5. Size Limits

### 5.1 Initial values

Introduce limits specifically for HTML URL content.

| Limit | Initial value | Purpose |
| --- | ---: | --- |
| Per-URL extracted text limit | 30,000 characters | Prevent a single URL from consuming excessive input space |
| Combined limit for multiple URLs | 50,000 characters | Prevent input growth when multiple URLs are provided |

These are initial values and should be adjusted after measurement and answer-quality evaluation.

Existing `MAX_CONTENT_TEXT_LENGTH` / `maxTextLength` also applies to PDFs and general text. Add HTML URL-specific limits without changing the existing common limit.

### 5.2 Truncation method

Avoid simple first-N-character truncation.

- Use units such as headings, paragraphs, and code blocks.
- Prefer complete blocks up to the point immediately before the limit.
- If a single block exceeds the limit, truncate safely within that block.
- Record truncation in metadata and logs.

Apply the combined URL limit while preserving URL order. Add truncation information to results for URLs that reach the limit or have insufficient remaining capacity. Do not silently discard the input itself.

### 5.3 Characters and tokens

Character count is not an exact substitute for token count. Tokenization efficiency differs particularly for Japanese, code, and URLs, so Gemini's `promptTokenCount` should be the final evaluation metric.

## 6. Integration with the Content Model

Maintain the existing responsibilities of the Content model and Gemini adapter.

- `htmlProcessor.js` generates a text representation from HTML.
- The URL-specific limit is applied within the HTML processing path.
- The Gemini adapter continues to convert the text representation into a Gemini part.
- Do not unnecessarily destroy the original URL data or existing metadata.

Apply the combined URL limit after per-URL processors have run and while assembling the contents passed to Gemini. Do not accidentally apply the URL-specific limit to text from Slack files or to PDFs.

## 7. Logging and Measurement

Record the following metadata for each URL.

| Field | Description |
| --- | --- |
| `originalHtmlBytes` | Byte size of retrieved HTML |
| `extractedTextLength` | Character count immediately after main-content extraction |
| `finalTextLength` | Character count after applying limits |
| `truncated` | Whether truncation occurred |
| `extractionMethod` | article/main/role_main/body_fallback |
| `processingTimeMs` | HTML parsing and extraction time |

Also use existing Gemini logs for:

- `inputTokens`
- `outputTokens`
- `totalTokens`
- Gemini request processing time

Do not log sensitive information such as the full content, full HTML, or credentials. Limit logs to metadata.

## 8. Errors and Fallbacks

- If HTML parsing fails, retain the current regular-expression-based conversion as a fallback or use an equivalent safe body-text conversion.
- If no main-content candidate is found, use the full body.
- If extracted text is empty, follow the existing ContentError handling.
- Treat exceeding the limit as non-fatal: attach truncation information and continue processing.
- Maintain the existing URL response-size limit for large HTML parsing workloads. If necessary, consider CPU-time measurement/control separately.

## 9. Test Strategy

### 9.1 HTML extraction tests

| Case | Expected result |
| --- | --- |
| Typical article HTML | Extract the article body |
| Wikipedia-style HTML | Preserve main content and remove navigation |
| Technical documentation such as Laravel | Preserve headings, code, and lists |
| HTML without `main` / `article` | Extract using body fallback |
| Multiple main-content candidates | Select a valid non-empty candidate |
| HTML containing script/style/noscript | Do not output their contents |
| Element with advertisement-like class/id | Remove the target element |
| Invalid or empty HTML | Follow the existing error policy |

### 9.2 Size-limit tests

- Do not truncate below the per-URL limit.
- Truncate above the per-URL limit while respecting block boundaries.
- Enforce the combined limit when multiple URLs exceed it.
- Preserve URL order.
- Do not apply the URL-specific limit to non-URL PDFs, text, and similar content.
- Verify truncation metadata and log information.

### 9.3 Regression tests

- Existing URL Resolver tests pass.
- SSRF protection, DNS validation, and redirect validation remain unchanged.
- PDF, image, CSV, and Slack attachment processing remains unchanged.
- Existing Gemini adapter input formats remain unchanged.

## 10. Effect Measurement and Acceptance Criteria

Compare the same URLs and Slack message conditions before and after the change.

Target URLs:

- Laravel official documentation
- Wikipedia
- Typical article pages

Comparison metrics:

- HTML bytes
- Extracted character count
- Gemini input token count
- Gemini processing time
- Whether important information remains in the extracted content
- Whether answer quality shows any obvious degradation

Acceptance criteria:

1. Unnecessary navigation, advertisements, and similar content are removed from extraction results.
2. Important structures such as headings, code, and lists are preserved.
3. Per-URL and combined character limits are enforced.
4. A measurable reduction in Gemini input tokens is confirmed compared with the previous implementation.
5. Test pages confirm that required information is not missing from extracted content.
6. No regression occurs in existing URL retrieval, SSRF protection, or processing of other content types.

Token-reduction and processing-time targets should be set after measuring multiple pages. Do not claim an unmeasured reduction rate at this stage.

## 11. Target Files and Implementation Scope

| File | Change |
| --- | --- |
| `src/services/content/processors/htmlProcessor.js` | DOM parsing, unnecessary-element removal, main-content extraction, structure-preserving text conversion |
| `src/services/content/contentLimits.js` | Per-URL and combined HTML URL limits |
| `src/services/content/messageContentResolver.js` | Apply combined limits to URL-derived content |
| `package.json` / lockfile | Add Cheerio dependency |
| `test/` | HTML extraction, limit, and regression tests |
| `docs/` | Add measurement results as needed |

Changes to the Gemini adapter, Gemini API calls, and URL retrieval/DNS validation are out of scope. If measurement logging is required, add only the minimum necessary without duplicating existing logs.

## 12. Implementation Order

1. Review and finalize this design.
2. Verify Cheerio dependency and Node.js compatibility.
3. Change the HTML processor to use DOM parsing.
4. Implement the URL-specific character limit and combined multiple-URL limit.
5. Add extraction metadata and processing-time logs.
6. Add HTML extraction, size-limit, and regression tests.
7. Run the tests and fix failures.
8. Compare extraction results for Laravel / Wikipedia / typical articles.
9. Measure Gemini input tokens and processing time on Render.
10. Adjust limits based on measured results.

## 13. Out of Scope

- Hybrid extraction with Readability
- Browser rendering with JavaScript execution
- Recursive retrieval of links within a page
- Pre-summarization or two-stage summarization using Gemini
- Input optimization for PDFs or images
- Changes to the Gemini model or prompt itself
- Changes to URL retrieval timeouts or SSRF protections

These items may be considered separately after the effectiveness of HTML main-content extraction has been confirmed.

## 14. Initial Implementation Differences and Constraints

During the initial implementation, the development environment could not connect to the npm registry, so adding the Cheerio dependency and generating/validating the package-lock file normally was not possible. To avoid leaving the lockfile inconsistent, a lightweight HTML tree parser without additional dependencies was temporarily adopted.

This implementation parses basic static HTML tag structure and performs main-content candidate selection, unnecessary-element removal, and structure-preserving text conversion. However, it is not equivalent to an HTML5-compliant parser such as Cheerio. In particular, it has limitations with malformed HTML, complex attribute values, HTML5 optional tags, and decoding of all Named Character References.

Therefore, testing the initial implementation and validating extraction quality against real pages are mandatory. Once the development environment can connect to the npm registry, replacing the lightweight parser with Cheerio is recommended. When replacing it, update package.json and package-lock.json through the same npm operation and verify compatibility with the Node.js version.

Settings added by the initial implementation:

- `MAX_URL_HTML_TEXT_LENGTH`: Per-URL HTML limit. Default: 30,000 characters
- `MAX_TOTAL_URL_HTML_TEXT_LENGTH`: Combined HTML URL limit. Default: 50,000 characters

These limits apply only to HTML URL content and do not affect existing limits for Slack attachment text, PDFs, or other content.

---

## 15. Additional Improvement Proposal: ③ Main-Content Selection Accuracy

### 15.1 Purpose

Instead of relying only on fixed selector priority, compare multiple main-content candidates and score their likelihood of being the actual main content. This should improve main-content selection for technical documentation such as Laravel, Wikipedia, and typical articles.

### 15.2 Candidate collection

Collect the following candidates:

- `[itemprop="articleBody"]`
- `main`
- `[role="main"]`
- `article`
- Elements with class/id values indicating content/article/main
- body fallback

Collect the following for each candidate:

- element type
- text length
- number of `h1-h6`
- number of `p`
- number of `ul/ol`
- number of `table`
- number of `pre/code`
- link count
- boilerplate-candidate count
- class/id hints

### 15.3 Candidate scoring

Score candidates for main-content likelihood and select the most appropriate candidate. Score values are initial values and should be treated as heuristics that can be tuned using real pages.

| Feature | Direction | Example initial weight |
| --- | --- | ---: |
| `itemprop="articleBody"` | Positive | +100 |
| `main` | Positive | +60 |
| `role="main"` | Positive | +50 |
| `article` | Positive | +40 |
| class/id contains content/article/main | Positive | +20 |
| Appropriate text length | Positive | +0-30 |
| Paragraph count | Positive | +0-15 |
| Heading count | Positive | +0-10 |
| Presence of list/table/code | Positive | +0-15 |
| nav/sidebar/footer hints | Negative | -20 to -50 |
| advertisement/cookie/share/related hints | Negative | -20 to -50 |
| Extremely high link ratio | Negative | -20 to -40 |

Do not simply select the longest element. Prevent long sidebars or the entire body from scoring higher than the actual main-content candidate.

### 15.4 Body fallback

Do not treat `body_fallback` as a failure. If no clear main-content candidate exists or all candidates score below body, treat it as a normal fallback.

At the same time, record the following in metadata/logs so the selection reason can be traced on real pages:

- `candidateCount`
- `selectedCandidate`
- `selectedCandidateScore`
- `extractionMethod`

Example extraction methods:

- `itemprop_articleBody`
- `main`
- `role_main`
- `article`
- `scored_candidate`
- `body_fallback`

The current Laravel measurement used `extractionMethod=body_fallback`, so implementation should first verify the actual Laravel HTML DOM structure and the current candidate search result.

### 15.5 Selection principles

- Prefer retaining some unnecessary information over accidentally deleting main content.
- Do not unconditionally remove main-content candidates based only on class/id keywords.
- Do not mechanically exclude `header` / `footer` solely by tag name.
- Treat code, tables, and lists as important main-content signals for technical documentation.
- Prevent navigation and related-content areas from becoming main-content candidates on Wikipedia and news sites.

## 16. Additional Improvement Proposal: ④ HTML Extraction Performance

### 16.1 Current state

The current Laravel measurements show approximately 750 ms for URL retrieval, 1,798 ms for HTML extraction, and 1,553 ms for Gemini processing. HTML extraction is one of the major processing-time components and should be measured and optimized as a priority.

### 16.2 Measure by phase first

Do not change the algorithm immediately. First measure:

| Item | Description |
| --- | --- |
| `parseTimeMs` | HTML tree parsing |
| `cleanupTimeMs` | Unnecessary-element removal |
| `selectionTimeMs` | Candidate collection, scoring, and selection |
| `textExtractionTimeMs` | Text extraction from the selected region |
| `normalizationTimeMs` | Whitespace and line-break normalization |
| `truncationTimeMs` | Limit application |
| `totalProcessingTimeMs` | Total HTML processing |

### 16.3 Reduce DOM traversals

If the same DOM is traversed repeatedly, combine candidate collection, unnecessary-element checks, and candidate statistics collection where practical.

Basic flow:

```text
HTML
 ↓
HTML parser
 ↓
DOM traversal
 ├─ unnecessary-element detection
 ├─ main-content candidate collection
 └─ candidate statistics collection
 ↓
candidate scoring
 ↓
candidate selection
 ↓
selected candidate block extraction
 ↓
normalization
 ↓
limit
```

Avoid the following in particular:

- Re-traversing the entire HTML for each candidate.
- Converting each candidate to a full string repeatedly for scoring.
- Re-parsing the same DOM after unnecessary-element removal.

### 16.4 Apply the 30,000-character limit early

The current Laravel measurement shows `extractedTextLength=114830` and `finalTextLength=29955`. If only 30,000 characters are ultimately used, generating the full text after reaching the limit is unnecessary.

Therefore, detect when 30,000 characters are reached during block extraction and stop extracting subsequent blocks at that point.

```text
candidate
 ↓
block extraction
 ↓
30,000 characters reached?
 ├─ No → next block
 └─ Yes → stop extraction
```

Preserve block boundaries rather than using a simple string slice.

### 16.5 Block-level truncation

Use the following as basic extraction units:

- heading
- paragraph
- list item
- table row
- code block

Add complete blocks up to the limit. If the next block would exceed the limit, stop there. Only truncate inside a block when a single block itself exceeds 30,000 characters.

### 16.6 Normalization

Keep normalization minimal:

- Remove empty blocks early.
- Suppress generation of repeated whitespace.
- Avoid unnecessary normalization after the limit has been reached.
- Consolidate operations that only target the final output toward the end where practical.

Do not combine everything into a huge regular expression that significantly harms readability.

## 17. Implementation Order for ③ and ④

### Step 1: Verify the current implementation

- Current candidate search in `htmlProcessor.js`
- Number of DOM traversals
- Text conversion process
- Limit application point
- Why Laravel currently falls back to body

### Step 2: Improve main-content candidate selection

- Candidate collection
- Candidate statistics
- Scoring
- Candidate selection
- Diagnostic metadata

### Step 3: Measure processing phases

- parse
- cleanup
- selection
- extraction
- normalization
- truncation

### Step 4: Optimize bottlenecks

Use measured results to implement only the necessary optimizations:

- Reduce DOM traversals
- Improve candidate-score calculation efficiency
- Stop block extraction early
- Reduce normalization work

Apply performance improvements one at a time to preserve attribution of which change produced the improvement.

### Step 5: Verify against real pages

At minimum compare:

- Laravel official documentation
- Wikipedia
- Typical article pages

Check:

- Selected candidate
- Extracted content
- Extracted character count
- Whether truncation occurred
- Per-phase processing time
- Gemini input tokens
- Answer quality

## 18. Acceptance Criteria

### Main-content extraction quality

1. Confirm main-content candidate selection results for Laravel, Wikipedia, and typical articles.
2. Navigation, advertisements, related content, and similar material should not heavily contaminate the extracted content.
3. Important information such as headings, code, lists, and tables should remain.
4. Pages requiring body fallback should fall back normally.
5. Main content should not be excessively removed.

### Performance

1. Processing time for each HTML-processing phase can be measured.
2. Unnecessary text generation after the extraction limit is reached is reduced.
3. Unnecessary DOM re-traversals are reduced.
4. HTML extraction time can be compared before and after the change.

### Gemini input

1. URL content is limited to 30,000 characters per URL.
2. Combined URL content is limited to 50,000 characters.
3. Gemini `inputTokens` can be compared before and after the change.
4. There is no obvious degradation in answer quality.

### Regression

1. URL retrieval, DNS validation, and SSRF protection remain unchanged.
2. PDF, image, CSV, and Slack attachment processing is unaffected.
3. Existing Gemini adapter input formats are unaffected.
