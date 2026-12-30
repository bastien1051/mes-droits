import test from "node:test";
import assert from "node:assert/strict";
import { generateLetter, letterToPdf } from "../src/shared/letters.js";

const situation = { title: "Dépôt de garantie", summary: "Le dépôt doit être rendu." };
const articles = [{
  codeTitle: "Loi n° 89-462 du 6 juillet 1989",
  num: "22",
  dateDebut: "2014-03-27",
  texte: "Texte officiel de test uniquement pour le générateur.",
}];

test("génère une mise en demeure qui cite l'article fourni", () => {
  const letter = generateLetter("mise-en-demeure", {
    expediteurNom: "Alex Martin",
    destinataireNom: "M. Durand",
    faits: "Le dépôt n'a pas été rendu.",
    date: "30/12/2026",
  }, situation, articles);
  assert.equal(letter.ok, true);
  assert.match(letter.text, /article 22/);
  assert.match(letter.text, /Alex Martin/);
  assert.match(letter.text, /recommandée/);
});

test("refuse de générer une lettre sans article vérifié", () => {
  const letter = generateLetter("mise-en-demeure", {}, situation, []);
  assert.equal(letter.ok, false);
});

test("produit un PDF", () => {
  const pdf = letterToPdf("Bonjour\nArticle 22", "Courrier");
  assert.match(pdf, /^%PDF-1.4/);
  assert.match(pdf, /%%EOF/);
});
