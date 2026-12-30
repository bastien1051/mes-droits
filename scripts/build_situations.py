#!/usr/bin/env python3
"""Resolve situation article references against the imported LEGI corpus.

An article is kept only if an in-force official text with that number exists.
Deadline rules are kept only if the cited article text contains the duration wording.
"""

from __future__ import annotations

import json
import re
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from situations_catalog import SITUATIONS, TABS

ROOT = Path(__file__).resolve().parents[1]


def fold(value: str) -> str:
    import unicodedata
    s = unicodedata.normalize("NFD", (value or "").lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def norm_num(num: str) -> str:
    return (num or "").upper().replace(" ", "").replace(".", "").replace("ARTICLE", "")


DURATION_HINTS = {
    (5, "year"): ["cinq ans", "5 ans"],
    (3, "year"): ["trois ans", "3 ans"],
    (2, "year"): ["deux ans", "2 ans"],
    (1, "year"): ["un an", "1 an", "une année", "une annee"],
    (20, "year"): ["vingt ans", "20 ans", "vingt années"],
    (6, "year"): ["six ans", "6 ans", "six années"],
    (12, "month"): ["douze mois", "12 mois", "un an"],
    (2, "month"): ["deux mois", "2 mois"],
    (1, "month"): ["un mois", "1 mois"],
    (14, "day"): ["quatorze jours", "14 jours"],
}


def find_text(con, title: str):
    want = fold(title)
    rows = list(con.execute("SELECT id, title, full_title, slug, kind FROM texts"))
    exact = [r for r in rows if fold(r[1]) == want or fold(r[2] or "") == want]
    if exact:
        return exact[0]
    partial = [r for r in rows if want and (want in fold(r[1]) or want in fold(r[2] or "") or fold(r[1]) in want)]
    if len(partial) == 1:
        return partial[0]
    # Prefer the shortest title match to avoid annexes.
    if partial:
        partial.sort(key=lambda r: len(r[1]))
        return partial[0]
    return None


def find_article(con, text_id: str, num: str):
    nn = norm_num(num)
    row = con.execute(
        """
        SELECT id, num, date_debut, date_fin, section, texte, nota, code_title, text_id
        FROM articles
        WHERE (text_id=? OR text_id IN (SELECT cid FROM texts WHERE id=?))
          AND num_norm=?
        """,
        (text_id, text_id, nn),
    ).fetchone()
    if row:
        return row
    # Some numbers are stored with a leading article word or different punctuation.
    rows = con.execute(
        "SELECT id, num, date_debut, date_fin, section, texte, nota, code_title, text_id FROM articles WHERE text_id=?",
        (text_id,),
    ).fetchall()
    for r in rows:
        if norm_num(r[1]) == nn:
            return r
    return None


def duration_supported(texte: str, rule: dict) -> bool:
    hints = DURATION_HINTS.get((rule["duration"]["n"], rule["duration"]["unit"]), [])
    blob = fold(texte)
    return any(fold(h) in blob for h in hints)


def main() -> None:
    db = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/mes-droits-data/legi.sqlite")
    out = Path(sys.argv[2] if len(sys.argv) > 2 else ROOT / "public" / "data" / "situations.json")
    con = sqlite3.connect(db)
    resolved = []
    missing = []
    dropped_deadlines = []
    for sit in SITUATIONS:
        articles = []
        for ref in sit["articles"]:
            text = find_text(con, ref["code"])
            if not text:
                missing.append({"situation": sit["id"], "code": ref["code"], "num": ref["num"], "reason": "texte_introuvable"})
                continue
            art = find_article(con, text[0], ref["num"])
            if not art:
                missing.append({"situation": sit["id"], "code": ref["code"], "num": ref["num"], "reason": "article_introuvable", "matchedTitle": text[1]})
                continue
            articles.append(
                {
                    "id": art[0],
                    "num": art[1],
                    "dateDebut": art[2],
                    "dateFin": art[3],
                    "section": art[4] or "",
                    "codeTitle": art[7] or text[1],
                    "slug": text[3],
                    "legifrance": f"https://www.legifrance.gouv.fr/codes/article_lc/{art[0]}"
                    if text[4] == "code"
                    else f"https://www.legifrance.gouv.fr/loda/article_lc/{art[0]}",
                    "extrait": (art[5] or "")[:500],
                }
            )
        kept_deadlines = []
        for rule in sit.get("deadlines") or []:
            source_art = None
            for art in articles:
                if duration_supported(
                    con.execute("SELECT texte FROM articles WHERE id=?", (art["id"],)).fetchone()[0],
                    rule,
                ):
                    source_art = art
                    break
            if source_art:
                kept_deadlines.append(rule)
            else:
                dropped_deadlines.append({"situation": sit["id"], "label": rule["label"], "source": rule["source"]})
        item = dict(sit)
        item["articles"] = articles
        item["deadlines"] = kept_deadlines
        item["verified"] = len(articles) > 0
        if not articles:
            item["honestGap"] = (
                "Aucun article vérifié dans la base officielle ne correspond encore à cette fiche. "
                "L'application n'invente pas de texte. Utilisez les aides gratuites indiquées et Service-Public."
            )
        resolved.append(item)

    payload = {
        "tabs": TABS,
        "situations": resolved,
        "stats": {
            "situations": len(resolved),
            "verified": sum(1 for s in resolved if s["verified"]),
            "missingRefs": len(missing),
            "droppedDeadlines": len(dropped_deadlines),
        },
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    report = {"missing": missing, "droppedDeadlines": dropped_deadlines, "stats": payload["stats"]}
    (ROOT / "data").mkdir(parents=True, exist_ok=True)
    (ROOT / "data" / "verification-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(payload["stats"], ensure_ascii=False, indent=2))
    print("missing sample", json.dumps(missing[:30], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
