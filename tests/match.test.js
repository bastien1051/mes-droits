import test from "node:test";
import assert from "node:assert/strict";
import { matchSituations } from "../src/shared/match.js";

const situations = [
  { id: "logement-depot-garantie", tab: "logement", title: "Le propriétaire ne me rend pas le dépôt de garantie", summary: "Restitution de la caution", keywords: ["dépôt de garantie", "caution non rendue"] },
  { id: "travail-salaire", tab: "travail", title: "Mon employeur ne me paie pas mon salaire", summary: "Salaire impayé", keywords: ["salaire impayé", "pas payé"] },
  { id: "penal-plainte", tab: "penal", title: "Je veux porter plainte", summary: "Plainte", keywords: ["porter plainte", "commissariat"] },
];

test("trouve le dépôt de garantie à partir des mots de tous les jours", () => {
  const result = matchSituations(situations, "mon proprio garde ma caution");
  assert.equal(result.matches[0].id, "logement-depot-garantie");
});

test("ne renvoie que des situations du catalogue", () => {
  const result = matchSituations(situations, "salaire pas payé");
  assert.ok(result.matches.every((m) => situations.some((s) => s.id === m.id)));
});

test("reste vide si rien de vérifié ne correspond", () => {
  const result = matchSituations(situations, "recette de cuisine");
  assert.equal(result.matches.length, 0);
  assert.equal(result.confident, false);
});
