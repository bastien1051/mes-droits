import { articleNumberFromQuery, expandQuery, fold, tokens } from "./text.js";

export function searchPlan(query) {
  const stop = new Set(["article", "articles", "code", "loi", "porter", "faire", "veux", "comment", "puis", "dois", "mon", "mes", "une", "des", "les", "pas", "pour", "dans", "avec", "sur"]);
  const original = [...new Set(tokens(query).filter((t) => t.length >= 3 && !stop.has(t)))].slice(0, 8);
  const expanded = expandQuery(query);
  const boost = [...new Set(tokens(expanded).filter((t) => t.length >= 3 && !original.includes(t)))].slice(0, 6);
  const toks = original.length ? original : boost;
  const prefixes = [...new Set(toks.map((t) => (t.slice(0, 2) || "xx").padEnd(2, "_")))];
  return {
    query,
    expanded,
    tokens: toks,
    boost,
    prefixes,
    articleNumber: articleNumberFromQuery(query),
  };
}

export function lookupForms(token) {
  const forms = [token];
  if (token.length >= 4 && !token.endsWith("s")) forms.push(`${token}s`);
  if (token.endsWith("s") && token.length >= 5) forms.push(token.slice(0, -1));
  return forms;
}

export function rankHits(hits, plan) {
  const scored = hits.map((hit) => {
    const hay = fold(`${hit.num} ${hit.section || ""} ${hit.texte || ""} ${hit.codeTitle || ""}`);
    let score = 0;
    let originalHits = 0;
    for (const token of plan.tokens) {
      if (lookupForms(token).some((form) => hay.includes(form))) {
        score += 4;
        originalHits += 1;
      }
    }
    for (const token of plan.boost || []) {
      if (hay.includes(token)) score += 1;
    }
    const numberHit = plan.articleNumber && fold(hit.num).replace(/\s/g, "") === fold(plan.articleNumber).replace(/\s/g, "");
    if (numberHit) score += 20;
    const title = fold(hit.codeTitle || "");
    const queryFold = fold(plan.query || "");
    if (title && queryFold.includes(title)) score += 12;
    const phrase = plan.tokens.join(" ");
    if (phrase && hay.includes(phrase)) score += 8;
    if (queryFold && hay.includes(queryFold)) score += 40;
    if (plan.tokens.length && originalHits === 0 && !numberHit) score = 0;
    return { ...hit, score };
  });
  return scored.filter((h) => h.score > 0).sort((a, b) => b.score - a.score || a.num.localeCompare(b.num, "fr")).slice(0, 40);
}

export function shardNameForToken(token, available) {
  const two = `${(token.slice(0, 2) || "xx").padEnd(2, "_")}.json`;
  if (available.has(two)) return two;
  const three = `${(token.slice(0, 3) || token).padEnd(3, "_")}.json`;
  if (available.has(three)) return three;
  return null;
}

export function numberPrefix(num) {
  const clean = String(num || "").toUpperCase().replace(/\s/g, "").replace(/\./g, "");
  return (clean.slice(0, 2) || "__").toLowerCase().replace(/[^a-z0-9_]/g, "_");
}
