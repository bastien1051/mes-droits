import { searchPlan, rankHits, shardNameForToken, numberPrefix, lookupForms } from "/shared/search.js";

const shardCache = new Map();

async function getJson(path) {
  if (shardCache.has(path)) return shardCache.get(path);
  const res = await fetch(path);
  if (!res.ok) return null;
  const data = await res.json();
  shardCache.set(path, data);
  return data;
}

export async function loadArticle(id) {
  if (!id) return null;
  const delta = await fetch(`/api/article/${encodeURIComponent(id)}`).then((r) => r.json()).catch(() => null);
  if (delta?.repealed) return { repealed: true, message: delta.message };
  if (delta?.ok && delta.article) return delta.article;
  const bucket = String(id).slice(-2).toLowerCase();
  const lookup = await getJson(`/corpus/lookup/${bucket}.json`);
  const shard = lookup?.[id];
  if (!shard) return delta?.article || null;
  const list = await getJson(`/corpus/articles/${shard}.json`);
  return (list || []).find((article) => article.id === id) || null;
}

export async function searchCorpus(query) {
  const plan = searchPlan(query);
  const ids = new Set();
  if (plan.articleNumber) {
    const want = plan.articleNumber.toUpperCase().replace(/\s/g, "").replace(/\./g, "");
    const map = await getJson(`/corpus/numbers/${numberPrefix(want)}.json`);
    for (const hit of map?.[want] || []) ids.add(hit.id);
  }
  const manifest = await getJson("/corpus/search/manifest.json");
  const available = new Set(manifest?.files || []);
  const sets = [];
  for (const token of plan.tokens) {
    const found = new Set();
    for (const form of lookupForms(token)) {
      const file = shardNameForToken(form, available);
      if (!file) continue;
      const map = await getJson(`/corpus/search/${file}`);
      for (const id of map?.[form] || []) found.add(id);
    }
    if (found.size) sets.push(found);
  }
  sets.sort((a, b) => a.size - b.size);
  let chosen = sets[0] || new Set();
  if (sets.length > 1) {
    const intersection = [...sets[0]].filter((id) => sets.every((set) => set.has(id)));
    if (intersection.length) chosen = new Set(intersection);
  }
  for (const id of chosen) ids.add(id);
  const rankedIds = [...ids].slice(0, 800);
  const hits = [];
  for (const id of rankedIds) {
    const article = await loadArticle(id);
    if (article && !article.repealed) hits.push(article);
  }
  return rankHits(hits, plan);
}

export function legifranceUrl(article) {
  if (!article?.id) return "https://www.legifrance.gouv.fr";
  const law = article.slug && !String(article.slug).startsWith("code-") && article.slug !== "livre-des-procedures-fiscales";
  return law
    ? `https://www.legifrance.gouv.fr/loda/article_lc/${article.id}`
    : `https://www.legifrance.gouv.fr/codes/article_lc/${article.id}`;
}
