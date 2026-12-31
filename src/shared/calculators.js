// Official legal calculators (pure functions, shared between tests and browser)

export function calcIndemniteLicenciement({ salaireRef, annees = 0, mois = 0 }) {
  const sal = Number(salaireRef);
  const a = Math.max(0, Math.floor(Number(annees) || 0));
  const m = Math.max(0, Math.floor(Number(mois) || 0));
  if (!Number.isFinite(sal) || sal <= 0) {
    return { ok: false, error: "Indiquez un salaire mensuel brut de référence supérieur à 0 €." };
  }
  const totalMois = a * 12 + m;
  if (totalMois < 8) {
    return {
      ok: true,
      eligible: false,
      montant: 0,
      ancienneteMois: totalMois,
      detail: "L'indemnité légale de licenciement exige au moins 8 mois d'ancienneté ininterrompue (Code du travail, art. L1234-9).",
      formule: "Ancienneté < 8 mois → 0 € (vérifiez toutefois votre convention collective, qui peut être plus favorable).",
      articles: ["L1234-9", "R1234-1", "R1234-2"],
    };
  }
  const totalAnnees = totalMois / 12;
  const tranche1 = Math.min(totalAnnees, 10);
  const tranche2 = Math.max(0, totalAnnees - 10);
  const part1 = sal * 0.25 * tranche1;
  const part2 = sal * (1 / 3) * tranche2;
  const montant = Math.round((part1 + part2) * 100) / 100;
  const formule = tranche2 > 0
    ? `(${sal.toFixed(2)} € × 1/4 × 10 ans) + (${sal.toFixed(2)} € × 1/3 × ${tranche2.toFixed(2)} ans)`
    : `${sal.toFixed(2)} € × 1/4 × ${tranche1.toFixed(2)} ans`;
  return {
    ok: true,
    eligible: true,
    montant,
    part1: Math.round(part1 * 100) / 100,
    part2: Math.round(part2 * 100) / 100,
    ancienneteMois: totalMois,
    detail: "Calcul selon le minimum légal : 1/4 de mois de salaire par année jusqu'à 10 ans, puis 1/3 par année au-delà, au prorata des mois complets (Code du travail, art. L1234-9, R1234-1 et R1234-2).",
    formule,
    articles: ["L1234-9", "R1234-1", "R1234-2"],
  };
}

export function calcInteretLegal({ montant, tauxAnnuel, jours, majore = false }) {
  const cap = Number(montant);
  const taux = Number(tauxAnnuel);
  const j = Math.max(0, Math.floor(Number(jours) || 0));
  if (!Number.isFinite(cap) || cap <= 0) {
    return { ok: false, error: "Indiquez un montant dû supérieur à 0 €." };
  }
  if (!Number.isFinite(taux) || taux < 0) {
    return { ok: false, error: "Indiquez un taux d'intérêt annuel valide." };
  }
  if (j <= 0) {
    return { ok: false, error: "Indiquez un nombre de jours de retard supérieur à 0." };
  }
  const tauxEffectif = Math.round((taux + (majore ? 5 : 0)) * 100) / 100;
  const interets = Math.round(cap * (tauxEffectif / 100) * (j / 365) * 100) / 100;
  const total = Math.round((cap + interets) * 100) / 100;
  const formule = `${cap.toFixed(2)} € × ${tauxEffectif.toFixed(2)} % × (${j} jours / 365)`;
  return {
    ok: true,
    montant: cap,
    tauxEffectif,
    jours: j,
    majore: Boolean(majore),
    interets,
    total,
    formule,
    detail: majore
      ? "Taux légal majoré de 5 points applicable deux mois après une décision de justice exécutoire (Code monétaire et financier, art. L313-3)."
      : "Intérêts simples calculés au taux d'intérêt légal fixé par arrêté semestriel (Code monétaire et financier, art. L313-2).",
    articles: ["L313-2", "L313-3"],
  };
}
