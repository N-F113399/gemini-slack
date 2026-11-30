function normalizeText(value) {
  return String(value || "").normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ").trim();
}

function includesTerm(text, term) {
  return normalizeText(text).includes(normalizeText(term));
}

function uniqueUrls(results) {
  const urls = results
    .map(result => result?.source?.url)
    .filter(url => typeof url === "string" && url.trim());
  return new Set(urls).size;
}

function resultSearchableText(result) {
  const evidence = result?.evidence || {};
  return [
    result?.source?.title,
    result?.source?.domain,
    evidence.description,
    evidence.snippet,
    ...(evidence.snippets || []),
    ...(evidence.highlights || []),
    evidence.summary,
    evidence.text,
  ].filter(Boolean).join(" ");
}

function ratio(numerator, denominator) {
  return denominator > 0 ? numerator / denominator : null;
}

function round(value) {
  return value === null ? null : Math.round(value * 1000) / 1000;
}

/**
 * Evaluate query planning and (optionally) retrieval against a curated case.
 * Scores are lexical/structural proxies; they do not replace human relevance review.
 */
export function evaluateSearchQualityCase({ testCase, plan, searchResponse = null } = {}) {
  if (!testCase || !plan || !Array.isArray(plan.queries)) {
    throw new TypeError("testCase and a valid query plan are required");
  }

  const queryText = plan.queries.map(query => query.text).join(" ");
  const requiredQueryTerms = testCase.requiredQueryTerms || [];
  const matchedQueryTerms = requiredQueryTerms.filter(term => includesTerm(queryText, term));
  const expectedGroups = testCase.expectedQueryGroups || [];
  const matchedGroups = expectedGroups.filter(group => (
    plan.queries.some(query => group.requiredTerms.every(term => includesTerm(query.text, term)))
  ));
  const queryKeys = plan.queries.map(query => normalizeText(query.text));
  const queryLengths = plan.queries.map(query => Array.from(query.text || "").length);
  const totalQueryLength = queryLengths.reduce((sum, length) => sum + length, 0);
  const averageQueryLength = queryLengths.length > 0 ? totalQueryLength / queryLengths.length : 0;
  const duplicateQueryCount = queryKeys.length - new Set(queryKeys).size;
  const maxQueries = testCase.maxQueries || 3;
  const queryTermCoverage = ratio(matchedQueryTerms.length, requiredQueryTerms.length);
  const queryGroupCoverage = ratio(matchedGroups.length, expectedGroups.length);
  const queryCountWithinLimit = plan.queries.length <= maxQueries;

  const availablePlanScores = [
    queryTermCoverage,
    queryGroupCoverage,
  ].filter(value => value !== null);
  const planScoreBase = availablePlanScores.length > 0
    ? availablePlanScores.reduce((sum, value) => sum + value, 0) / availablePlanScores.length
    : null;
  const planScore = planScoreBase === null
    ? null
    : Math.max(0, planScoreBase - (duplicateQueryCount * 0.1) - (queryCountWithinLimit ? 0 : 0.25));

  let retrieval = null;
  if (searchResponse) {
    const results = Array.isArray(searchResponse.results) ? searchResponse.results : [];
    const resultText = results.map(resultSearchableText).join(" ");
    const requiredResultTerms = testCase.requiredResultTerms || [];
    const matchedResultTerms = requiredResultTerms.filter(term => includesTerm(resultText, term));
    const expectedDomains = testCase.expectedDomains || [];
    const matchedDomains = expectedDomains.filter(domain => results.some(result => {
      const resultDomain = result?.source?.domain || (() => {
        try { return new URL(result?.source?.url).hostname; } catch { return ""; }
      })();
      return resultDomain.toLowerCase() === domain.toLowerCase()
        || resultDomain.toLowerCase().endsWith("." + domain.toLowerCase());
    }));
    const resultTermCoverage = ratio(matchedResultTerms.length, requiredResultTerms.length);
    const domainCoverage = ratio(matchedDomains.length, expectedDomains.length);
    const uniqueUrlCount = uniqueUrls(results);
    const urlUniqueness = ratio(uniqueUrlCount, results.length);
    const availableRetrievalScores = [
      resultTermCoverage,
      domainCoverage,
      urlUniqueness,
    ].filter(value => value !== null);

    retrieval = {
      resultCount: results.length,
      uniqueUrlCount,
      duplicateUrlCount: results.length - uniqueUrlCount,
      requiredResultTerms,
      matchedResultTerms,
      missingResultTerms: requiredResultTerms.filter(term => !matchedResultTerms.includes(term)),
      expectedDomains,
      matchedDomains,
      resultTermCoverage: round(resultTermCoverage),
      domainCoverage: round(domainCoverage),
      urlUniqueness: round(urlUniqueness),
      retrievalScore: availableRetrievalScores.length > 0
        ? round(availableRetrievalScores.reduce((sum, value) => sum + value, 0) / availableRetrievalScores.length)
        : null,
    };
  }

  return {
    caseId: testCase.id,
    queryCount: plan.queries.length,
    totalQueryLength,
    averageQueryLength: round(averageQueryLength),
    maxQueries,
    queryCountWithinLimit,
    duplicateQueryCount,
    requiredQueryTerms,
    matchedQueryTerms,
    missingQueryTerms: requiredQueryTerms.filter(term => !matchedQueryTerms.includes(term)),
    queryTermCoverage: round(queryTermCoverage),
    expectedQueryGroupCount: expectedGroups.length,
    matchedQueryGroupCount: matchedGroups.length,
    missingQueryGroups: expectedGroups
      .filter(group => !matchedGroups.includes(group))
      .map(group => group.id),
    queryGroupCoverage: round(queryGroupCoverage),
    planScore: round(planScore),
    retrieval,
  };
}
