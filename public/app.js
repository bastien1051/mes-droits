import { calcIndemniteLicenciement, calcInteretLegal } from "./shared/calculators.js";
import { matchSituations } from "/shared/match.js";
import { computeAll } from "/shared/deadlines.js";
import { generateLetter, letterToPdf, listTemplates } from "/shared/letters.js";
import { escapeHtml } from "/shared/text.js";
import { loadArticle, searchCorpus, legifranceUrl } from "/corpus.js";

const state = {
  situations: [],
  tabs: [],
  catalog: null,
  view: "home",
  tab: "",
  current: null,
  letter: null,
};

const $ = (id) => document.getElementById(id);

async function boot() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  const [sit, catalog] = await Promise.all([
    fetch("/data/situations.json").then((r) => r.json()),
    fetch("/corpus/catalog.json").then((r) => r.json()).catch(() => null),
  ]);
  state.situations = sit.situations || [];
  state.tabs = sit.tabs || [];
  state.catalog = catalog;
  updateCorpusFooter();
  renderHome();
  refreshStatus();
  document.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => navigate(btn.dataset.nav));
  });
  $("statusBtn").addEventListener("click", () => navigate("help"));
}

async function navigate(view) {
  state.view = view;
  document.querySelectorAll(".view").forEach((el) => el.classList.add("hidden"));
  document.querySelectorAll("[data-nav]").forEach((btn) => btn.classList.toggle("active", btn.dataset.nav === view || (view === "result" && btn.dataset.nav === "home")));
  if (view === "home") { $("view-home").classList.remove("hidden"); renderHome(); }
  if (view === "codes") { $("view-codes").classList.remove("hidden"); await renderCodes(); }
  if (view === "tools") { $("view-tools").classList.remove("hidden"); await renderTools(); }
  if (view === "dossier") { $("view-dossier").classList.remove("hidden"); await renderDossier(); }
  if (view === "help") { $("view-help").classList.remove("hidden"); await renderHelp(); }
  if (view === "result") $("view-result").classList.remove("hidden");
  if (view === "letter") $("view-letter").classList.remove("hidden");
  if (view === "article") $("view-article").classList.remove("hidden");
  window.scrollTo(0, 0);
}

function domainIcon(id) {
  const paths = {
    justice: '<path d="M12 3v18M5 7h14M7 7l-3 6h6L7 7zm10 0-3 6h6l-3-6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    logement: '<path d="M4 11.5 12 4l8 7.5V20H4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 20v-6h4v6" fill="none" stroke="currentColor" stroke-width="1.8"/>',
    banque: '<rect x="3" y="7" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3 11h18M7 15h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    chomage: '<circle cx="12" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5 19c1.2-3.2 3.4-5 7-5s5.8 1.8 7 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    achats: '<path d="M5 7h14l-1.2 11H6.2L5 7z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 7a3 3 0 0 1 6 0" fill="none" stroke="currentColor" stroke-width="1.8"/>',
    travail: '<rect x="3" y="8" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 8V6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" fill="none" stroke="currentColor" stroke-width="1.8"/>',
    famille: '<circle cx="9" cy="8" r="2.4" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="16" cy="9" r="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4.5 19c.8-3 2.6-4.5 4.5-4.5S12.7 16 13.5 19M13 19c.5-2.2 1.8-3.4 3.2-3.4 1.6 0 2.8 1.2 3.3 3.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    impots: '<path d="M6 4h9l3 3v13H6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 11h6M9 15h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    sante: '<path d="M12 20s-7-4.4-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 4.6-7 9-7 9z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    administration: '<path d="M4 20V9l8-5 8 5v11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 20v-6h6v6" fill="none" stroke="currentColor" stroke-width="1.8"/>',
    assurance: '<path d="M12 3 5 6v6c0 4.2 2.8 7.2 7 9 4.2-1.8 7-4.8 7-9V6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    voisinage: '<path d="M3 20V10l5-4 5 4v10M13 20V11l4-3 4 3v9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    energie: '<path d="M13 3 6 13h6l-1 8 7-10h-6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    transport: '<rect x="4" y="5" width="16" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4 12h16M8 19v-3M16 19v-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    penal: '<path d="M12 3v4M8 7h8l1 13H7z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 12h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  };
  return `<span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24">${paths[id] || paths.justice}</svg></span>`;
}

function renderHome() {
  const tabs = state.tabs.map((tab) => `
    <button type="button" class="tab" data-tab="${tab.id}">
      ${domainIcon(tab.id)}
      <strong>${escapeHtml(tab.label)}</strong>
      <small>${escapeHtml(tab.blurb)}</small>
    </button>`).join("");
  $("view-home").innerHTML = `
    <h1>Expliquez votre problème</h1>
    <p class="lead">Écrivez avec vos mots. L'application cherche la situation et les articles officiels. Elle n'invente aucun texte de loi.</p>
    <div class="hero">
      <p class="eyebrow">Votre récit suffit</p>
      <label for="query">Ce qui se passe, avec vos mots</label>
      <textarea id="query" placeholder="Exemple : mon propriétaire ne me rend pas la caution depuis deux mois"></textarea>
      <div class="row" style="margin-top:10px">
        <button type="button" class="secondary" id="voiceBtn">Parler</button>
        <button type="button" class="primary" id="analyzeBtn">Voir mes droits</button>
      </div>
      <p class="meta" id="voiceHint">La dictée fonctionne si le téléphone l'autorise.</p>
    </div>
    <h2>Ou choisissez un domaine</h2>
    <div class="tabs">${tabs}</div>
    <div id="tabList"></div>
  `;
  $("analyzeBtn").onclick = () => analyze($("query").value, "");
  $("voiceBtn").onclick = startVoice;
  $("view-home").querySelectorAll(".tab").forEach((btn) => {
    btn.onclick = () => showTab(btn.dataset.tab);
  });
}

function showTab(tab) {
  state.tab = tab;
  const items = state.situations.filter((s) => s.tab === tab);
  $("view-result").innerHTML = `
    <button type="button" class="secondary" id="backHome">← Retour aux domaines</button>
    <div class="card list">
      <p class="chip">${escapeHtml(labelOf(tab))}</p>
      <h1>${escapeHtml(labelOf(tab))} : choisissez votre situation</h1>
      ${items.map((s) => `<button type="button" data-id="${s.id}">${escapeHtml(s.title)}</button>`).join("")}
    </div>`;
  navigate("result");
  $("backHome").onclick = () => navigate("home");
  const goKali = $("goKaliBtn"); if (goKali) goKali.onclick = async () => { await navigate("codes"); await openKaliBrowser(); };
  $("view-result").querySelectorAll("button[data-id]").forEach((btn) => {
    btn.onclick = () => openSituation(btn.dataset.id);
  });
}

function labelOf(tab) {
  return state.tabs.find((t) => t.id === tab)?.label || tab;
}

async function analyze(query, tab) {
  const match = matchSituations(state.situations, query, { tab, limit: 5 });
  if (!match.matches.length) {
    $("view-result").innerHTML = `
      <button type="button" class="secondary" id="backHome">Retour</button>
      <div class="card warn">
        <h1>Je n'ai pas trouvé de fiche sûre</h1>
        <p>Reformulez avec des mots simples, ou choisissez un domaine. Je n'invente pas d'article.</p>
        <p>Aide gratuite : point-justice, conciliateur de justice, Défenseur des droits.</p>
      </div>`;
    navigate("result");
    $("backHome").onclick = () => navigate("home");
    return;
  }
  if (match.matches.length === 1 || match.confident) {
    const best = match.matches[0].score;
    const others = match.matches.slice(1).filter((m) => m.score >= best * 0.6);
    await openSituation(match.matches[0].id, query);
    if (others.length) showOtherProblems(others, query);
    return;
  }
  $("view-result").innerHTML = `
    <button type="button" class="secondary" id="backHome">Retour</button>
    <h1>Plusieurs situations possibles</h1>
    <div class="list">${match.matches.map((m) => `<button type="button" data-id="${m.id}">${escapeHtml(m.title)}</button>`).join("")}</div>`;
  navigate("result");
  $("backHome").onclick = () => navigate("home");
  $("view-result").querySelectorAll("button[data-id]").forEach((btn) => {
    btn.onclick = () => openSituation(btn.dataset.id, query);
  });
}

function showOtherProblems(others, query) {
  const h1 = document.querySelector("#view-result h1");
  if (!h1) return;
  h1.insertAdjacentHTML("afterend", `<div class="card" id="otherProblems" style="border-left:4px solid var(--coral, #ff6b5b)">
    <strong>Votre message parle aussi d'un autre problème :</strong>
    ${others.map((m) => `<button type="button" class="secondary" data-other="${m.id}" style="width:100%;margin-top:8px;text-align:left">${escapeHtml(m.title)} →</button>`).join("")}
  </div>`);
  document.querySelectorAll("#otherProblems button[data-other]").forEach((btn) => {
    btn.onclick = () => openSituation(btn.dataset.other, query);
  });
}

async function openSituation(id, query = "") {
  const situation = state.situations.find((s) => s.id === id);
  if (!situation) return;
  state.current = situation;
  const articles = [];
  for (const ref of situation.articles || []) {
    const art = await loadArticle(ref.id);
    if (art && !art.repealed) articles.push({ ...ref, ...art });
  }
  const deadlineHtml = (situation.deadlines || []).length
    ? `<div class="card"><h2>Délais</h2>
        <label for="eventDate">Date du fait ou de la décision</label>
        <input id="eventDate" type="date">
        <div id="deadlineOut" class="meta">Indiquez la date pour calculer le délai.</div>
      </div>`
    : "";
  $("view-result").innerHTML = `
    <button type="button" class="secondary" id="backHome">Retour</button>
    <p class="chip">${escapeHtml(labelOf(situation.tab))}</p>
    <h1>${escapeHtml(situation.title)}</h1>
    <p>${escapeHtml(situation.summary)}</p>
    ${situation.urgency ? `<div class="card urgent"><strong>Urgent.</strong> ${escapeHtml(situation.urgency)}</div>` : ""}
    ${situation.verified ? "" : `<div class="card warn">${escapeHtml(situation.honestGap || "Aucun article vérifié.")}</div>`}
    <div class="card"><h2>Vos droits, en clair</h2><p>${escapeHtml(situation.rights)}</p><p>${escapeHtml(situation.otherParty)}</p></div>
    <div class="card"><h2>Que faire, étape par étape</h2><ol class="steps">${situation.strategy.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ol></div>
    <div class="card"><h2>Tribunal, avocat, frais</h2>
      <p><strong>Où aller :</strong> ${escapeHtml(situation.court)}</p>
      <p><strong>Avocat :</strong> ${situation.lawyer?.mandatory ? "Oui, en principe obligatoire. " : "Pas toujours obligatoire. "}${escapeHtml(situation.lawyer?.note || "")}</p>
      <p><strong>Frais :</strong> ${escapeHtml(situation.costs)}</p>
    </div>
    ${deadlineHtml}
    <div class="card"><h2>Articles officiels</h2>
      ${articles.length ? articles.map(articleBlock).join("") : "<p>Aucun article vérifié n'est affiché.</p>"}
    </div>
    <div class="card"><h2>Aide gratuite</h2><ul>${situation.help.map((h) => `<li>${escapeHtml(h)}</li>`).join("")}</ul>
      ${(situation.fiches || []).map((f) => `<p><a href="https://www.service-public.gouv.fr/particuliers/vosdroits/${f}" rel="noopener">Fiche Service-Public ${escapeHtml(f)}</a></p>`).join("")}
      ${(situation.cerfa || []).map((c) => `<p>Formulaire : ${escapeHtml(c.name)}. ${escapeHtml(c.hint)}</p>`).join("")}
    </div>
    <div class="card">
      <h2>Préparer un courrier</h2>
      <label for="template">Modèle</label>
      <select id="template">${(situation.letters || []).map((id) => `<option value="${id}">${escapeHtml(templateLabel(id))}</option>`).join("")}</select>
      <button type="button" class="primary" id="makeLetter" style="margin-top:10px">Rédiger la lettre</button>
      <button type="button" class="secondary" id="addDossier" style="margin-top:8px;width:100%">Ajouter à mon dossier</button>
    </div>
  `;
  navigate("result");
  $("backHome").onclick = () => navigate("home");
  $("view-result").querySelectorAll("button[data-article]").forEach((btn) => {
    btn.onclick = async () => {
      const scrollY = window.scrollY;
      await showArticle(btn.dataset.article);
      $("backCodes2").onclick = async () => {
        await navigate("result");
        window.scrollTo(0, scrollY);
      };
    };
  });
  $("makeLetter").onclick = () => renderLetterForm(situation, articles, (query || "").trim());
  $("addDossier").onclick = () => addSituationToDossier(situation, articles);
  const dateInput = $("eventDate");
  if (dateInput) {
    dateInput.onchange = () => {
      const rows = computeAll(situation.deadlines, { event: dateInput.value });
      $("deadlineOut").innerHTML = rows.map(({ result }) => {
        if (!result.ok) return "<p>Date incomplète.</p>";
        const cls = result.urgency === "depasse" || result.urgency === "urgent" ? "urgent" : result.urgency === "proche" ? "warn" : "ok";
        return `<div class="card ${cls}"><strong>${escapeHtml(result.label)}</strong><br>Fin du délai : ${escapeHtml(result.end)} (${result.daysLeft} jour(s)).<br><span class="meta">${escapeHtml(result.source)}</span></div>`;
      }).join("");
    };
  }
}

function articlePreview(text) {
  if (text.length <= 700) return text;
  const cut = text.slice(0, 700);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd() + "…";
}

function articleBlock(article) {
  const date = formatDate(article.dateDebut);
  return `<article class="article">
    <h3>${escapeHtml(article.codeTitle || "")}, article ${escapeHtml(article.num)}</h3>
    <p class="meta">${escapeHtml(stateLabel(article))} depuis le ${escapeHtml(date)}. <a href="${escapeHtml(article.legifrance || legifranceUrl(article))}" rel="noopener">Voir sur Légifrance</a></p>
    <p>${escapeHtml(articlePreview(article.texte || article.extrait || ""))}</p>
    <button type="button" class="secondary" data-article="${escapeHtml(article.id)}">Lire l'article entier</button>
  </article>`;
}

function renderLetterForm(situation, articles, initialFacts = "") {
  const templateId = $("template")?.value || (situation.letters || [])[0];
  $("view-letter").innerHTML = `
    <button type="button" class="secondary" id="backResult">Retour</button>
    <h1>Votre courrier</h1>
    <div class="card">
      <label>Votre nom</label><input id="expediteurNom">
      <label>Votre adresse</label><input id="expediteurAdresse">
      <label>Code postal</label><input id="expediteurCp">
      <label>Ville</label><input id="expediteurVille">
      <label>Destinataire</label><input id="destinataireNom">
      <label>Adresse du destinataire</label><input id="destinataireAdresse">
      <label>Lieu</label><input id="lieu">
      <label for="faits">Racontez ce qui s'est passé, avec vos mots</label>
      <p class="meta">Pas besoin de bien écrire : l'application rédige elle-même un courrier propre et officiel. Vos phrases ne sont pas recopiées. Indiquez si possible les dates et les montants.</p>
      <textarea id="faits">${escapeHtml(initialFacts)}</textarea>
      <label>Ce que vous voulez obtenir (facultatif)</label><textarea id="demande" placeholder="Exemple : être payé pour mes jours et remboursé du péage"></textarea>
      <button type="button" class="primary" id="buildLetter">Créer la lettre</button>
    </div>
    <div id="letterOut"></div>`;
  navigate("letter");
  $("backResult").onclick = () => navigate("result");
  $("buildLetter").onclick = async () => {
    const fields = {};
    ["expediteurNom", "expediteurAdresse", "expediteurCp", "expediteurVille", "destinataireNom", "destinataireAdresse", "lieu", "faits", "demande"].forEach((k) => {
      fields[k] = $(k).value;
    });
    const btn = $("buildLetter");
    btn.disabled = true;
    btn.textContent = "Rédaction du courrier…";
    $("letterOut").innerHTML = `<p class="meta">L'application rédige votre courrier, quelques secondes…</p>`;
    if (fields.faits.trim()) {
      const redaction = await fetch("/api/rediger", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          faits: fields.faits,
          demande: fields.demande,
          template: templateLabel(templateId),
          situation: situation.title,
          rights: situation.rights,
        }),
      }).then((r) => r.json()).catch(() => null);
      if (redaction?.ok) {
        fields.exposeRedige = redaction.expose;
        fields.demandeRedigee = redaction.demande;
        fields.objetRedige = redaction.objet;
      }
    }
    btn.disabled = false;
    btn.textContent = "Créer la lettre";
    const letter = generateLetter(templateId, fields, situation, articles);
    if (!letter.ok) {
      $("letterOut").innerHTML = `<div class="card warn">${escapeHtml(letter.error)}</div>`;
      return;
    }
    state.letter = letter;
    $("letterOut").innerHTML = `
      <div class="document" id="letterDoc"><div class="paper">${escapeHtml(letter.text)}</div></div>
      <div class="row" style="margin-top:10px">
        <button type="button" class="secondary" id="copyLetter">Copier</button>
        <button type="button" class="secondary" id="shareLetter">Partager</button>
        <button type="button" class="primary" id="pdfLetter">Télécharger le PDF</button>
      </div>`;
    $("copyLetter").onclick = () => navigator.clipboard.writeText(letter.text);
    $("shareLetter").onclick = () => shareText(letter.title, letter.text);
    $("pdfLetter").onclick = () => downloadPdf(letter.text, letter.title, "courrier-mes-droits.pdf");
    $("letterDoc").scrollIntoView({ block: "start" });
  };
}

async function renderCodes() {
  const catalog = state.catalog || await fetch("/corpus/catalog.json").then((r) => r.json());
  state.catalog = catalog;
  const texts = catalog.texts || [];
  const fond = texts.filter((t) => t.kind === "fondamental");
  const euro = texts.filter((t) => t.kind === "europe");
  const codes = texts.filter((t) => t.kind === "code");
  const lois = texts.filter((t) => t.kind === "loi");
  const btnList = (arr) => arr.map((t) => `<button type="button" data-slug="${escapeHtml(t.slug)}">${escapeHtml(t.title)} <span class="meta">(${t.articleCount})</span></button>`).join("");
  $("view-codes").innerHTML = `
    <h1>Tous les textes officiels</h1>
    <p class="lead">${catalog.codeCount || 0} codes en vigueur, ${catalog.lawCount || 0} lois et décrets clés${fond.length ? `, ${fond.length} textes fondamentaux` : ""}${euro.length ? `, ${euro.length} textes européens` : ""}. ${catalog.articleCount || 0} articles applicables. Mis à jour le ${escapeHtml(catalog.generatedAt || "")}.</p>
    <label for="codeSearch">Chercher un article, un numéro ou un mot</label>
    <input id="codeSearch" placeholder="Ex. : dépôt de garantie, 221-1, L1234-9">
    <button type="button" class="primary" id="runSearch" style="margin-top:8px">Chercher</button>
    <div id="searchOut"></div>
    ${fond.length ? `<h2 id="sec-fondamentaux">Textes fondamentaux</h2><div class="list">${btnList(fond)}</div>` : ""}
    ${euro.length ? `<h2 id="sec-europe">Droits européens</h2><div class="list">${btnList(euro)}</div>` : ""}
    <h2 id="sec-kali">Conventions collectives (IDCC)</h2>
    <div class="card">
      <p style="margin:0 0 8px"><strong>Où trouver votre IDCC ?</strong> Il est indiqué en haut de votre <strong>bulletin de paie</strong> (ex. : <strong>IDCC 16</strong> pour les transports routiers).</p>
      <button type="button" class="primary" id="openKaliBtn">Parcourir et chercher les conventions collectives (24 IDCC)</button>
    </div>
    <h2>Codes en vigueur (${codes.length})</h2>
    <div class="list">${btnList(codes)}</div>
    <h2>Lois et décrets clés (${lois.length})</h2>
    <div class="list">${btnList(lois)}</div>`;
  $("runSearch").onclick = () => runSearch($("codeSearch").value);
  const kb = $("openKaliBtn"); if (kb) kb.onclick = () => openKaliBrowser();
  $("view-codes").querySelectorAll("button[data-slug]").forEach((btn) => {
    btn.onclick = () => openCode(btn.dataset.slug);
  });
}


async function openKaliBrowser() {
  const idx = state.kaliIndex || await fetch("/data/kali/index.json").then((r) => r.json());
  state.kaliIndex = idx;
  const list = idx.conventions || [];
  $("view-codes").innerHTML = `
    <button type="button" class="secondary" id="backCodesFromKali">← Tous les textes officiels</button>
    <h1>Conventions collectives (IDCC)</h1>
    <p class="lead">${list.length} conventions collectives majeures en vigueur (source : DILA KALI Open Data). Votre numéro IDCC figure en haut de votre bulletin de paie.</p>
    <label for="kaliSearch">Chercher par numéro IDCC ou secteur</label>
    <input id="kaliSearch" placeholder="Ex. : 16, transport routier, métallurgie, bâtiment, hôtel…">
    <div class="list" id="kaliList" style="margin-top:10px"></div>`;
  const draw = (q) => {
    const f = (q || "").toLowerCase().trim();
    const rows = list.filter((c) => !f || `idcc ${c.idcc} ${c.idccPadded} ${c.titre}`.toLowerCase().includes(f));
    $("kaliList").innerHTML = rows.length
      ? rows.map((c) => `<button type="button" data-kali="${escapeHtml(c.file)}"><strong>IDCC ${escapeHtml(c.idcc)}</strong> — ${escapeHtml(c.titre)} <span class="meta">(${c.articleCount} articles)</span></button>`).join("")
      : `<div class="card warn">Aucune convention trouvée pour cette recherche.</div>`;
    $("kaliList").querySelectorAll("button[data-kali]").forEach((btn) => {
      btn.onclick = () => openKaliConvention(btn.dataset.kali);
    });
  };
  draw("");
  $("kaliSearch").oninput = (e) => draw(e.target.value);
  $("backCodesFromKali").onclick = () => renderCodes();
}

async function openKaliConvention(file) {
  $("view-codes").innerHTML = `<p class="meta">Chargement de la convention collective…</p>`;
  const conv = await fetch(`/data/kali/${file}`).then((r) => r.json());
  const arts = conv.articles || [];
  $("view-codes").innerHTML = `
    <button type="button" class="secondary" id="backKaliList">← Conventions collectives</button>
    <h1>IDCC ${escapeHtml(conv.idcc)} — ${escapeHtml(conv.titre)}</h1>
    <p class="meta">${arts.length} articles en vigueur — Source : ${escapeHtml(conv.source || "DILA KALI")}</p>
    <label for="kaliArtSearch">Chercher un mot ou un article dans cette convention</label>
    <input id="kaliArtSearch" placeholder="Ex. : frais de déplacement, découcher, repas, préavis, prime…">
    <div id="kaliArtList" style="margin-top:10px"></div>`;
  const draw = (q) => {
    const f = (q || "").toLowerCase().trim();
    const rows = arts.filter((a) => !f || `${a.num} ${a.section} ${a.texte}`.toLowerCase().includes(f)).slice(0, 80);
    $("kaliArtList").innerHTML = rows.length
      ? rows.map((a) => `<div class="card" style="margin:8px 0"><strong>Article ${escapeHtml(a.num)}</strong> <span class="meta">${escapeHtml(a.section || "")}</span><p style="margin:6px 0;white-space:pre-line">${escapeHtml((a.texte || "").slice(0, 1200))}${(a.texte || "").length > 1200 ? "…" : ""}</p></div>`).join("")
      : `<div class="card warn">Aucun article correspondant dans cette convention.</div>`;
  };
  draw("");
  $("kaliArtSearch").oninput = (e) => draw(e.target.value);
  $("backKaliList").onclick = () => openKaliBrowser();
}

async function openCode(slug) {
  const toc = await fetch(`/corpus/toc/${slug}.json`).then((r) => r.json());
  $("view-codes").innerHTML = `
    <button type="button" class="secondary" id="backCodes">Tous les codes</button>
    <h1>${escapeHtml(toc.text.title)}</h1>
    <p class="meta">${toc.articles.length} articles en vigueur</p>
    <label for="filterNum">Filtrer par numéro ou section</label>
    <input id="filterNum">
    <div class="list" id="tocList"></div>`;
  const draw = (q) => {
    const f = (q || "").toLowerCase();
    const rows = toc.articles.filter((a) => !f || `${a.num} ${a.section}`.toLowerCase().includes(f)).slice(0, 200);
    $("tocList").innerHTML = rows.map((a) => `<button type="button" data-id="${a.id}">Article ${escapeHtml(a.num)}<br><span class="meta">${escapeHtml(a.section || "")}</span></button>`).join("");
    $("tocList").querySelectorAll("button").forEach((btn) => { btn.onclick = () => showArticle(btn.dataset.id); });
  };
  draw("");
  $("filterNum").oninput = (e) => draw(e.target.value);
  $("backCodes").onclick = () => renderCodes();
}

async function runSearch(query) {
  $("searchOut").innerHTML = `<p class="meta">Recherche dans les textes officiels…</p>`;
  let hits = await searchCorpus(query).catch(() => []);
  const sit = matchSituations(state.situations, query, { limit: 3 });
  let sitHtml = "";
  if (sit.confident && sit.matches.length) {
    const best = sit.matches[0].score;
    const kept = sit.matches.filter((m) => m.score >= best * 0.6);
    const preferred = new Set();
    for (const m of kept) {
      const full = state.situations.find((x) => x.id === m.id);
      for (const a of full?.articles || []) if (a.codeTitle) preferred.add(a.codeTitle);
    }
    if (preferred.size) {
      const inDomain = hits.filter((h) => preferred.has(h.codeTitle));
      if (inDomain.length) hits = inDomain;
    }
    sitHtml = `<div class="card"><strong>Votre situation, avec la marche à suivre :</strong>${kept.map((m) => `<button type="button" class="primary" data-sit="${m.id}" style="width:100%;margin-top:8px;text-align:left">${escapeHtml(m.title)} →</button>`).join("")}</div>`;
  }
  if (!hits.length && !sitHtml) {
    $("searchOut").innerHTML = `<div class="card warn">Aucun article vérifié trouvé pour cette recherche.</div>`;
    return;
  }
  $("searchOut").innerHTML = sitHtml + hits.map((h) => `<button type="button" class="secondary" data-id="${h.id}" style="width:100%;margin:6px 0;text-align:left"><strong>${escapeHtml(h.codeTitle || "")}</strong><br>Article ${escapeHtml(h.num)} — ${escapeHtml((h.texte || "").slice(0, 140))}</button>`).join("");
  $("searchOut").querySelectorAll("button[data-id]").forEach((btn) => { btn.onclick = () => showArticle(btn.dataset.id); });
  $("searchOut").querySelectorAll("button[data-sit]").forEach((btn) => { btn.onclick = () => openSituation(btn.dataset.sit, query); });
}

async function showArticle(id) {
  const article = await loadArticle(id);
  if (!article || article.repealed) {
    $("view-article").innerHTML = `<button type="button" class="secondary" id="backCodes2">Retour</button><div class="card warn">${escapeHtml(article?.message || "Article introuvable dans la base vérifiée.")}</div>`;
    $("backCodes2").onclick = () => navigate("codes");
    navigate("article");
    return;
  }
  $("view-article").innerHTML = `
    <button type="button" class="secondary" id="backCodes2">Retour</button>
    <article class="document">
      <p class="chip">${escapeHtml(article.codeTitle || "")}</p>
      <h1>Article ${escapeHtml(article.num)}</h1>
      <p class="meta">${escapeHtml(stateLabel(article))} depuis le ${escapeHtml(formatDate(article.dateDebut))}. Source : LEGI / Légifrance.</p>
      ${article.section ? `<p class="meta">${escapeHtml(article.section)}</p>` : ""}
      <p><a href="${legifranceUrl(article)}" rel="noopener">Ouvrir sur Légifrance</a></p>
      <div class="paper">${escapeHtml(article.texte || "")}</div>
      ${article.nota ? `<p class="meta">${escapeHtml(article.nota)}</p>` : ""}
    </article>`;
  navigate("article");
  $("backCodes2").onclick = () => navigate("codes");
}

async function renderDossier() {
  const dossier = await readDossier();
  $("view-dossier").innerHTML = `
    <h1>Mon dossier</h1>
    <p class="lead">Tout reste sur ce téléphone. Rien n'est envoyé sur un compte.</p>
    <div class="card">
      <label for="factText">Ajouter un fait daté</label>
      <input id="factDate" type="date">
      <textarea id="factText" placeholder="Ce qui s'est passé"></textarea>
      <button type="button" class="primary" id="addFact">Ajouter le fait</button>
    </div>
    <div class="card">
      <label for="pieceText">Ajouter une pièce</label>
      <input id="pieceText" placeholder="Exemple : état des lieux de sortie">
      <button type="button" class="secondary" id="addPiece" style="width:100%;margin-top:8px">Numéroter la pièce</button>
    </div>
    <div class="card"><h2>Chronologie</h2>${(dossier.facts || []).map((f) => `<p><strong>${escapeHtml(formatDate(f.date))}</strong> — ${escapeHtml(f.text)}</p>`).join("") || "<p>Aucun fait pour l'instant.</p>"}</div>
    <div class="card"><h2>Bordereau de pièces</h2>${(dossier.pieces || []).map((p) => `<p>Pièce n° ${p.n} — ${escapeHtml(p.label)}</p>`).join("") || "<p>Aucune pièce.</p>"}</div>
    <div class="card"><h2>Ce qui manque</h2><ul>${checklist(dossier).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul></div>
    <div class="card"><h2>Moyens de droit</h2>${(dossier.arguments || []).map((a) => `<p>${escapeHtml(a)}</p>`).join("") || "<p>Ajoutez une situation depuis une fiche.</p>"}</div>
    <button type="button" class="primary" id="pdfDossier">Télécharger le dossier PDF</button>
    <div class="row" style="margin-top:8px">
      <button type="button" class="secondary" id="exportDossier">Exporter la sauvegarde</button>
      <button type="button" class="secondary" id="importDossier">Importer</button>
    </div>
    <input id="importFile" type="file" accept="application/json" class="hidden">
  `;
  $("addFact").onclick = async () => {
    const text = $("factText").value.trim();
    if (!text) return;
    dossier.facts.push({ date: $("factDate").value || "", text });
    await writeDossier(dossier);
    await renderDossier();
  };
  $("addPiece").onclick = async () => {
    const label = $("pieceText").value.trim();
    if (!label) return;
    dossier.pieces.push({ n: dossier.pieces.length + 1, label });
    await writeDossier(dossier);
    renderDossier();
  };
  $("pdfDossier").onclick = () => downloadPdf(dossierText(dossier), "Dossier Mes Droits", "dossier-mes-droits.pdf");
  $("exportDossier").onclick = () => {
    const blob = new Blob([JSON.stringify(dossier, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "sauvegarde-mes-droits.json";
    a.click();
  };
  $("importDossier").onclick = () => $("importFile").click();
  $("importFile").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const data = JSON.parse(await file.text());
    await writeDossier(data);
    renderDossier();
  };
}

function checklist(dossier) {
  const missing = [];
  if (!(dossier.facts || []).length) missing.push("Ajoutez au moins un fait daté.");
  if (!(dossier.pieces || []).length) missing.push("Ajoutez les pièces : contrat, courriers, photos, relevés.");
  if (!(dossier.arguments || []).length) missing.push("Ajoutez la fiche de droits pour citer les articles.");
  if (!missing.length) missing.push("Le dossier a une chronologie, des pièces et des articles. Relisez avant l'envoi.");
  return missing;
}

function dossierText(dossier) {
  return [
    "DOSSIER MES DROITS",
    "",
    "FAITS",
    ...(dossier.facts || []).map((f) => `- ${formatDate(f.date)} : ${f.text}`),
    "",
    "PIÈCES",
    ...(dossier.pieces || []).map((p) => `Pièce n° ${p.n} : ${p.label}`),
    "",
    "MOYENS DE DROIT",
    ...(dossier.arguments || []),
    "",
    "DEMANDES",
    dossier.demandes || "Voir les courriers joints.",
    "",
    "Ce dossier aide à préparer l'affaire. Il ne remplace pas la décision du juge.",
  ].join("\n");
}

async function addSituationToDossier(situation, articles) {
  const dossier = await readDossier();
  dossier.arguments = dossier.arguments || [];
  dossier.arguments.push(`${situation.title} — ${articles.map((a) => `${a.codeTitle} art. ${a.num}`).join(" ; ")}`);
  await writeDossier(dossier);
  await navigate("dossier");
}


const OFFICIAL_FORMS = [
  {
    titre: "Saisir le conseil de prud'hommes (salarié)",
    cerfa: "Cerfa n° 15586",
    desc: "Requête aux fins de saisine du conseil de prud'hommes (salaires impayés, licenciement, frais professionnels…).",
    pdf: "https://www.formulaires.service-public.gouv.fr/gf/cerfa_15586.do",
    fiche: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2360",
  },
  {
    titre: "Demande d'injonction de payer (créance impayée)",
    cerfa: "Cerfa n° 12948",
    desc: "Procédure rapide et gratuite pour récupérer une somme d'argent due sur facture, contrat ou reconnaissance de dette.",
    pdf: "https://www.formulaires.service-public.gouv.fr/gf/cerfa_12948.do",
    fiche: "https://www.service-public.gouv.fr/particuliers/vosdroits/R1465",
  },
  {
    titre: "Requête au tribunal judiciaire ou de proximité (≤ 5 000 €)",
    cerfa: "Cerfa n° 16042",
    desc: "Procédure simplifiée sans avocat obligatoire pour un litige civil jusqu'à 5 000 €.",
    pdf: "https://www.formulaires.service-public.gouv.fr/gf/cerfa_16042.do",
    fiche: "https://www.service-public.gouv.fr/particuliers/vosdroits/R14232",
  },
  {
    titre: "Demande d'aide juridictionnelle (avocat gratuit ou aidé)",
    cerfa: "Cerfa n° 16146",
    desc: "Prise en charge totale ou partielle de vos frais d'avocat et de justice selon vos ressources.",
    pdf: "https://www.formulaires.service-public.gouv.fr/gf/cerfa_16146.do",
    fiche: "https://www.service-public.gouv.fr/particuliers/vosdroits/R1444",
  },
  {
    titre: "Saisir un conciliateur de justice (gratuit)",
    cerfa: "Démarche gratuite",
    desc: "Trouver un accord amiable avant le tribunal (obligatoire pour la plupart des litiges jusqu'à 5 000 € et de voisinage).",
    fiche: "https://www.service-public.gouv.fr/particuliers/vosdroits/F1736",
  },
  {
    titre: "Porter plainte (commissariat, gendarmerie ou courrier)",
    cerfa: "Démarche officielle",
    desc: "Comment déposer plainte contre une personne connue ou contre X, ou écrire directement au procureur.",
    fiche: "https://www.service-public.gouv.fr/particuliers/vosdroits/F1435",
  },
  {
    titre: "Déposer une main courante",
    cerfa: "Démarche officielle",
    desc: "Faire constater des faits par la police ou la gendarmerie pour garder une trace datée.",
    fiche: "https://www.service-public.gouv.fr/particuliers/vosdroits/F11182",
  },
];

async function renderTools() {
  const values = state.values || await fetch("/api/values").then((r) => r.json()).catch(() => ({}));
  state.values = values;
  const li = values?.legalInterest?.current || { label: "2026 (2e semestre)", particulier: 6.84, autre: 2.75 };

  $("view-tools").innerHTML = `
    <h1>Outils pratiques</h1>
    <p class="lead">Trouvez votre tribunal, calculez vos indemnités ou intérêts de retard, téléchargez les formulaires officiels et comprenez la QPC.</p>

    <div class="card" id="tool-tribunaux">
      <h2>1. Trouver mon tribunal compétent</h2>
      <p class="meta">Conseil de prud'hommes, tribunal judiciaire, tribunal de commerce et point-justice (conciliateur gratuit).</p>
      <label for="cpInput">Votre code postal</label>
      <input id="cpInput" inputmode="numeric" maxlength="5" placeholder="Ex. : 10300">
      <button type="button" class="primary" id="findCourtBtn" style="margin-top:8px">Chercher mes tribunaux</button>
      <div id="courtOut" style="margin-top:12px"></div>
    </div>

    <div class="card" id="tool-licenciement">
      <h2>2. Calculateur d'indemnité de licenciement</h2>
      <p class="meta">Minimum légal (Code du travail, art. L1234-9, R1234-1 et R1234-2). Votre convention collective peut prévoir davantage.</p>
      <label for="licSalaire">Salaire mensuel brut de référence (€)</label>
      <input id="licSalaire" type="number" step="0.01" min="0" placeholder="Ex. : 2400">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px">
        <div>
          <label for="licAnnees">Années d'ancienneté</label>
          <input id="licAnnees" type="number" min="0" value="3">
        </div>
        <div>
          <label for="licMois">Mois en plus</label>
          <input id="licMois" type="number" min="0" max="11" value="0">
        </div>
      </div>
      <button type="button" class="primary" id="calcLicBtn" style="margin-top:10px">Calculer l'indemnité</button>
      <div id="licOut" style="margin-top:12px"></div>
    </div>

    <div class="card" id="tool-interets">
      <h2>3. Calculateur d'intérêts légaux de retard</h2>
      <p class="meta">Taux officiel ${escapeHtml(li.label)} : <strong>${li.particulier} %</strong> (particulier) ou <strong>${li.autre} %</strong> (professionnel / autre). Code monétaire et financier, art. L313-2 et L313-3.</p>
      <label for="intMontant">Somme due (€)</label>
      <input id="intMontant" type="number" step="0.01" min="0" placeholder="Ex. : 1500">
      <label for="intJours" style="margin-top:8px">Nombre de jours de retard</label>
      <input id="intJours" type="number" min="1" value="90">
      <label for="intType" style="margin-top:8px">Qui est le créancier (celui à qui on doit l'argent) ?</label>
      <select id="intType">
        <option value="${li.particulier}">Un particulier (${li.particulier} %)</option>
        <option value="${li.autre}">Un professionnel / autre cas (${li.autre} %)</option>
      </select>
      <label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-weight:400">
        <input id="intMajore" type="checkbox" style="width:auto"> Décision de justice exécutoire depuis plus de 2 mois (+5 points, art. L313-3)
      </label>
      <button type="button" class="primary" id="calcIntBtn" style="margin-top:10px">Calculer les intérêts</button>
      <div id="intOut" style="margin-top:12px"></div>
    </div>

    <div class="card" id="tool-formulaires">
      <h2>4. Formulaires officiels (Cerfa)</h2>
      <p class="meta">Liens directs vers les formulaires officiels Service-Public.gouv.fr (gratuits).</p>
      <div class="list">
        ${OFFICIAL_FORMS.map((f) => `
          <div class="card" style="margin:8px 0">
            <strong>${escapeHtml(f.titre)}</strong> <span class="meta">(${escapeHtml(f.cerfa)})</span>
            <p style="margin:6px 0">${escapeHtml(f.desc)}</p>
            <div style="display:flex;flex-wrap:wrap;gap:8px">
              ${f.pdf ? `<a class="button primary" href="${escapeHtml(f.pdf)}" target="_blank" rel="noopener">Télécharger le Cerfa (PDF)</a>` : ""}
              <a class="button secondary" href="${escapeHtml(f.fiche)}" target="_blank" rel="noopener">Fiche officielle Service-Public</a>
            </div>
          </div>
        `).join("")}
      </div>
    </div>

    <div class="card" id="tool-qpc">
      <h2>5. Comprendre la QPC (contester une loi devant le juge)</h2>
      <p>La <strong>Question prioritaire de constitutionnalité (QPC)</strong> permet à tout justiciable, au cours d'un procès, de soutenir qu'une loi qu'on lui applique porte atteinte aux droits et libertés garantis par la Constitution (DDHC de 1789, Préambule de 1946, Charte de l'environnement de 2004).</p>
      <p><strong>Textes officiels :</strong> article <strong>61-1 de la Constitution du 4 octobre 1958</strong> et articles <strong>23-1 et suivants de l'ordonnance n° 58-1067 du 7 novembre 1958</strong> (disponibles dans l'onglet <em>Codes → Textes fondamentaux</em>).</p>
      <p class="meta">Comment faire : la demande doit être présentée dans un écrit distinct et motivé devant le juge saisi du litige, qui la transmet au Conseil d'État ou à la Cour de cassation, puis au Conseil constitutionnel si la question est sérieuse.</p>
    </div>`;

  $("findCourtBtn").onclick = async () => {
    const cp = $("cpInput").value.trim();
    $("courtOut").innerHTML = `<p class="meta">Recherche dans l'annuaire officiel…</p>`;
    try {
      const res = await fetch(`/api/tribunaux?cp=${encodeURIComponent(cp)}`).then((r) => r.json());
      if (!res.ok) {
        $("courtOut").innerHTML = `<div class="card warn">${escapeHtml(res.error || "Erreur de recherche")}</div>`;
        return;
      }
      if (!res.tribunaux?.length) {
        $("courtOut").innerHTML = `<div class="card warn">Aucun tribunal trouvé pour ce code postal.</div>`;
        return;
      }
      $("courtOut").innerHTML = `
        <p class="meta">Communes : ${escapeHtml((res.communes || []).join(", "))} (dép. ${escapeHtml(res.departement || "")})</p>
        ${res.tribunaux.map((t) => `
          <div class="card" style="margin:8px 0">
            <div class="meta">${escapeHtml(t.categorie)}</div>
            <strong>${escapeHtml(t.nom)}</strong>
            ${t.adresse ? `<div>${escapeHtml(t.adresse)}</div>` : ""}
            ${t.telephone ? `<div>Tél. : <a href="tel:${escapeHtml(t.telephone.replace(/\s+/g, ""))}">${escapeHtml(t.telephone)}</a></div>` : ""}
            ${t.annuaireUrl ? `<div><a href="${escapeHtml(t.annuaireUrl)}" target="_blank" rel="noopener">Adresse, horaires et fiche officielle</a></div>` : (t.site ? `<div><a href="${escapeHtml(t.site)}" target="_blank" rel="noopener">Site officiel</a></div>` : "")}
          </div>
        `).join("")}
        <p class="meta">Source : ${escapeHtml(res.source || "")}</p>`;
    } catch {
      $("courtOut").innerHTML = `<div class="card warn">Service annuaire momentanément indisponible.</div>`;
    }
  };

  $("calcLicBtn").onclick = () => {
    const r = calcIndemniteLicenciement({
      salaireRef: $("licSalaire").value,
      annees: $("licAnnees").value,
      mois: $("licMois").value,
    });
    if (!r.ok) {
      $("licOut").innerHTML = `<div class="card warn">${escapeHtml(r.error)}</div>`;
      return;
    }
    $("licOut").innerHTML = `
      <div class="card">
        <strong>Indemnité légale minimale : ${r.montant.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € brut</strong>
        <p style="margin:6px 0">${escapeHtml(r.detail)}</p>
        <p class="meta">Formule : ${escapeHtml(r.formule)}</p>
      </div>`;
  };

  $("calcIntBtn").onclick = () => {
    const r = calcInteretLegal({
      montant: $("intMontant").value,
      tauxAnnuel: $("intType").value,
      jours: $("intJours").value,
      majore: $("intMajore").checked,
    });
    if (!r.ok) {
      $("intOut").innerHTML = `<div class="card warn">${escapeHtml(r.error)}</div>`;
      return;
    }
    $("intOut").innerHTML = `
      <div class="card">
        <strong>Intérêts : ${r.interets.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € — Total dû : ${r.total.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €</strong>
        <p style="margin:6px 0">${escapeHtml(r.detail)}</p>
        <p class="meta">Formule : ${escapeHtml(r.formule)}</p>
      </div>`;
  };
}

async function renderHelp() {
  const status = await fetch("/api/status").then((r) => r.json()).catch(() => null);
  const live = await fetch("/api/values").then((r) => r.json()).catch(() => null);
  const values = live?.items || live?.values ? live : await fetch("/data/values.json").then((r) => r.json()).catch(() => null);
  $("view-help").innerHTML = `
    <h1>Aide et sources</h1>
    <div class="card">
      <h2>Où trouver une aide gratuite</h2>
      <ul>
        <li>Point-justice et maison de justice et du droit</li>
        <li>Conciliateur de justice</li>
        <li>Aide juridictionnelle</li>
        <li>Défenseur des droits</li>
        <li>France Services</li>
      </ul>
    </div>
    <div class="card">
      <h2>État des sources</h2>
      ${corpusDateSummary(state.catalog) ? `<p><strong>${escapeHtml(corpusDateSummary(state.catalog))}</strong></p>` : ""}
      ${kaliDateSummary(state.catalog) ? `<p><strong>${escapeHtml(kaliDateSummary(state.catalog))}</strong></p>` : ""}
      <p>${escapeHtml(statusText(status))}</p>
      <p class="meta">Si une source officielle échoue, la dernière version bonne est conservée.</p>
    </div>
    <div class="card">
      <h2>Valeurs officielles suivies</h2>
      ${valuesHtml(values)}
    </div>
    <div class="card">
      <p>Sources : LEGI, DILA, Licence Ouverte 2.0, <a href="https://echanges.dila.gouv.fr/OPENDATA/LEGI/">echanges.dila.gouv.fr</a>. Fiches Service-Public.gouv.fr / DILA.</p>
    </div>`;
}

function corpusAppliedDate(catalog) {
  const m = String(catalog?.legiAppliedThrough || "").match(/LEGI_(\d{4})(\d{2})(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : (catalog?.generatedAt || "");
}

function corpusDateSummary(catalog) {
  if (!catalog?.generatedAt) return "";
  const applied = corpusAppliedDate(catalog);
  if (applied && applied !== catalog.generatedAt) {
    return `Corpus officiel LEGI au ${formatDate(applied)} (mis à jour le ${formatDate(catalog.generatedAt)}).`;
  }
  return `Corpus officiel LEGI mis à jour le ${formatDate(catalog.generatedAt)}.`;
}

function kaliDateSummary(catalog) {
  const d = catalog?.kaliAppliedDate;
  return d ? `Conventions collectives (KALI) au ${formatDate(d)}.` : "";
}

function updateCorpusFooter() {
  const el = $("corpusDateFooter");
  const summary = corpusDateSummary(state.catalog);
  if (el && summary) el.textContent = summary + " ";
}

async function refreshStatus() {
  const status = await fetch("/api/health").then((r) => r.json()).catch(() => null);
  const pending = (status?.pendingIncrementals || []).length;
  $("statusBtn").textContent = pending ? "À suivre" : (state.catalog?.generatedAt ? "À jour" : "Sources");
}

function startVoice() {
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Rec) {
    $("voiceHint").textContent = "La dictée n'est pas disponible sur ce navigateur. Écrivez votre problème.";
    return;
  }
  const rec = new Rec();
  rec.lang = "fr-FR";
  rec.onresult = (event) => { $("query").value = event.results[0][0].transcript; };
  rec.onerror = () => { $("voiceHint").textContent = "La dictée a échoué. Vous pouvez écrire."; };
  rec.start();
  $("voiceHint").textContent = "Parlez maintenant.";
}

function templateLabel(id) {
  return listTemplates().find((t) => t.id === id)?.title || id;
}

function stateLabel(article) {
  if (article?.etat === "ABROGE_DIFF") {
    return `Encore applicable, abrogation prévue le ${formatDate(article.dateFin)}`;
  }
  return "Version applicable";
}

function statusText(status) {
  if (!status) return "État indisponible hors ligne.";
  const last = status.lastUpdate;
  if (!last) return "Pas encore de passage automatique. Le corpus livré reste la dernière version bonne.";
  const pending = (status.pendingIncrementals || []).length;
  const mode = status.pisteConfigured
    ? "Les articles modifiés sont relus un par un avec l'API PISTE."
    : "Sans identifiants PISTE, le texte des articles reste celui du corpus livré.";
  if (last.ok) {
    return `Dernier passage le ${formatDate((last.finishedAt || "").slice(0, 10))}, étape ${last.step || "index"}. ${pending} incrément(s) en attente. ${mode}`;
  }
  return `La dernière tentative a échoué. La version précédente est conservée. ${last.error || last.legi?.error || last.servicePublic?.error || ""}`;
}

function valuesHtml(values) {
  const items = values?.items || values?.values || {};
  const rows = Object.values(items);
  if (!rows.length) return "<p>Les valeurs officielles seront affichées dès qu'elles sont disponibles.</p>";
  return rows.map((item) => `
    <article class="article">
      <h3>${escapeHtml(item.title || item.fiche || "Fiche officielle")}</h3>
      <p class="meta">Fiche ${escapeHtml(item.fiche || "")}, modifiée le ${escapeHtml(formatDate(item.modified))}</p>
      <p>${escapeHtml(item.excerpt || "")}</p>
      ${item.url ? `<p><a href="${escapeHtml(item.url)}" rel="noopener">Lire la fiche Service-Public</a></p>` : ""}
    </article>`).join("");
}

async function shareText(title, text) {
  if (navigator.share) {
    try { await navigator.share({ title, text }); return; } catch { /* the person cancelled */ }
  }
  await navigator.clipboard.writeText(text);
}

function formatDate(iso) {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso || "date non indiquée");
}

function downloadPdf(text, title, filename) {
  const pdf = letterToPdf(text, title);
  const bytes = new Uint8Array([...pdf].map((c) => c.charCodeAt(0) & 0xff));
  const blob = new Blob([bytes], { type: "application/pdf" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("mes-droits", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("kv");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readDossier() {
  const db = await openDb();
  return new Promise((resolve) => {
    const tx = db.transaction("kv").objectStore("kv").get("dossier");
    tx.onsuccess = () => resolve(tx.result || { facts: [], pieces: [], arguments: [] });
    tx.onerror = () => resolve({ facts: [], pieces: [], arguments: [] });
  });
}

async function writeDossier(dossier) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite").objectStore("kv").put(dossier, "dossier");
    tx.onsuccess = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

boot();
