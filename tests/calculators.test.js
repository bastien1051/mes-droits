import test from "node:test";
import assert from "node:assert/strict";
import { calcIndemniteLicenciement, calcInteretLegal } from "../src/shared/calculators.js";

test("indemnité de licenciement : moins de 8 mois non éligible", () => {
  const r = calcIndemniteLicenciement({ salaireRef: 2400, annees: 0, mois: 7 });
  assert.equal(r.ok, true);
  assert.equal(r.eligible, false);
  assert.equal(r.montant, 0);
});

test("indemnité de licenciement : 8 mois exacts", () => {
  const r = calcIndemniteLicenciement({ salaireRef: 2400, annees: 0, mois: 8 });
  assert.equal(r.ok, true);
  assert.equal(r.eligible, true);
  assert.equal(r.montant, 400); // 2400 * 0.25 * (8/12)
});

test("indemnité de licenciement : 5 ans", () => {
  const r = calcIndemniteLicenciement({ salaireRef: 2000, annees: 5, mois: 0 });
  assert.equal(r.montant, 2500);
});

test("indemnité de licenciement : 12 ans et 6 mois (tranche 1/4 puis 1/3)", () => {
  // 10 ans * 1/4 * 3000 = 7500 ; 2.5 ans * 1/3 * 3000 = 2500 => 10000
  const r = calcIndemniteLicenciement({ salaireRef: 3000, annees: 12, mois: 6 });
  assert.equal(r.montant, 10000);
  assert.equal(r.part1, 7500);
  assert.equal(r.part2, 2500);
});

test("intérêt légal simple", () => {
  const r = calcInteretLegal({ montant: 1000, tauxAnnuel: 6.84, jours: 365, majore: false });
  assert.equal(r.ok, true);
  assert.equal(r.interets, 68.4);
  assert.equal(r.total, 1068.4);
});

test("intérêt légal majoré (+5 points)", () => {
  const r = calcInteretLegal({ montant: 1000, tauxAnnuel: 6.84, jours: 365, majore: true });
  assert.equal(r.ok, true);
  assert.equal(r.tauxEffectif, 11.84);
  assert.equal(r.interets, 118.4);
  assert.equal(r.total, 1118.4);
});
