/** Normalisation and synonym expansion for everyday French queries. */

const SYNONYMS = {
  licenciement: ["licenciement", "licencie", "renvoi", "vire", "viré"],
  employeur: ["patron", "employeur", "chef", "boss", "boite", "boulot", "salarie"],
  salaire: ["salaire", "bulletin", "pas paye", "pas payer", "paye", "paie", "remuneration", "rémunération", "fiche de paie"],
  loyer: ["loyer", "locataire", "location", "bail"],
  caution: ["caution", "depot de garantie", "dépôt de garantie"],
  expulsion: ["expulsion", "expulse", "conge", "congé", "quitter le logement"],
  banque: ["banque", "compte", "agios", "frais bancaires", "decouvert", "découvert"],
  fraude: ["fraude", "arnaque", "paiement non autorise", "paiement non autorisé", "carte volee", "carte volée"],
  chomage: ["chomage", "chômage", "france travail", "pole emploi", "pôle emploi", "are", "radiation"],
  amende: ["amende", "contravention", "pv", "fps", "forfait"],
  plainte: ["plainte", "porter plainte", "gendarmerie", "police", "victime"],
  divorce: ["divorce", "separation", "séparation", "pension", "garde"],
  impot: ["impot", "impôt", "impots", "impôts", "tresor", "trésor", "avis d imposition"],
  caf: ["caf", "apl", "rsa", "prime d activite", "allocation"],
  cpam: ["cpam", "securite sociale", "sécurité sociale", "arret maladie", "arrêt maladie", "ij"],
  assurance: ["assurance", "assureur", "sinistre", "franchise", "resiliation", "résiliation"],
  voisin: ["voisin", "voisinage", "bruit", "tapage", "nuisance"],
  electricite: ["electricite", "électricité", "edf", "engie", "facture energie", "coupure"],
  telephone: ["telephone", "téléphone", "internet", "operateur", "opérateur", "forfait mobile"],
  train: ["train", "sncf", "retard", "billet", "tgv"],
  avion: ["avion", "vol", "aerien", "aérien", "compagnie"],
  garantie: ["garantie legale", "garantie légale", "panne", "defectueux", "défectueux", "vice cache", "vice caché"],
  livraison: ["livraison", "colis", "non livre", "non livré", "retard livraison"],
  retractation: ["retractation", "rétractation", "annuler commande", "droit de retractation"],
  prudhommes: ["prudhommes", "prud'hommes", "conseil de prud"],
  huissier: ["huissier", "commissaire de justice", "saisie"],
  surendettement: ["surendettement", "surendette", "banque de france", "dossier de surendettement"],
};

export function fold(input) {
  return String(input || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function tokens(input) {
  const folded = fold(input);
  if (!folded) return [];
  return folded.split(/\s+/).filter((t) => t.length >= 2);
}

function hasPhrase(folded, phrase) {
  const p = fold(phrase);
  if (!p) return false;
  return (` ${folded} `).includes(` ${p} `);
}

export function expandQuery(input) {
  const folded = fold(input);
  const extra = [];
  for (const [canon, words] of Object.entries(SYNONYMS)) {
    if (words.some((w) => hasPhrase(folded, w))) extra.push(canon, ...words.map(fold));
  }
  return `${folded} ${extra.join(" ")}`.trim();
}

export function articleNumberFromQuery(input) {
  const raw = String(input || "").toUpperCase();
  const m = raw.match(/\b([LRD]\.?\s*\d[\dA-Z.-]*|\d{1,4}(?:-\d+)?)\b/);
  if (!m) return null;
  return m[1].replace(/\s+/g, "").replace(/\./g, "");
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
