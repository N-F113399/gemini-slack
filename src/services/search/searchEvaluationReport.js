/**
 * Project aggregated search results into the compact evaluation report shape.
 * The executor already applies the total-result bound and attaches query provenance.
 */
export function serializeSearchEvaluationResults(results = []) {
  if (!Array.isArray(results)) {
    throw new TypeError("results must be an array");
  }

  return results.map(result => ({
    title: result.source.title,
    url: result.source.url,
    highlights: (Array.isArray(result.evidence.highlights) ? result.evidence.highlights : []).slice(0, 2),
    snippet: result.evidence.snippet,
    queryIds: Array.isArray(result.metadata?.queryIds) ? [...result.metadata.queryIds] : [],
    queryIntents: Array.isArray(result.metadata?.queryIntents) ? [...result.metadata.queryIntents] : [],
  }));
}
