export const SEARCH_QUERY_EVALUATION_CASES = Object.freeze([
  {
    id: "ja-local-barber",
    description: "Japanese local-service discovery with location, reputation, and price constraints.",
    message: "弁天町駅近くで評判の良い、なるべく安い床屋を探して",
    requiredQueryTerms: ["弁天町", "床屋"],
    expectedQueryGroups: [
      { id: "local-barber", requiredTerms: ["弁天町", "床屋"] },
    ],
    requiredResultTerms: ["弁天町", "理容"],
    maxQueries: 3,
  },
  {
    id: "ja-bangkok-trip",
    description: "A travel request with independent food and souvenir research needs.",
    message: "2月のバンコク旅行でおすすめのカオマンガイ店とお土産を探して",
    requiredQueryTerms: ["バンコク", "カオマンガイ", "お土産", "2月"],
    expectedQueryGroups: [
      { id: "restaurants", requiredTerms: ["バンコク", "カオマンガイ"] },
      { id: "souvenirs", requiredTerms: ["バンコク", "お土産"] },
    ],
    requiredResultTerms: ["カオマンガイ", "お土産"],
    maxQueries: 3,
  },
  {
    id: "ja-postgresql-postgis",
    description: "Technical research preserving product names and major versions.",
    message: "PostgreSQL 18の最新機能とPostGISの対応状況を調べて",
    requiredQueryTerms: ["PostgreSQL 18", "PostGIS"],
    expectedQueryGroups: [
      { id: "postgresql-release", requiredTerms: ["PostgreSQL 18"] },
      { id: "postgis-compatibility", requiredTerms: ["PostGIS"] },
    ],
    requiredResultTerms: ["PostgreSQL 18", "PostGIS"],
    expectedDomains: ["postgresql.org", "postgis.net"],
    maxQueries: 3,
  },
  {
    id: "ja-ai-coding-tool-comparison",
    description: "A comparison request with two named products and current pricing.",
    message: "CodexとClaude Codeの最新料金と機能を比較して",
    requiredQueryTerms: ["Codex", "Claude Code", "料金"],
    expectedQueryGroups: [
      { id: "pricing", requiredTerms: ["Codex", "Claude Code", "料金"] },
    ],
    requiredResultTerms: ["Codex", "Claude Code"],
    maxQueries: 3,
  },
  {
    id: "ja-gpu-comparison",
    description: "A hardware comparison preserving exact model names and comparison dimensions.",
    message: "RTX 5070とRX 9070 XTの価格と性能を比較して",
    requiredQueryTerms: ["RTX 5070", "RX 9070 XT", "価格", "性能"],
    expectedQueryGroups: [
      { id: "gpu-comparison", requiredTerms: ["RTX 5070", "RX 9070 XT"] },
    ],
    requiredResultTerms: ["RTX 5070", "RX 9070 XT"],
    maxQueries: 3,
  },
]);
