import { escapeHtml } from "./text.js";

const TEMPLATES = {
  "mise-en-demeure": {
    title: "Mise en demeure",
    objet: "Mise en demeure",
  },
  contestation: {
    title: "Lettre de contestation",
    objet: "Contestation",
  },
  "recours-gracieux": {
    title: "Recours gracieux",
    objet: "Recours gracieux",
  },
  "recours-hierarchique": {
    title: "Recours hiérarchique",
    objet: "Recours hiérarchique",
  },
  resiliation: {
    title: "Lettre de résiliation",
    objet: "Résiliation",
  },
  reclamation: {
    title: "Réclamation",
    objet: "Réclamation",
  },
  mediateur: {
    title: "Saisine du médiateur",
    objet: "Saisine du médiateur",
  },
  conciliateur: {
    title: "Demande de conciliation",
    objet: "Demande de conciliation",
  },
  "injonction-payer": {
    title: "Préparation d'une requête en injonction de payer",
    objet: "Injonction de payer",
  },
  plainte: {
    title: "Plainte",
    objet: "Plainte",
  },
};

export function listTemplates() {
  return Object.entries(TEMPLATES).map(([id, meta]) => ({ id, ...meta }));
}

function line(value, fallback = "…………………………") {
  const v = String(value || "").trim();
  return v || fallback;
}

export function generateLetter(templateId, fields, situation, articles) {
  const meta = TEMPLATES[templateId];
  if (!meta) {
    return { ok: false, error: "Modèle inconnu." };
  }
  const cites = (articles || [])
    .filter((a) => a && a.num && a.codeTitle && a.texte)
    .map((a) => `${a.codeTitle}, article ${a.num} (version en vigueur depuis le ${formatDate(a.dateDebut)})`);
  if (!cites.length) {
    return {
      ok: false,
      error: "Aucun article vérifié n'est disponible pour cette lettre. La lettre n'est pas générée.",
    };
  }
  const today = fields.date || new Date().toLocaleDateString("fr-FR");
  const body = [
    `${line(fields.expediteurNom)}`,
    `${line(fields.expediteurAdresse)}`,
    `${line(fields.expediteurCp)} ${line(fields.expediteurVille, "")}`.trim(),
    fields.expediteurTel ? `Tél. ${fields.expediteurTel}` : "",
    fields.expediteurEmail ? fields.expediteurEmail : "",
    "",
    `${line(fields.destinataireNom)}`,
    `${line(fields.destinataireAdresse)}`,
    "",
    `À ${line(fields.lieu, "………………")}, le ${today}`,
    "",
    "Lettre recommandée avec avis de réception",
    "",
    `Objet : ${meta.objet} — ${fields.objetRedige || situation?.objet || situation?.title || ""}`.trim(),
    fields.reference ? `Référence : ${fields.reference}` : "",
    "",
    "Madame, Monsieur,",
    "",
    paragraphFor(templateId, fields, situation),
    "",
    "Je me fonde sur les textes suivants, dans leur version officielle en vigueur :",
    ...cites.map((c) => `— ${c}`),
    "",
    fields.demandeRedigee ? `En conséquence, ${lowerFirst(fields.demandeRedigee)}` : defaultDemand(templateId),
    "",
    fields.delaiReponse
      ? `Je vous demande de répondre sous ${fields.delaiReponse}.`
      : "Je vous demande de répondre sous quinze jours à compter de la réception de cette lettre.",
    "",
    "À défaut, je saisirai l'interlocuteur compétent indiqué dans mon dossier, et si besoin la juridiction compétente, en produisant cette lettre et les pièces jointes.",
    "",
    "Je vous prie d'agréer, Madame, Monsieur, l'expression de mes salutations distinguées.",
    "",
    line(fields.expediteurNom),
    "",
    "Pièces jointes :",
    fields.pieces ? fields.pieces : "— Bordereau des pièces numérotées",
  ]
    .filter((row, idx, arr) => !(row === "" && arr[idx - 1] === ""))
    .join("\n");

  return {
    ok: true,
    title: meta.title,
    text: body,
    html: `<pre class="letter">${escapeHtml(body)}</pre>`,
    citations: cites,
  };
}

function paragraphFor(templateId, fields, situation) {
  const faits = fields.exposeRedige
    ? String(fields.exposeRedige).trim()
    : "Les faits précis, avec leurs dates, sont détaillés dans les pièces jointes à ce courrier.";
  const intro = {
    "mise-en-demeure": "Par la présente, je vous mets en demeure d'exécuter vos obligations.",
    contestation: "Par la présente, je conteste la décision ou la demande suivante.",
    "recours-gracieux": "Par la présente, je forme un recours gracieux contre la décision suivante.",
    "recours-hierarchique": "Par la présente, je forme un recours hiérarchique contre la décision suivante.",
    resiliation: "Par la présente, je vous notifie la résiliation suivante.",
    reclamation: "Par la présente, je formule la réclamation suivante.",
    mediateur: "Par la présente, je saisis le médiateur compétent du litige suivant.",
    conciliateur: "Par la présente, je demande une conciliation au sujet du litige suivant.",
    "injonction-payer": "Ce document prépare une requête en injonction de payer. Il ne remplace pas le formulaire Cerfa lorsqu'un formulaire officiel est exigé.",
    plainte: "Par la présente, je dépose plainte pour les faits suivants.",
  };
  return `${intro[templateId] || "Par la présente, je vous écris au sujet de la situation suivante."}\n\n${faits}`;
}

function lowerFirst(text) {
  const t = String(text || "").trim();
  return t ? t.charAt(0).toLowerCase() + t.slice(1) : t;
}

function defaultDemand(templateId) {
  if (templateId === "resiliation") return "En conséquence, je vous demande de prendre acte de cette résiliation et de m'en confirmer la date d'effet par écrit.";
  if (templateId === "plainte") return "En conséquence, je vous demande d'enregistrer cette plainte et de m'en délivrer un récépissé.";
  return "En conséquence, je vous demande de faire cesser ce manquement et de régulariser la situation sans délai.";
}

function formatDate(iso) {
  if (!iso || iso.startsWith("2999")) return "date indiquée sur Légifrance";
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function letterToPdf(text, title = "Courrier") {
  const lines = wrapPdf(String(text || ""), 90);
  const pages = [];
  let current = [];
  let y = 780;
  const flush = () => {
    pages.push(current.join("\n"));
    current = [];
    y = 780;
  };
  current.push("BT /F1 14 Tf 50 800 Td (" + pdfEscape(title) + ") Tj ET");
  for (const row of lines) {
    if (y < 50) flush();
    current.push(`BT /F1 10 Tf 50 ${y} Td (${pdfEscape(row)}) Tj ET`);
    y -= 13;
  }
  if (current.length) pages.push(current.join("\n"));
  if (!pages.length) pages.push("");

  const objects = [];
  const pageIds = [];
  let nextId = 3;
  const fontId = 3 + pages.length * 2;
  for (let i = 0; i < pages.length; i++) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageIds.push(pageId);
    const stream = pages[i];
    objects.push({
      id: pageId,
      body: `${pageId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >> endobj\n`,
    });
    objects.push({
      id: contentId,
      body: `${contentId} 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj\n`,
    });
  }
  objects.push({
    id: fontId,
    body: `${fontId} 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> endobj\n`,
  });
  const kids = pageIds.map((id) => `${id} 0 R`).join(" ");
  const ordered = [
    { id: 1, body: "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" },
    { id: 2, body: `2 0 obj << /Type /Pages /Kids [${kids}] /Count ${pages.length} >> endobj\n` },
    ...objects,
  ].sort((a, b) => a.id - b.id);

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of ordered) {
    offsets[obj.id] = pdf.length;
    pdf += obj.body;
  }
  const xref = pdf.length;
  const size = fontId + 1;
  pdf += `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let i = 1; i < size; i++) {
    pdf += `${String(offsets[i] || 0).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer << /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return pdf;
}

function wrapPdf(text, width) {
  const out = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\t/g, " ");
    if (!line) {
      out.push("");
      continue;
    }
    let rest = line;
    while (rest.length > width) {
      let cut = rest.lastIndexOf(" ", width);
      if (cut < 20) cut = width;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut).trimStart();
    }
    out.push(rest);
  }
  return out;
}

function pdfEscape(value) {
  return toWinAnsi(value).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function toWinAnsi(value) {
  const map = {
    é: "\xE9", è: "\xE8", ê: "\xEA", ë: "\xEB", à: "\xE0", â: "\xE2", ä: "\xE4",
    ù: "\xF9", û: "\xFB", ü: "\xFC", ô: "\xF4", ö: "\xF6", î: "\xEE", ï: "\xEF",
    ç: "\xE7", É: "\xC9", È: "\xC8", À: "\xC0", Ç: "\xC7", Ù: "\xD9",
    "’": "'", "‘": "'", "“": '"', "”": '"', "–": "-", "—": "-", "€": "EUR",
    "œ": "oe", "Œ": "OE", "«": '"', "»": '"', " ": " ", "°": "\xB0", "º": "\xB0",
  };
  return String(value).replace(/[^\x20-\x7E]/g, (ch) => map[ch] || "?");
}
