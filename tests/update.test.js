import test from "node:test";
import assert from "node:assert/strict";
import {
  articleFromPiste,
  articleIsCurrent,
  extractServicePublicValues,
  extractTocArticleIds,
  newerThan,
  parseLegiIndex,
  runUpdate,
} from "../src/worker/update.js";

function memoryEnv(extra = {}) {
  const store = new Map();
  const writes = [];
  const queue = [];
  return {
    store,
    writes,
    queue,
    env: {
      STATE: {
        async get(k) { return store.get(k) ?? null; },
        async put(k, v) { store.set(k, v); },
        async delete(k) { store.delete(k); },
      },
      DB: {
        prepare(sql) {
          return {
            bind(...args) {
              return {
                async run() {
                  writes.push({ sql, args });
                  if (sql.includes("INSERT OR IGNORE INTO update_queue")) queue.push(args[0]);
                  if (sql.includes("DELETE FROM update_queue")) {
                    const index = queue.indexOf(args[0]);
                    if (index >= 0) queue.splice(index, 1);
                  }
                },
                async all() { return { results: queue.map((id) => ({ id })) }; },
                async first() { return { n: queue.length }; },
              };
            },
            async first() { return { n: queue.length }; },
            async all() { return { results: queue.map((id) => ({ id })) }; },
          };
        },
      },
      ASSETS: {
        async fetch(request) {
          const url = new URL(request.url);
          if (url.pathname === "/corpus/catalog.json") {
            return Response.json({ legiAppliedThrough: "LEGI_20261229-221310.tar.gz" });
          }
          if (url.pathname === "/data/watch-articles.json") {
            return Response.json({ ids: ["LEGIARTI000028806696"] });
          }
          return new Response("absent", { status: 404 });
        },
      },
      ...extra,
    },
  };
}

test("lit la liste officielle des incréments LEGI", () => {
  const html = '<a href="LEGI_20261229-221310.tar.gz">x</a><a href="LEGI_20261228-223934.tar.gz">y</a>';
  assert.deepEqual(parseLegiIndex(html), ["20261228-223934", "20261229-221310"]);
  assert.deepEqual(newerThan(["20261228-223934", "20261229-221310"], "20261228-223934"), ["20261229-221310"]);
});

test("lit un article PISTE sans inventer le texte", () => {
  const article = articleFromPiste({
    article: {
      id: "LEGIARTI000028806696",
      num: "22",
      etat: "VIGUEUR",
      dateDebut: "2014-03-27",
      dateFin: "2999-01-01",
      texte: "Texte officiel simulé.",
      context: { titresTM: [{ titre: "Loi n° 89-462 du 6 juillet 1989" }] },
    },
  });
  assert.equal(article.num, "22");
  assert.match(article.texte, /Texte officiel simulé/);
  assert.match(article.codeTitle, /1989/);
});

test("le travail de mise à jour garde la dernière bonne version si la source échoue", async () => {
  const { env, store } = memoryEnv();
  store.set("health:lastGood", JSON.stringify({ ok: true, kept: true }));
  const status = await runUpdate(env, {
    fetchImpl: async () => { throw new Error("source coupée"); },
  });
  assert.equal(status.ok, false);
  assert.equal(status.keptLastGood, true);
  assert.equal(status.legi.archivesParsed, false);
  assert.equal(JSON.parse(store.get("health:lastGood")).kept, true);
});

test("sans PISTE, le cron lit l'index et n'ouvre aucune archive", async () => {
  const { env, store } = memoryEnv();
  const seen = [];
  const status = await runUpdate(env, {
    fetchImpl: async (url) => {
      seen.push(String(url));
      if (String(url).endsWith("/LEGI/")) {
        return new Response('<a href="LEGI_20261230-010101.tar.gz">d</a>');
      }
      return new Response("archive", { status: 500 });
    },
  });
  assert.equal(status.legi.ok, true);
  assert.equal(status.legi.archivesParsed, false);
  assert.deepEqual(status.legi.pending, ["20261230-010101"]);
  assert.equal(status.mode, "sans-piste");
  assert.equal(seen.some((url) => url.includes(".tar.gz")), false);
  assert.equal(store.get("legi:last"), "20261229-221310");
});

test("avec PISTE, un article en file est écrit dans l'écart D1", async () => {
  const { env, store, writes, queue } = memoryEnv({
    PISTE_CLIENT_ID: "id",
    PISTE_CLIENT_SECRET: "secret",
  });
  store.set("update:step", "fetch");
  queue.push("LEGIARTI000028806696");
  const status = await runUpdate(env, {
    fetchImpl: async (url) => {
      if (String(url).includes("/oauth/token")) {
        return Response.json({ access_token: "tok", expires_in: 3600 });
      }
      if (String(url).includes("/consult/getArticle")) {
        return Response.json({
          article: {
            id: "LEGIARTI000028806696",
            num: "22",
            etat: "VIGUEUR",
            dateDebut: "2014-03-27",
            dateFin: "2999-01-01",
            texte: "Le dépôt de garantie est restitué.",
          },
        });
      }
      return new Response("no", { status: 404 });
    },
  });
  assert.equal(status.ok, true);
  assert.equal(status.legi.fetched, 1);
  assert.equal(writes.some((row) => row.sql.includes("article_delta")), true);
  assert.equal(queue.length, 0);
});

test("une fiche Service-Public met à jour une seule valeur", async () => {
  const { env, store } = memoryEnv();
  store.set("update:step", "values");
  const status = await runUpdate(env, {
    fetchImpl: async (url) => {
      assert.match(String(url), /F2300/);
      return new Response("<dc:title>Smic</dc:title> modified 2026-12-01 12,51 €");
    },
  });
  assert.equal(status.servicePublic.ok, true);
  const saved = JSON.parse(store.get("values:current"));
  assert.equal(saved.items.smic.modified, "2026-12-01");
});

test("garde un article en abrogation différée tant que la date de fin n'est pas atteinte", () => {
  assert.equal(articleIsCurrent({ etat: "ABROGE_DIFF", dateDebut: "2004-03-10", dateFin: "2029-01-01" }, "2026-12-30"), true);
  assert.equal(articleIsCurrent({ etat: "VIGUEUR_DIFF", dateDebut: "2029-01-01", dateFin: "2999-01-01" }, "2026-12-30"), false);
  assert.equal(articleIsCurrent({ etat: "ABROGE", dateDebut: "2004-03-10", dateFin: "2020-01-01" }, "2026-12-30"), false);
});

test("lit les montants d'une fiche Service-Public", () => {
  const values = extractServicePublicValues("<dc:title>Smic</dc:title> modified 2026-12-01 Smic horaire 12,51 €", "smic");
  assert.equal(values.modified, "2026-12-01");
  assert.ok(values.amounts.some((a) => a.includes("12,51")));
});

test("retient les articles d'un sommaire à partir de la date suivie", () => {
  const ids = extractTocArticleIds('{"id":"LEGIARTI000000000001","dateDebut":"2026-12-30"} {"id":"LEGIARTI000000000002","dateDebut":"2020-01-01"}', "2026-12-29");
  assert.deepEqual(ids, ["LEGIARTI000000000001"]);
});
