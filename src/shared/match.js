import { expandQuery, fold, tokens } from "./text.js";

/**
 * Deterministic matching. The engine may only return situation ids that exist
 * in the verified catalogue. It never invents a legal reference.
 */
export function scoreSituation(situation, query) {
  const q = expandQuery(query);
  const qTokens = new Set(tokens(q));
  if (!qTokens.size) return 0;
  const hay = fold(
    [situation.title, situation.summary, ...(situation.keywords || []), ...(situation.examples || [])].join(" "),
  );
  let score = 0;
  for (const token of qTokens) {
    if (token.length < 3) continue;
    if (hay.includes(token)) score += token.length >= 6 ? 3 : 2;
  }
  for (const phrase of situation.keywords || []) {
    const p = fold(phrase);
    if (p && q.includes(p)) score += 8;
  }
  if (situation.tab && q.includes(fold(situation.tab))) score += 1;
  return score;
}

export function matchSituations(situations, query, { tab = "", limit = 5 } = {}) {
  const pool = tab ? situations.filter((s) => s.tab === tab) : situations;
  const ranked = pool
    .map((situation) => ({ situation, score: scoreSituation(situation, query) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.situation.title.localeCompare(b.situation.title, "fr"));
  const best = ranked[0]?.score || 0;
  const kept = ranked.filter((row) => row.score >= Math.max(4, best * 0.45)).slice(0, limit);
  return {
    query,
    matches: kept.map((row) => ({
      id: row.situation.id,
      title: row.situation.title,
      tab: row.situation.tab,
      score: row.score,
      summary: row.situation.summary,
    })),
    confident: kept.length > 0 && best >= 6,
  };
}

export function situationById(situations, id) {
  return situations.find((s) => s.id === id) || null;
}
