/**
 * Project aggregated search results into the compact evaluation report shape.
 * Keep this projection separate from evaluation metrics, which use the full response.
 */
export function serializeSearchResults(results = []) {
  return results.map(result => ({
    title: result.source.title,
    url: result.source.url,
    highlights: (result.evidence.highlights || []).slice(0, 2),
    snippet: result.evidence.snippet,
    queryIds: result.metadata?.queryIds || [],
    queryIntents: result.metadata?.queryIntents || [],
  }));
}
