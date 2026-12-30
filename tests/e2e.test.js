import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import fs from "node:fs";

const ready = fs.existsSync(new URL("../public/data/situations.json", import.meta.url));

test("parcours principal : accueil, analyse, lettre", { skip: !ready }, async () => {
  const child = spawn(process.execPath, ["scripts/dev-server.mjs"], {
    cwd: new URL("..", import.meta.url),
    env: { ...process.env, PORT: "8799" },
    stdio: "pipe",
  });
  try {
    let up = false;
    for (let i = 0; i < 30; i++) {
      try {
        const res = await fetch("http://127.0.0.1:8799/");
        if (res.ok) { up = true; break; }
      } catch {}
      await sleep(200);
    }
    assert.equal(up, true);
    const home = await (await fetch("http://127.0.0.1:8799/")).text();
    assert.match(home, /Mes Droits/);
    const situations = await (await fetch("http://127.0.0.1:8799/data/situations.json")).json();
    assert.ok(situations.situations.length >= 150);
    assert.ok(situations.situations.every((s) => s.verified && s.articles.length >= 1));
    const catalog = await (await fetch("http://127.0.0.1:8799/corpus/catalog.json")).json();
    assert.equal(catalog.codeCount, 76);
    assert.ok(catalog.articleCount > 150000);
    const cpp = catalog.texts.find((t) => t.title === "Code de procédure pénale");
    assert.ok(cpp && cpp.articleCount > 1000);
    const keys = await (await fetch(`http://127.0.0.1:8799/corpus/keys/${cpp.slug}.json`)).json();
    assert.ok(keys["40"], "article 40 du code de procédure pénale");
    const { matchSituations } = await import("../src/shared/match.js");
    const { generateLetter } = await import("../src/shared/letters.js");
    const match = matchSituations(situations.situations, "le propriétaire ne rend pas le dépôt de garantie");
    assert.ok(match.matches.length >= 1);
    const situation = situations.situations.find((item) => item.id === match.matches[0].id);
    assert.ok(situation.articles.length >= 1);
    const letterBody = generateLetter("mise-en-demeure", {
      expediteurNom: "Camille Bernard",
      faits: "Caution non rendue",
      destinataireNom: "Bailleur",
    }, situation, situation.articles.map((article) => ({ ...article, texte: article.extrait })));
    assert.equal(letterBody.ok, true);
    assert.match(letterBody.text, /article/i);
    const health = await (await fetch("http://127.0.0.1:8799/api/health")).json();
    assert.equal(health.ok, true);
    assert.equal(health.archivesParsedByCron, false);
    assert.equal(health.storage.r2, false);
  } finally {
    child.kill("SIGTERM");
  }
});
