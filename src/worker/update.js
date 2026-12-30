/**
 * Lightweight official update for the Workers free plan.
 * One cron run does one small step. It never downloads or parses a LEGI archive.
 * Waiting on fetch, KV or D1 does not count as CPU; parsing a large body does.
 */

const LEGI_INDEX = "https://echanges.dila.gouv.fr/OPENDATA/LEGI/";
const PISTE_TOKEN = "https://oauth.piste.gouv.fr/api/oauth/token";
const PISTE_API = "https://api.piste.gouv.fr/dila/legifrance/lf-engine-app";
const SP_FICHES = [
  { id: "F2300", key: "smic" },
  { id: "F18074", key: "aideJuridictionnelle" },
  { id: "F20688", key: "interetLegal" },
  { id: "F783", key: "interetLegalCalcul" },
];
const MAX_INDEX_BYTES = 80_000;
const MAX_TOC_CHARS = 180_000;
const ARTICLES_PER_RUN = 4;

export function parseLegiIndex(html) {
  const names = [...String(html).matchAll(/LEGI_(\d{8}-\d+)\.tar\.gz/g)].map((m) => m[1]);
  return [...new Set(names)].sort();
}

export function newerThan(names, lastApplied) {
  if (!lastApplied) return names;
  return names.filter((n) => n > lastApplied);
}

export function articleIsCurrent(art, today = new Date().toISOString().slice(0, 10)) {
  if (!art) return false;
  if (art.etat !== "VIGUEUR" && art.etat !== "ABROGE_DIFF") return false;
  if (art.dateDebut && art.dateDebut > today) return false;
  if (art.dateFin && !String(art.dateFin).startsWith("2999") && art.dateFin <= today) return false;
  return true;
}

export function isoDate(value) {
  if (value == null || value === "") return "";
  if (typeof value === "number" || /^\d{11,}$/.test(String(value))) {
    const ms = Number(value);
    if (!Number.isFinite(ms)) return "";
    return new Date(ms).toISOString().slice(0, 10);
  }
  const m = String(value).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}

export function articleFromPiste(payload) {
  const article = payload?.article || payload;
  if (!article || !article.id) return null;
  const texte = String(article.texte || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .trim();
  const titles = article.context?.titresTM || article.textTitles || [];
  const firstTitle = Array.isArray(titles) ? titles[0] : titles;
  const codeTitle = typeof firstTitle === "string" ? firstTitle : (firstTitle?.titre || article.textTitle || "");
  return {
    id: article.id,
    num: article.num || "",
    etat: article.etat || "",
    dateDebut: isoDate(article.dateDebut),
    dateFin: isoDate(article.dateFin) || "2999-01-01",
    codeTitle,
    textId: article.cid || article.textId || "",
    texte,
    nota: article.nota || "",
  };
}

export function extractServicePublicValues(xml, key) {
  const text = String(xml).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const modified = (String(xml).match(/modified ([0-9-]+)/) || [])[1] || "";
  const title = (String(xml).match(/<dc:title>([^<]+)<\/dc:title>/) || [])[1] || "";
  const amounts = [...text.matchAll(/(\d[\d\s]*,\d{2}|\d[\d\s]{2,})\s*€/g)].map((m) => m[1].replace(/\s/g, " ").trim() + " €");
  return {
    key,
    title,
    modified,
    amounts: amounts.slice(0, 12),
    excerpt: text.slice(0, 500),
    source: "Service-Public.gouv.fr / DILA, flux 3.5",
  };
}

export function extractTocArticleIds(raw, sinceDate) {
  const text = String(raw || "");
  const ids = [];
  const seen = new Set();
  const re = /LEGIARTI\d+/g;
  let match;
  while ((match = re.exec(text))) {
    const id = match[0];
    if (seen.has(id)) continue;
    const window = text.slice(match.index, match.index + 280);
    const debut = isoDate((window.match(/"dateDebut"\s*:\s*"?([^",}]+)"?/) || [])[1] || "");
    if (sinceDate && debut && debut < sinceDate) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

async function kvGet(env, key) {
  return env.STATE ? env.STATE.get(key) : null;
}

async function kvPut(env, key, value) {
  if (env.STATE) await env.STATE.put(key, value);
}

async function readJsonAsset(env, path) {
  if (!env.ASSETS) return null;
  const res = await env.ASSETS.fetch(new Request(`https://assets.local${path}`));
  if (!res.ok) return null;
  const text = await res.text();
  if (text.length > 120_000) return null;
  return JSON.parse(text);
}

async function pisteToken(env, fetchImpl) {
  const cached = await kvGet(env, "piste:token");
  if (cached) {
    const parsed = JSON.parse(cached);
    if (parsed.token && parsed.exp > Date.now() + 60_000) return parsed.token;
  }
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: env.PISTE_CLIENT_ID,
    client_secret: env.PISTE_CLIENT_SECRET,
    scope: "openid",
  });
  const res = await fetchImpl(PISTE_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error(`PISTE token HTTP ${res.status}`);
  const json = await res.json();
  if (!json.access_token) throw new Error("PISTE token absent");
  const exp = Date.now() + Math.max(60, Number(json.expires_in) || 3600) * 1000;
  await kvPut(env, "piste:token", JSON.stringify({ token: json.access_token, exp }));
  return json.access_token;
}

async function pistePost(fetchImpl, token, path, payload) {
  const res = await fetchImpl(`${PISTE_API}${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

async function enqueue(env, ids, reason) {
  if (!env.DB || !ids.length) return 0;
  let written = 0;
  for (const id of ids) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO update_queue(id, text_id, reason, queued_at) VALUES (?, ?, ?, ?)",
    ).bind(id, "", reason, new Date().toISOString()).run();
    written++;
  }
  return written;
}

async function writeOverlay(env, article, repealed) {
  if (!env.DB) return;
  const etat = repealed ? "SUPPRIME" : article.etat;
  await env.DB.prepare(
    `INSERT OR REPLACE INTO article_delta(id, text_id, num, etat, date_debut, payload, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    article.id,
    article.textId || "",
    article.num || "",
    etat,
    article.dateDebut || "",
    JSON.stringify(repealed ? { id: article.id, etat: "SUPPRIME" } : article),
    new Date().toISOString(),
  ).run();
}

async function stepIndex(env, fetchImpl, status) {
  const res = await fetchImpl(LEGI_INDEX);
  if (!res.ok) throw new Error(`Index LEGI HTTP ${res.status}`);
  const html = await res.text();
  if (html.length > MAX_INDEX_BYTES) throw new Error("Index LEGI trop volumineux pour le cron");
  const names = parseLegiIndex(html);
  let last = await kvGet(env, "legi:last");
  if (!last) {
    const catalog = await readJsonAsset(env, "/corpus/catalog.json");
    const stamp = String(catalog?.legiAppliedThrough || "").replace(/^LEGI_/, "").replace(/\.tar\.gz$/, "");
    if (stamp) {
      last = stamp;
      await kvPut(env, "legi:last", stamp);
    }
  }
  const pending = newerThan(names, last);
  await kvPut(env, "legi:pending", JSON.stringify(pending));
  status.legi.latest = names[names.length - 1] || null;
  status.legi.lastApplied = last;
  status.legi.pending = pending;
  status.legi.ok = true;
  status.legi.message = pending.length
    ? `${pending.length} incrément(s) LEGI repéré(s) dans l'index. Aucune archive n'est ouverte.`
    : "Aucun incrément nouveau.";
}

async function stepValues(env, fetchImpl, status) {
  const index = Number((await kvGet(env, "sp:index")) || "0") % SP_FICHES.length;
  const fiche = SP_FICHES[index];
  const url = `https://lecomarquage.service-public.gouv.fr/vdd/3.5/part/xml/${fiche.id}.xml`;
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`${fiche.id} HTTP ${res.status}`);
  const xml = await res.text();
  if (xml.length > 200_000) throw new Error(`${fiche.id} trop volumineuse`);
  const previous = JSON.parse((await kvGet(env, "values:current")) || "null") || { items: {} };
  const items = previous.items || previous.values || {};
  items[fiche.key] = {
    ...extractServicePublicValues(xml, fiche.key),
    ok: true,
    fiche: fiche.id,
    url: `https://www.service-public.gouv.fr/particuliers/vosdroits/${fiche.id}`,
  };
  await kvPut(env, "values:current", JSON.stringify({
    updatedAt: new Date().toISOString(),
    source: "Service-Public.gouv.fr / DILA",
    items,
  }));
  await kvPut(env, "sp:index", String((index + 1) % SP_FICHES.length));
  status.servicePublic.ok = true;
  status.servicePublic.fiche = fiche.id;
}

async function stepWatch(env, status) {
  const pending = JSON.parse((await kvGet(env, "legi:pending")) || "[]");
  if (!pending.length) {
    status.legi.ok = true;
    status.legi.message = "File d'articles cités : rien à faire.";
    return;
  }
  const watch = await readJsonAsset(env, "/data/watch-articles.json");
  const ids = watch?.ids || [];
  const cursor = Number((await kvGet(env, "watch:cursor")) || "0");
  const slice = ids.slice(cursor, cursor + 12);
  await enqueue(env, slice, `incremental:${pending[0]}`);
  const next = cursor + slice.length;
  if (next >= ids.length) {
    await kvPut(env, "watch:cursor", "0");
    await kvPut(env, "watch:done", pending[0]);
  } else {
    await kvPut(env, "watch:cursor", String(next));
  }
  status.legi.ok = true;
  status.legi.enqueued = slice.length;
}

async function stepFetch(env, fetchImpl, status) {
  if (!env.DB) throw new Error("D1 absent");
  const rows = await env.DB.prepare("SELECT id FROM update_queue ORDER BY queued_at LIMIT ?").bind(ARTICLES_PER_RUN).all();
  const ids = (rows.results || []).map((row) => row.id);
  if (!ids.length) {
    status.legi.ok = true;
    status.legi.fetched = 0;
    return;
  }
  const token = await pisteToken(env, fetchImpl);
  let fetched = 0;
  for (const id of ids) {
    const res = await pistePost(fetchImpl, token, "/consult/getArticle", { id });
    if (res.status === 404) {
      await writeOverlay(env, { id }, true);
    } else if (!res.ok) {
      throw new Error(`getArticle ${id} HTTP ${res.status}`);
    } else {
      if (res.text.length > 200_000) throw new Error(`getArticle ${id} trop volumineux`);
      const article = articleFromPiste(JSON.parse(res.text));
      if (!article) throw new Error(`getArticle ${id} sans article`);
      await writeOverlay(env, article, !articleIsCurrent(article));
    }
    await env.DB.prepare("DELETE FROM update_queue WHERE id=?").bind(id).run();
    fetched++;
  }
  status.legi.ok = true;
  status.legi.fetched = fetched;
}

async function stepCodes(env, fetchImpl, status) {
  const token = await pisteToken(env, fetchImpl);
  const res = await pistePost(fetchImpl, token, "/list/code", { pageNumber: 1, pageSize: 100, sort: "TITLE_ASC" });
  if (!res.ok) throw new Error(`list/code HTTP ${res.status}`);
  if (res.text.length > 200_000) throw new Error("list/code trop volumineux");
  const json = JSON.parse(res.text);
  const since = String((await kvGet(env, "legi:last")) || "").slice(0, 8);
  const sinceDate = since ? `${since.slice(0, 4)}-${since.slice(4, 6)}-${since.slice(6, 8)}` : "";
  const changed = [];
  for (const row of json.results || []) {
    const updated = isoDate(row.lastUpdate);
    if (!sinceDate || !updated || updated >= sinceDate) {
      changed.push({ id: row.cid || row.id, title: row.titre || "", nature: "CODE", lastUpdate: updated });
    }
  }
  await kvPut(env, "piste:changed", JSON.stringify(changed.slice(0, 80)));
  await kvPut(env, "piste:changedCursor", "0");
  const pending = JSON.parse((await kvGet(env, "legi:pending")) || "[]");
  if (pending[0]) await kvPut(env, "piste:codesChecked", pending[0]);
  status.legi.ok = true;
  status.legi.changedTexts = changed.length;
}

async function stepToc(env, fetchImpl, status) {
  const changed = JSON.parse((await kvGet(env, "piste:changed")) || "[]");
  const cursor = Number((await kvGet(env, "piste:changedCursor")) || "0");
  const text = changed[cursor];
  if (!text) {
    status.legi.ok = true;
    status.legi.message = "Aucun sommaire restant.";
    return;
  }
  const token = await pisteToken(env, fetchImpl);
  const today = new Date().toISOString().slice(0, 10);
  const res = await pistePost(fetchImpl, token, "/consult/legi/tableMatieres", {
    textId: text.id,
    date: today,
    nature: text.nature || "CODE",
  });
  if (!res.ok) throw new Error(`tableMatieres HTTP ${res.status}`);
  if (res.text.length > MAX_TOC_CHARS) {
    const flagged = JSON.parse((await kvGet(env, "piste:needsRebuild")) || "[]");
    if (!flagged.includes(text.id)) flagged.push(text.id);
    await kvPut(env, "piste:needsRebuild", JSON.stringify(flagged));
    status.legi.needsRebuild = flagged;
    status.legi.message = `Sommaire trop volumineux pour le cron : ${text.title || text.id}. Le corpus statique reste la version bonne.`;
  } else {
    const since = String((await kvGet(env, "legi:last")) || "");
    const sinceDate = since ? `${since.slice(0, 4)}-${since.slice(4, 6)}-${since.slice(6, 8)}` : "";
    const ids = extractTocArticleIds(res.text, sinceDate).slice(0, 20);
    await enqueue(env, ids, `toc:${text.id}`);
    status.legi.enqueued = ids.length;
  }
  await kvPut(env, "piste:changedCursor", String(cursor + 1));
  status.legi.ok = true;
}

async function maybeAdvance(env, status) {
  const pending = JSON.parse((await kvGet(env, "legi:pending")) || "[]");
  if (!pending.length || !env.PISTE_CLIENT_ID) return;
  const watchDone = await kvGet(env, "watch:done");
  const changed = JSON.parse((await kvGet(env, "piste:changed")) || "[]");
  const cursor = Number((await kvGet(env, "piste:changedCursor")) || "0");
  const codesChecked = await kvGet(env, "piste:codesChecked");
  let queued = 0;
  if (env.DB) {
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM update_queue").first();
    queued = Number(row?.n || 0);
  }
  status.queue = queued;
  if (watchDone === pending[0] && codesChecked === pending[0] && cursor >= changed.length && queued === 0) {
    await kvPut(env, "legi:last", pending[0]);
    await kvPut(env, "legi:pending", JSON.stringify(pending.slice(1)));
    await kvPut(env, "watch:done", "");
    await kvPut(env, "piste:changed", "[]");
    status.legi.applied = pending[0];
  }
}

function nextStep(piste, pendingCount, step) {
  const base = ["index", "values"];
  const full = piste && pendingCount ? ["index", "values", "watch", "codes", "toc", "fetch"] : base;
  const index = Math.max(0, full.indexOf(step));
  return full[(index + 1) % full.length];
}

export async function runUpdate(env, { fetchImpl = fetch } = {}) {
  const piste = Boolean(env.PISTE_CLIENT_ID && env.PISTE_CLIENT_SECRET);
  const pendingBefore = JSON.parse((await kvGet(env, "legi:pending")) || "[]");
  const step = (await kvGet(env, "update:step")) || "index";
  const status = {
    startedAt: new Date().toISOString(),
    step,
    pisteConfigured: piste,
    mode: piste ? "piste" : "sans-piste",
    legi: { ok: false, archivesParsed: false },
    servicePublic: { ok: true, skipped: step !== "values" },
    keptLastGood: true,
  };
  try {
    if (step === "index") await stepIndex(env, fetchImpl, status);
    else if (step === "values") await stepValues(env, fetchImpl, status);
    else if (step === "watch" && piste) await stepWatch(env, status);
    else if (step === "codes" && piste) await stepCodes(env, fetchImpl, status);
    else if (step === "toc" && piste) await stepToc(env, fetchImpl, status);
    else if (step === "fetch" && piste) await stepFetch(env, fetchImpl, status);
    else {
      status.legi.ok = true;
      status.legi.message = piste
        ? "Étape ignorée."
        : "Sans identifiants PISTE, le cron ne met pas à jour le texte des articles. Le corpus statique reste la version bonne.";
    }
    if (step === "values") status.legi.ok = true;
    if (step !== "values") status.servicePublic.ok = true;
    await maybeAdvance(env, status);
    status.keptLastGood = !status.legi.applied;
    status.ok = true;
  } catch (err) {
    status.ok = false;
    status.error = String(err && err.message ? err.message : err);
    if (step === "values") status.servicePublic = { ok: false, error: status.error };
    else status.legi = { ...status.legi, ok: false, error: status.error, archivesParsed: false };
    status.keptLastGood = true;
  }
  const pendingAfter = JSON.parse((await kvGet(env, "legi:pending")) || JSON.stringify(pendingBefore));
  await kvPut(env, "update:step", nextStep(piste, pendingAfter.length, step));
  status.pending = pendingAfter;
  status.finishedAt = new Date().toISOString();
  if (!piste && pendingAfter.length) {
    status.legi.waitingForPiste = true;
    status.note = "Des incréments LEGI sont publiés. Sans PISTE_CLIENT_ID et PISTE_CLIENT_SECRET, leurs articles ne sont pas téléchargés. La dernière version bonne est conservée.";
  }
  if (env.STATE) {
    await env.STATE.put("health:last", JSON.stringify(status));
    if (status.ok) await env.STATE.put("health:lastGood", JSON.stringify(status));
  }
  return status;
}
