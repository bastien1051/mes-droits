import { matchSituations } from "../shared/match.js";
import { computeAll } from "../shared/deadlines.js";
import { generateLetter, letterToPdf } from "../shared/letters.js";
import { runUpdate } from "./update.js";

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(request, env, url);
      } catch (err) {
        return json({ ok: false, error: "Erreur interne", detail: String(err.message || err) }, 500);
      }
    }
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Mes Droits", { status: 200 });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runUpdate(env));
  },
};

async function handleApi(request, env, url) {
  if (url.pathname === "/api/health" || url.pathname === "/api/status") {
    return json(await health(env, request));
  }
  if (url.pathname === "/api/catalog") {
    return assetJson(env, request, "/corpus/catalog.json");
  }
  if (url.pathname === "/api/situations") {
    return assetJson(env, request, "/data/situations.json");
  }
  if (url.pathname === "/api/tribunaux") {
    const cp = (url.searchParams.get("cp") || "").trim();
    return json(await findTribunaux(env, cp));
  }
  if (url.pathname === "/api/values") {
    const cached = env.STATE ? await env.STATE.get("values:current") : null;
    if (cached) return json(JSON.parse(cached));
    return assetJson(env, request, "/data/values.json");
  }
  if (url.pathname === "/api/search") {
    return json({
      ok: true,
      clientSide: true,
      hits: [],
      message: "La recherche dans les codes se fait dans le navigateur, sur les index statiques. Le Worker ne charge pas ces index.",
    });
  }
  if (url.pathname.startsWith("/api/article/")) {
    const id = decodeURIComponent(url.pathname.slice("/api/article/".length));
    return json(await readArticle(env, request, id));
  }
  if (url.pathname === "/api/analyze" && request.method === "POST") {
    const body = await request.json();
    const catalog = await loadSituations(env, request);
    const match = matchSituations(catalog.situations || [], body.query || "", { tab: body.tab || "", limit: 5 });
    const detailed = [];
    for (const hit of match.matches) {
      const situation = catalog.situations.find((s) => s.id === hit.id);
      const articles = [];
      for (const ref of situation.articles || []) {
        const art = await readArticle(env, request, ref.id);
        articles.push(art?.ok ? art.article : { id: ref.id, num: ref.num, codeTitle: ref.codeTitle, static: true });
      }
      detailed.push({
        situation,
        articles,
        deadlines: computeAll(situation.deadlines || [], body.dates || {}),
      });
    }
    return json({
      ok: true,
      match,
      results: detailed,
      disclaimer: "Information juridique générale, pas une promesse de résultat. Un juge décide.",
    });
  }
  if (url.pathname === "/api/rediger" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    return json(await redigerCourrier(env, body));
  }
  if (url.pathname === "/api/letter" && request.method === "POST") {
    const body = await request.json();
    const catalog = await loadSituations(env, request);
    const situation = (catalog.situations || []).find((s) => s.id === body.situationId);
    if (!situation) return json({ ok: false, error: "Situation inconnue" }, 404);
    const articles = [];
    for (const ref of situation.articles || []) {
      const art = await readArticle(env, request, ref.id);
      if (art?.repealed) continue;
      if (art?.ok) articles.push(art.article);
      else articles.push({ ...ref, texte: ref.texte || ref.extrait || "" });
    }
    const letter = generateLetter(body.templateId, body.fields || {}, situation, articles);
    if (!letter.ok) return json(letter, 400);
    if (body.format === "pdf") {
      const pdf = letterToPdf(letter.text, letter.title);
      return new Response(pdf, {
        headers: {
          "content-type": "application/pdf",
          "content-disposition": "attachment; filename=\"courrier-mes-droits.pdf\"",
        },
      });
    }
    return json(letter);
  }
  return json({ ok: false, error: "Route inconnue" }, 404);
}

async function readCorpusMeta(env, request) {
  if (!env.ASSETS || !request) return null;
  try {
    const res = await env.ASSETS.fetch(new Request(new URL("/corpus/catalog.json", request.url)));
    if (!res.ok) return null;
    const cat = await res.json();
    const applied = cat.legiAppliedThrough || null;
    const m = String(applied || "").match(/LEGI_(\d{4})(\d{2})(\d{2})/);
    const appliedDate = m ? `${m[1]}-${m[2]}-${m[3]}` : (cat.generatedAt || null);
    return {
      generatedAt: cat.generatedAt || null,
      appliedThrough: applied,
      appliedDate,
      snapshot: cat.legiSnapshot || null,
      codeCount: cat.codeCount ?? null,
      lawCount: cat.lawCount ?? null,
      articleCount: cat.articleCount ?? null,
    };
  } catch {
    return null;
  }
}

async function health(env, request) {
  const last = env.STATE ? await env.STATE.get("health:last") : null;
  const lastGood = env.STATE ? await env.STATE.get("health:lastGood") : null;
  const pending = env.STATE ? await env.STATE.get("legi:pending") : null;
  const lastApplied = env.STATE ? await env.STATE.get("legi:last") : null;
  const needsRebuild = env.STATE ? await env.STATE.get("piste:needsRebuild") : null;
  const pisteConfigured = Boolean(env.PISTE_CLIENT_ID && env.PISTE_CLIENT_SECRET);
  const corpus = await readCorpusMeta(env, request);
  return {
    ok: true,
    app: "Mes Droits",
    now: new Date().toISOString(),
    corpusDate: corpus?.generatedAt || null,
    corpus,
    lastUpdate: last ? JSON.parse(last) : null,
    lastGood: lastGood ? JSON.parse(lastGood) : null,
    pisteConfigured,
    mode: pisteConfigured ? "piste" : "sans-piste",
    legiLastApplied: lastApplied,
    pendingIncrementals: pending ? JSON.parse(pending) : [],
    needsRebuild: needsRebuild ? JSON.parse(needsRebuild) : [],
    archivesParsedByCron: false,
    storage: {
      d1: Boolean(env.DB),
      kv: Boolean(env.STATE),
      r2: false,
      note: "Corpus en fichiers statiques compacts. Les écarts d'articles vont dans D1. L'état du cron est dans KV. R2 n'est pas requis.",
    },
  };
}

async function loadSituations(env, request) {
  const res = await assetJson(env, request, "/data/situations.json");
  return res.json();
}

async function assetJson(env, request, path) {
  if (!env.ASSETS) return json({ ok: false, error: "Corpus absent" }, 503);
  const url = new URL(path, request.url);
  const res = await env.ASSETS.fetch(new Request(url));
  if (!res.ok) return json({ ok: false, error: "Fichier absent", path }, 404);
  return new Response(res.body, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300" } });
}

async function readArticle(env, request, id) {
  if (env.DB) {
    const row = await env.DB.prepare("SELECT payload, etat FROM article_delta WHERE id=?").bind(id).first();
    if (row) {
      if (row.etat && row.etat !== "VIGUEUR" && row.etat !== "ABROGE_DIFF") {
        return { ok: false, repealed: true, id, message: "Cet article n'est plus en vigueur dans la dernière mise à jour officielle." };
      }
      const payload = JSON.parse(row.payload);
      return { ok: true, article: payload, source: "PISTE" };
    }
  }
  return { ok: false, static: true, id, message: "Article servi par le corpus statique." };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}


const AI_MODELS = ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/mistralai/mistral-small-3.1-24b-instruct"];

async function redigerCourrier(env, body) {
  const faits = String(body.faits || "").slice(0, 4000).trim();
  const demande = String(body.demande || "").slice(0, 1500).trim();
  if (!faits) return { ok: false, error: "Aucun fait fourni." };
  if (!env.AI) return { ok: false, error: "Rédaction automatique indisponible." };
  const system = `Tu es un juriste français qui rédige des courriers officiels pour des particuliers.
On te donne le récit brut d'une personne (souvent mal écrit, avec des fautes) et le type de courrier.
Tu rédiges, à la première personne, dans un français soutenu, clair, sans aucune faute :
1. OBJET : un objet de courrier court et précis (sans le mot "Objet").
2. EXPOSE : l'exposé des faits en 1 à 3 paragraphes, chronologique, factuel, poli mais ferme.
3. DEMANDE : ce que la personne demande au destinataire, en une ou deux phrases précises.
Le courrier est adressé directement au destinataire : écris-lui en le vouvoyant (« vous m'avez demandé… », « je vous demande… »), jamais « mon employeur » ni « le destinataire » à la troisième personne.
Règles strictes : n'invente AUCUN fait, accord ou promesse, date, montant, nom ou lieu absent du récit. Si une date ou un montant manque, écris [date] ou [montant] à compléter. Ne cite AUCUN article de loi ni texte juridique (ils sont ajoutés automatiquement après). Pas de formule d'appel ni de politesse finale. Ne recopie jamais les phrases du récit telles quelles : reformule-les.
Réponds uniquement dans ce format exact :
OBJET: ...
EXPOSE: ...
DEMANDE: ...`;
  const user = `Type de courrier : ${String(body.template || "courrier").slice(0, 80)}
Situation juridique : ${String(body.situation || "").slice(0, 300)}
Rappel du droit (pour le ton, ne pas citer d'article) : ${String(body.rights || "").slice(0, 900)}
Récit brut de la personne : ${faits}
${demande ? `Ce que la personne veut obtenir (brut) : ${demande}` : ""}`;
  for (const model of AI_MODELS) {
    try {
      const out = await env.AI.run(model, {
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        max_tokens: 1100,
        temperature: 0.2,
      });
      const text = String(out?.response ?? out?.result?.response ?? "").trim();
      const objet = (text.match(/OBJET\s*:\s*([\s\S]*?)(?:\n\s*EXPOSE\s*:|$)/i) || [])[1]?.trim();
      const expose = (text.match(/EXPOSE\s*:\s*([\s\S]*?)(?:\n\s*DEMANDE\s*:|$)/i) || [])[1]?.trim();
      const dem = (text.match(/DEMANDE\s*:\s*([\s\S]*)$/i) || [])[1]?.trim();
      if (expose && expose.length > 40) {
        return { ok: true, objet: clean(objet), expose: clean(expose), demande: clean(dem), model };
      }
    } catch (err) {
      // essaie le modèle suivant
    }
  }
  return { ok: false, error: "La rédaction automatique n'a pas répondu." };
}

function clean(value) {
  return String(value || "").replace(/\*\*/g, "").replace(/^["«\s]+|["»\s]+$/g, "").trim();
}


async function findTribunaux(env, cp) {
  if (!/^\d{5}$/.test(cp)) {
    return { ok: false, error: "Indiquez un code postal français à 5 chiffres (ex. : 10300)." };
  }
  const cacheKey = `tribunaux:v1:${cp}`;
  if (env.STATE) {
    const cached = await env.STATE.get(cacheKey);
    if (cached) {
      try { return { ...JSON.parse(cached), cached: true }; } catch {}
    }
  }
  const geoRes = await fetch(`https://geo.api.gouv.fr/communes?codePostal=${cp}&fields=nom,code,codeDepartement`);
  if (!geoRes.ok) return { ok: false, error: "Impossible d'interroger l'annuaire des communes." };
  const communes = await geoRes.json();
  if (!Array.isArray(communes) || !communes.length) {
    return { ok: false, error: `Aucune commune trouvée pour le code postal ${cp}.` };
  }
  const mainCommune = communes[0];
  const dept = mainCommune.codeDepartement || cp.slice(0, 2);
  const base = "https://api-lannuaire.service-public.fr/api/explore/v2.1/catalog/datasets/api-lannuaire-administration/records";
  const q1 = `where=${encodeURIComponent(`pivot like "${mainCommune.code}"`)}&limit=30`;
  const q2 = `where=${encodeURIComponent(`startswith(code_insee_commune,"${dept}") AND (pivot like "tgi" OR pivot like "prudhommes" OR pivot like "tribunal_commerce" OR pivot like "cdad" OR pivot like "point_justice")`)}&limit=30`;

  const [r1, r2] = await Promise.all([
    fetch(`${base}?${q1}`).then((r) => (r.ok ? r.json() : { results: [] })).catch(() => ({ results: [] })),
    fetch(`${base}?${q2}`).then((r) => (r.ok ? r.json() : { results: [] })).catch(() => ({ results: [] })),
  ]);

  const seen = new Set();
  const courts = [];
  const parseField = (raw) => {
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    try { return JSON.parse(raw); } catch { return []; }
  };
  const classify = (pivots, nom) => {
    const types = pivots.map((p) => p.type_service_local || "");
    if (types.includes("prudhommes")) return { order: 1, categorie: "Conseil de prud'hommes (travail)" };
    if (types.includes("tgi") || types.includes("ti")) return { order: 2, categorie: "Tribunal judiciaire (civil, logement, famille)" };
    if (types.includes("tribunal_commerce")) return { order: 3, categorie: "Tribunal de commerce" };
    if (types.includes("cdad") || types.includes("point_justice")) return { order: 4, categorie: "Point-justice / Accès au droit & conciliateur (gratuit)" };
    if (types.includes("cour_appel")) return { order: 5, categorie: "Cour d'appel" };
    return null;
  };

  for (const row of [...(r1.results || []), ...(r2.results || [])]) {
    if (!row || !row.nom || seen.has(row.id || row.nom)) continue;
    const pivots = parseField(row.pivot);
    const cls = classify(pivots, row.nom);
    if (!cls) continue;
    seen.add(row.id || row.nom);
    const adresses = parseField(row.adresse);
    const a0 = adresses[0] || {};
    const adresse = [a0.numero_voie, a0.complement1, a0.code_postal, a0.nom_commune].filter(Boolean).join(" ").trim();
    const tels = parseField(row.telephone);
    const telephone = tels[0]?.valeur || "";
    const sites = parseField(row.site_internet);
    const site = sites[0]?.valeur || "";
    courts.push({ order: cls.order, categorie: cls.categorie, nom: row.nom, adresse, telephone, site: site || row.url_service_public || "", annuaireUrl: row.url_service_public || "" });
  }
  courts.sort((a, b) => a.order - b.order || a.nom.localeCompare(b.nom, "fr"));
  // Keep at most 2 per category so the list stays clear on mobile
  const perCat = new Map();
  const filtered = [];
  for (const c of courts) {
    const n = perCat.get(c.categorie) || 0;
    if (n >= 2) continue;
    perCat.set(c.categorie, n + 1);
    filtered.push({ categorie: c.categorie, nom: c.nom, adresse: c.adresse, telephone: c.telephone, site: c.site, annuaireUrl: c.annuaireUrl });
  }
  const payload = {
    ok: true,
    cp,
    departement: dept,
    communes: communes.map((c) => c.nom),
    tribunaux: filtered,
    source: "Annuaire de l'administration (api-lannuaire.service-public.fr) et geo.api.gouv.fr",
  };
  if (env.STATE) {
    await env.STATE.put(cacheKey, JSON.stringify(payload), { expirationTtl: 604800 }).catch(() => {});
  }
  return payload;
}
