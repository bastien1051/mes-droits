#!/usr/bin/env python3
"""Import every French code in force, plus key standalone laws, from the official LEGI dump.

Source: https://echanges.dila.gouv.fr/OPENDATA/LEGI/
Licence Ouverte 2.0. Only articles whose official state is VIGUEUR are kept.
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import re
import sqlite3
import tarfile
import xml.etree.ElementTree as ET
from datetime import date
from pathlib import Path

TODAY = date.today().isoformat()

# Standalone laws that are not codes but are needed for everyday defence of rights.
# Matched on the official short title inside the LEGI dump. Identifiers are discovered, never invented.
KEY_LAW_PATTERNS = [
    re.compile(r"loi n°\s*89-462 du 6 juillet 1989", re.I),
    re.compile(r"loi n°\s*65-557 du 10 juillet 1965", re.I),
    re.compile(r"loi n°\s*78-17 du 6 janvier 1978", re.I),
    re.compile(r"loi n°\s*2005-102 du 11 février 2005", re.I),
    re.compile(r"loi n°\s*71-1130 du 31 décembre 1971", re.I),
    re.compile(r"loi n°\s*91-647 du 10 juillet 1991", re.I),
    re.compile(r"loi n°\s*2016-1547 du 18 novembre 2016", re.I),
    re.compile(r"loi organique n°\s*2011-333 du 29 mars 2011", re.I),
    re.compile(r"loi du 29 juillet 1881 sur la liberté de la presse", re.I),
]

FUNDAMENTAL_PATTERNS = [
    re.compile(r"^constitution du 4 octobre 1958", re.I),
    re.compile(r"^constitution du 27 octobre 1946", re.I),
    re.compile(r"^loi constitutionnelle n°\s*2005-205 du 1(?:er)? mars 2005", re.I),
    re.compile(r"^ordonnance n°\s*58-1067 du 7 novembre 1958", re.I),
]

KEY_DECREE_PATTERNS = [
    re.compile(r"^d[ée]cret n°\s*91-1197 du 27 novembre 1991", re.I),
    re.compile(r"^d[ée]cret n°\s*2023-552 du 30 juin 2023", re.I),
]

# VIGUEUR: applicable today.
# ABROGE_DIFF: still applicable today, repeal already scheduled (DATE_FIN).
# VIGUEUR_DIFF: published before its effective date; promote from DATE_DEBUT
# only if the official current version of the same article is not already present.
CURRENT_STATES = {"VIGUEUR", "ABROGE_DIFF"}


def applicable(etat: str, date_debut: str, date_fin: str, today: str = TODAY) -> bool:
    if (etat or "").strip() not in CURRENT_STATES:
        return False
    debut = (date_debut or "").strip()
    fin = (date_fin or "").strip()
    if debut and debut > today:
        return False
    if fin and not fin.startswith("2999") and fin <= today:
        return False
    return True


def local(tag: str) -> str:
    return tag.split("}", 1)[-1]


def text_of(el: ET.Element | None) -> str:
    if el is None:
        return ""
    parts: list[str] = []

    def walk(node: ET.Element) -> None:
        if node.text:
            parts.append(node.text)
        for child in list(node):
            name = local(child.tag).lower()
            if name in {"br", "p", "div", "li"}:
                parts.append("\n")
            walk(child)
            if child.tail:
                parts.append(child.tail)
            if name in {"p", "div", "li", "tr"}:
                parts.append("\n")

    walk(el)
    raw = "".join(parts)
    raw = raw.replace("\xa0", " ").replace("\u202f", " ")
    raw = re.sub(r"[ \t]+\n", "\n", raw)
    raw = re.sub(r"\n{3,}", "\n\n", raw)
    raw = re.sub(r"[ \t]{2,}", " ", raw)
    return raw.strip()


def find_child(el: ET.Element, name: str) -> ET.Element | None:
    for child in el.iter():
        if local(child.tag) == name:
            return child
    return None


def parse_article(xml_bytes: bytes) -> dict | None:
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError:
        return None
    meta = find_child(root, "META_ARTICLE")
    commun = find_child(root, "META_COMMUN")
    if meta is None or commun is None:
        return None
    etat = (find_child(meta, "ETAT").text or "").strip() if find_child(meta, "ETAT") is not None else ""
    num = (find_child(meta, "NUM").text or "").strip() if find_child(meta, "NUM") is not None else ""
    art_id = (find_child(commun, "ID").text or "").strip() if find_child(commun, "ID") is not None else ""
    date_debut = (find_child(meta, "DATE_DEBUT").text or "").strip() if find_child(meta, "DATE_DEBUT") is not None else ""
    date_fin = (find_child(meta, "DATE_FIN").text or "").strip() if find_child(meta, "DATE_FIN") is not None else ""
    contexte = find_child(root, "CONTEXTE")
    texte = None
    code_id = ""
    code_title = ""
    section = ""
    if contexte is not None:
        for child in contexte:
            if local(child.tag) == "TEXTE":
                texte = child
                code_id = child.attrib.get("cid", "")
                break
    if texte is not None:
        titles = [c for c in texte if local(c.tag) == "TITRE_TXT"]
        chosen = None
        for t in titles:
            debut = t.attrib.get("debut", "")
            fin = t.attrib.get("fin", "2999-01-01")
            if debut <= TODAY < fin or fin.startswith("2999"):
                chosen = t
        if chosen is None and titles:
            chosen = titles[-1]
        if chosen is not None:
            code_title = (chosen.text or "").strip()
            if not code_id:
                code_id = chosen.attrib.get("id_txt", "")
        # deepest current section title
        section_titles = []
        for tm in texte.iter():
            if local(tm.tag) == "TITRE_TM":
                debut = tm.attrib.get("debut", "")
                fin = tm.attrib.get("fin", "2999-01-01")
                if debut <= TODAY and (fin.startswith("2999") or fin > TODAY):
                    section_titles.append((tm.text or "").strip())
        if section_titles:
            section = " › ".join(section_titles[-3:])
    body = text_of(find_child(root, "BLOC_TEXTUEL"))
    nota = text_of(find_child(root, "NOTA"))
    if not art_id or not num:
        return None
    return {
        "id": art_id,
        "num": num,
        "etat": etat,
        "dateDebut": date_debut,
        "dateFin": date_fin,
        "codeId": code_id,
        "codeTitle": code_title,
        "section": section,
        "texte": body,
        "nota": nota,
    }


def parse_texte_version(xml_bytes: bytes) -> dict | None:
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError:
        return None
    commun = find_child(root, "META_COMMUN")
    spec = find_child(root, "META_TEXTE_VERSION")
    chron = find_child(root, "META_TEXTE_CHRONICLE")
    if commun is None:
        return None
    nature = ""
    nature_el = find_child(commun, "NATURE")
    if nature_el is not None and nature_el.text:
        nature = nature_el.text.strip()
    text_id = (find_child(commun, "ID").text or "").strip() if find_child(commun, "ID") is not None else ""
    title = ""
    full = ""
    etat = ""
    if spec is not None:
        t = find_child(spec, "TITRE")
        f = find_child(spec, "TITREFULL")
        e = find_child(spec, "ETAT")
        title = (t.text or "").strip() if t is not None and t.text else ""
        full = (f.text or "").strip() if f is not None and f.text else title
        etat = (e.text or "").strip() if e is not None and e.text else ""
    cid = ""
    if chron is not None:
        c = find_child(chron, "CID")
        if c is not None and c.text:
            cid = c.text.strip()
    return {
        "id": text_id,
        "cid": cid or text_id,
        "nature": nature,
        "title": title,
        "fullTitle": full,
        "etat": etat,
    }


def slugify(title: str) -> str:
    import unicodedata
    s = unicodedata.normalize("NFD", (title or "").lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = s.replace("'", " ").replace("’", " ")
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s[:80] or "texte"


def open_db(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        path.unlink()
    con = sqlite3.connect(path)
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA synchronous=OFF")
    con.executescript(
        """
        CREATE TABLE texts (
          id TEXT PRIMARY KEY,
          cid TEXT,
          kind TEXT NOT NULL,
          title TEXT NOT NULL,
          full_title TEXT,
          slug TEXT NOT NULL,
          etat TEXT,
          article_count INTEGER DEFAULT 0
        );
        CREATE TABLE articles (
          id TEXT PRIMARY KEY,
          text_id TEXT NOT NULL,
          num TEXT NOT NULL,
          num_norm TEXT NOT NULL,
          etat TEXT NOT NULL,
          date_debut TEXT,
          date_fin TEXT,
          section TEXT,
          texte TEXT NOT NULL,
          nota TEXT,
          code_title TEXT
        );
        CREATE INDEX idx_articles_text ON articles(text_id, num_norm);
        CREATE INDEX idx_articles_num ON articles(num_norm);
        """
    )
    return con


def norm_num(num: str) -> str:
    s = num.upper().replace(" ", "").replace(".", "")
    s = s.replace("ARTICLE", "")
    return s


def iter_tar_members(tar_path: Path):
    with tarfile.open(tar_path, "r:gz") as tar:
        for member in tar:
            if not member.isfile():
                continue
            yield member.name, tar.extractfile(member)


def wanted_tnc_kind(title: str) -> str | None:
    text = re.sub(r"\s+", " ", title or "").strip()
    if any(p.search(text) for p in FUNDAMENTAL_PATTERNS):
        return "fondamental"
    if any(p.search(text) for p in KEY_DECREE_PATTERNS):
        return "loi"
    # A decree or order that merely cites a key law is not the law itself.
    if re.match(r"^(décret|decret|arrêté|arrete)\b", text, re.I):
        return None
    if any(p.search(text) for p in KEY_LAW_PATTERNS):
        return "loi"
    return None


def wanted_law(title: str) -> bool:
    return wanted_tnc_kind(title) is not None


def import_archive(con: sqlite3.Connection, tar_path: Path, codes_only_paths: bool = True) -> dict:
    ensure_deferred_tables(con)
    stats = {"articles_seen": 0, "articles_kept": 0, "texts": 0, "skipped_xml": 0}
    # First pass is mixed in one stream: collect text metadata and in-force articles.
    pending_laws: dict[str, dict] = {}
    batch = []
    for name, fh in iter_tar_members(tar_path):
        if fh is None:
            continue
        norm = name.replace("\\", "/")
        is_code = "/code_en_vigueur/" in norm
        is_tnc = "/TNC_en_vigueur/" in norm
        if not (is_code or is_tnc):
            continue
        if norm.endswith(".xml") and "/texte/version/" in norm:
            info = parse_texte_version(fh.read())
            if not info:
                stats["skipped_xml"] += 1
                continue
            if is_code and info["nature"] == "CODE" and info["etat"] in {"VIGUEUR", "ABROGE_DIFF", "VIGUEUR_DIFF", ""}:
                # Keep codes even if etat is empty on some dumps; path already says en vigueur.
                if info["etat"] and info["etat"] not in {"VIGUEUR", "ABROGE_DIFF", "VIGUEUR_DIFF"}:
                    continue
                con.execute(
                    "INSERT OR REPLACE INTO texts(id, cid, kind, title, full_title, slug, etat) VALUES (?,?,?,?,?,?,?)",
                    (
                        info["cid"] or info["id"],
                        info["cid"],
                        "code",
                        info["title"] or info["fullTitle"],
                        info["fullTitle"],
                        slugify(info["title"] or info["fullTitle"]),
                        info["etat"] or "VIGUEUR",
                    ),
                )
                stats["texts"] += 1
            elif is_tnc and wanted_tnc_kind(info["fullTitle"] or info["title"]):
                tnc_kind = wanted_tnc_kind(info["fullTitle"] or info["title"]) or "loi"
                pending_laws[info["cid"] or info["id"]] = info
                con.execute(
                    "INSERT OR REPLACE INTO texts(id, cid, kind, title, full_title, slug, etat) VALUES (?,?,?,?,?,?,?)",
                    (
                        info["cid"] or info["id"],
                        info["cid"],
                        tnc_kind,
                        info["title"] or info["fullTitle"],
                        info["fullTitle"],
                        slugify(info["title"] or info["fullTitle"]),
                        info["etat"] or "VIGUEUR",
                    ),
                )
                stats["texts"] += 1
        elif norm.endswith(".xml") and "/article/" in norm:
            if not (is_code or is_tnc):
                continue
            stats["articles_seen"] += 1
            art = parse_article(fh.read())
            if not art:
                stats["skipped_xml"] += 1
                continue
            if is_tnc and not wanted_law(art["codeTitle"]):
                continue
            if art["etat"] == "VIGUEUR_DIFF":
                track_deferred(con, art)
            track_expired(con, art)
            if not applicable(art["etat"], art["dateDebut"], art["dateFin"]):
                continue
            if is_code and art["codeTitle"] and not art["codeTitle"].lower().startswith("code") and "livre des procédures fiscales" not in art["codeTitle"].lower():
                # Path is authoritative for codes; keep anyway.
                pass
            text_id = art["codeId"]
            if not text_id:
                continue
            batch.append(art)
            if len(batch) >= 500:
                flush_articles(con, batch)
                stats["articles_kept"] += len(batch)
                batch.clear()
        if stats["articles_seen"] and stats["articles_seen"] % 20000 == 0:
            print(f"  scanned {stats['articles_seen']} article files, kept {stats['articles_kept']}", flush=True)
    if batch:
        flush_articles(con, batch)
        stats["articles_kept"] += len(batch)
    con.commit()
    return stats


def ensure_deferred_tables(con: sqlite3.Connection) -> None:
    con.execute("CREATE TABLE IF NOT EXISTS deferred_articles (id TEXT PRIMARY KEY, payload TEXT NOT NULL)")
    con.execute("CREATE TABLE IF NOT EXISTS expired_sections (text_id TEXT, num_norm TEXT, section TEXT, date_fin TEXT)")
    con.execute("CREATE INDEX IF NOT EXISTS idx_expired_sections ON expired_sections(text_id, num_norm)")


DEFERRED_IDS: set[str] = set()


def track_deferred(con: sqlite3.Connection, art: dict) -> None:
    """Keep the latest deferred version until every incremental archive has been applied."""
    if art["etat"] == "VIGUEUR_DIFF" and art["dateDebut"] and art["codeId"]:
        con.execute(
            "INSERT OR REPLACE INTO deferred_articles(id, payload) VALUES (?, ?)",
            (art["id"], json.dumps(art, ensure_ascii=False)),
        )
        DEFERRED_IDS.add(art["id"])
    else:
        forget_deferred(con, art["id"])


def forget_deferred(con: sqlite3.Connection, art_id: str) -> None:
    if art_id in DEFERRED_IDS:
        con.execute("DELETE FROM deferred_articles WHERE id=?", (art_id,))
        DEFERRED_IDS.discard(art_id)


def promote_deferred(con: sqlite3.Connection, today: str = TODAY) -> int:
    """Use official effective dates when DILA publishes the status change later."""
    ensure_deferred_tables(con)
    aliases: dict[str, set[str]] = {}
    for tid, cid in con.execute("SELECT id, cid FROM texts"):
        group = {x for x in (tid, cid) if x}
        for x in group:
            aliases.setdefault(x, set()).update(group)

    def existing(art):
        result = []
        for tid in aliases.get(art["codeId"], {art["codeId"]}):
            result.extend(con.execute(
                "SELECT id, COALESCE(section, '') FROM articles WHERE text_id=? AND num_norm=?",
                (tid, norm_num(art["num"])),
            ).fetchall())
        return result

    candidates = [json.loads(r[0]) for r in con.execute("SELECT payload FROM deferred_articles")]
    candidates.sort(key=lambda a: (a["dateDebut"], a["id"]), reverse=True)
    promoted = []
    for art in candidates:
        debut, fin = art["dateDebut"], art["dateFin"]
        if debut > today or (fin and not fin.startswith("2999") and fin <= today):
            continue
        if con.execute("SELECT 1 FROM articles WHERE id=?", (art["id"],)).fetchone():
            continue
        current = existing(art)
        if current:
            # Some annexes share a number but are distinct texts in different sections.
            section = art.get("section") or ""
            replaced_annex = False
            if section and art["num"].lower().startswith("annexe"):
                for tid in aliases.get(art["codeId"], {art["codeId"]}):
                    if con.execute(
                        "SELECT 1 FROM expired_sections WHERE text_id=? AND num_norm=? AND section=? AND date_fin=?",
                        (tid, norm_num(art["num"]), section, debut),
                    ).fetchone():
                        replaced_annex = True
                        break
            if not replaced_annex or any(r[1] == section for r in current):
                continue
        new_art = dict(art)
        new_art["etat"] = "ABROGE_DIFF" if fin and not fin.startswith("2999") else "VIGUEUR"
        flush_articles(con, [new_art])
        promoted.append(art["id"])
    con.commit()
    return len(promoted)


def track_expired(con: sqlite3.Connection, art: dict) -> None:
    fin = art.get("dateFin") or ""
    if fin and fin <= TODAY and art["num"].lower().startswith("annexe") and art["codeId"]:
        con.execute(
            "INSERT INTO expired_sections(text_id, num_norm, section, date_fin) VALUES (?,?,?,?)",
            (art["codeId"], norm_num(art["num"]), art.get("section") or "", fin),
        )


def flush_articles(con: sqlite3.Connection, batch: list[dict]) -> None:
    con.executemany(
        """
        INSERT OR REPLACE INTO articles(id, text_id, num, num_norm, etat, date_debut, date_fin, section, texte, nota, code_title)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)
        """,
        [
            (
                a["id"],
                a["codeId"],
                a["num"],
                norm_num(a["num"]),
                a["etat"],
                a["dateDebut"],
                a["dateFin"],
                a["section"],
                a["texte"],
                a["nota"],
                a["codeTitle"],
            )
            for a in batch
        ],
    )


def apply_incremental(con: sqlite3.Connection, tar_path: Path) -> dict:
    """Apply one LEGI incremental dump: new versions, repeals, deletions."""
    ensure_deferred_tables(con)
    stats = {"upserts": 0, "removed": 0, "deletions": 0}
    known = {row[0] for row in con.execute("SELECT id FROM texts")}
    known_cids = {row[0] for row in con.execute("SELECT cid FROM texts WHERE cid IS NOT NULL")}
    with tarfile.open(tar_path, "r:gz") as tar:
        for member in tar:
            if not member.isfile():
                continue
            name = member.name.replace("\\", "/")
            fh = tar.extractfile(member)
            if fh is None:
                continue
            if name.endswith("liste_suppression_legi.dat"):
                for line in fh.read().decode("utf-8", "replace").splitlines():
                    line = line.strip()
                    m = re.search(r"(LEGIARTI\d+)", line)
                    if m:
                        forget_deferred(con, m.group(1))
                        cur = con.execute("DELETE FROM articles WHERE id=?", (m.group(1),))
                        stats["deletions"] += cur.rowcount
                continue
            if not name.endswith(".xml") or "/article/" not in name:
                # A code newly published or retitled can appear as a texte version.
                if name.endswith(".xml") and "/texte/version/" in name and "/code_en_vigueur/" in name:
                    info = parse_texte_version(fh.read())
                    if info and info["nature"] == "CODE":
                        con.execute(
                            "INSERT OR REPLACE INTO texts(id, cid, kind, title, full_title, slug, etat) VALUES (?,?,?,?,?,?,?)",
                            (
                                info["cid"] or info["id"],
                                info["cid"],
                                "code",
                                info["title"] or info["fullTitle"],
                                info["fullTitle"],
                                slugify(info["title"] or info["fullTitle"]),
                                info["etat"] or "VIGUEUR",
                            ),
                        )
                        known.add(info["cid"] or info["id"])
                continue
            art = parse_article(fh.read())
            if not art:
                continue
            text_id = art["codeId"]
            watched = text_id in known or text_id in known_cids or wanted_law(art["codeTitle"])
            if not watched:
                # Also accept articles whose path is under a known code folder.
                watched = any(k and k in name for k in known)
            if not watched:
                forget_deferred(con, art["id"])
                continue
            track_deferred(con, art)
            track_expired(con, art)
            if applicable(art["etat"], art["dateDebut"], art["dateFin"]):
                flush_articles(con, [art])
                stats["upserts"] += 1
            else:
                cur = con.execute("DELETE FROM articles WHERE id=?", (art["id"],))
                stats["removed"] += cur.rowcount
                # A newer applicable version of the same number arrives as its own file.
    con.commit()
    return stats


def refresh_counts(con: sqlite3.Connection) -> None:
    con.execute(
        """
        UPDATE texts SET article_count = (
          SELECT COUNT(*) FROM articles WHERE articles.text_id = texts.id OR articles.text_id = texts.cid
        )
        """
    )
    # Drop texts that ended with no in-force article and are not codes we still want listed.
    con.commit()


def export_corpus(con: sqlite3.Connection, out_dir: Path, snapshot: dict) -> dict:
    if out_dir.exists():
        for child in out_dir.rglob("*"):
            if child.is_file():
                child.unlink()
    out_dir.mkdir(parents=True, exist_ok=True)
    articles_dir = out_dir / "articles"
    toc_dir = out_dir / "toc"
    search_dir = out_dir / "search"
    lookup_dir = out_dir / "lookup"
    keys_dir = out_dir / "keys"
    numbers_dir = out_dir / "numbers"
    for d in (articles_dir, toc_dir, search_dir, lookup_dir, keys_dir, numbers_dir):
        d.mkdir(parents=True, exist_ok=True)

    texts = []
    for row in con.execute(
        "SELECT id, cid, kind, title, full_title, slug, etat, article_count FROM texts ORDER BY kind, title"
    ):
        texts.append(
            {
                "id": row[0],
                "cid": row[1],
                "kind": row[2],
                "title": row[3],
                "fullTitle": row[4],
                "slug": row[5],
                "etat": row[6],
                "articleCount": row[7],
            }
        )

    sizes = {
        "articleBytes": 0,
        "tocBytes": 0,
        "searchBytes": 0,
        "lookupBytes": 0,
        "files": 0,
    }
    shard_limit = 350_000  # stay well under the 25 MiB static file limit, even before gzip

    postings: dict[str, list[str]] = {}
    id_to_shard: dict[str, str] = {}
    numbers: dict[str, list[dict]] = {}

    for text in texts:
        rows = list(
            con.execute(
                """
                SELECT id, num, num_norm, date_debut, date_fin, section, texte, nota, code_title, etat
                FROM articles
                WHERE text_id=? OR text_id=?
                ORDER BY num
                """,
                (text["id"], text["cid"] or text["id"]),
            )
        )
        # Stable legal order: keep SQL order then sort by a natural key.
        rows.sort(key=lambda r: natural_key(r[1]))
        toc = []
        shard = []
        shard_bytes = 2
        shard_idx = 0
        keys = {}

        def flush_shard():
            nonlocal shard, shard_bytes, shard_idx
            if not shard:
                return
            payload = json.dumps(shard, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            path = articles_dir / f"{text['slug']}-{shard_idx:03d}.json"
            path.write_bytes(payload)
            sizes["articleBytes"] += len(payload)
            sizes["files"] += 1
            shard_name = f"{text['slug']}-{shard_idx:03d}"
            for item in shard:
                id_to_shard[item["id"]] = shard_name
            shard = []
            shard_bytes = 2
            shard_idx += 1

        for r in rows:
            item = {
                "id": r[0],
                "num": r[1],
                "dateDebut": r[3],
                "dateFin": r[4],
                "section": r[5] or "",
                "texte": r[6] or "",
                "nota": r[7] or "",
                "codeTitle": r[8] or text["title"],
                "etat": r[9] or "VIGUEUR",
                "slug": text["slug"],
            }
            encoded = json.dumps(item, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            if shard and shard_bytes + len(encoded) > shard_limit:
                flush_shard()
            shard.append(item)
            shard_bytes += len(encoded) + 1
            toc.append({"id": r[0], "num": r[1], "section": r[5] or "", "dateDebut": r[3], "etat": r[9] or ""})
            keys[r[2]] = r[0]
            numbers.setdefault(r[2], []).append(
                {"id": r[0], "num": r[1], "slug": text["slug"], "title": text["title"]}
            )
            # Full official text, so a search can find a word that is not in the opening lines.
            for token in tokens_for_index(r[1] + " " + (r[5] or "") + " " + (r[6] or "")):
                postings.setdefault(token, []).append(r[0])
        flush_shard()
        text["shards"] = shard_idx
        text["articleCount"] = len(rows)
        toc_payload = json.dumps({"text": text, "articles": toc}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        (toc_dir / f"{text['slug']}.json").write_bytes(toc_payload)
        sizes["tocBytes"] += len(toc_payload)
        sizes["files"] += 1
        key_payload = json.dumps(keys, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        (keys_dir / f"{text['slug']}.json").write_bytes(key_payload)
        sizes["lookupBytes"] += len(key_payload)
        sizes["files"] += 1
        text["shardMapFile"] = f"toc/{text['slug']}.json"

    lookup_buckets: dict[str, dict[str, str]] = {}
    for art_id, shard_name in id_to_shard.items():
        bucket = (art_id[-2:] if len(art_id) >= 2 else art_id).lower()
        lookup_buckets.setdefault(bucket, {})[art_id] = shard_name
    for bucket, mapping in lookup_buckets.items():
        raw = json.dumps(mapping, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        (lookup_dir / f"{bucket}.json").write_bytes(raw)
        sizes["lookupBytes"] += len(raw)
        sizes["files"] += 1

    number_buckets: dict[str, dict[str, list]] = {}
    for num, hits in numbers.items():
        prefix = (num[:2] if len(num) >= 2 else (num + "_")).lower()
        prefix = re.sub(r"[^a-z0-9_]", "_", prefix)
        number_buckets.setdefault(prefix, {})[num] = hits
    for prefix, mapping in number_buckets.items():
        raw = json.dumps(mapping, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        (numbers_dir / f"{prefix}.json").write_bytes(raw)
        sizes["lookupBytes"] += len(raw)
        sizes["files"] += 1

    # Search index sharded by first two characters of token.
    buckets: dict[str, dict[str, list[str]]] = {}
    for token, ids in postings.items():
        # Cap very common tokens; they are poor search keys.
        if len(ids) > 8000:
            continue
        prefix = (token[:2] if len(token) >= 2 else token + "_").ljust(2, "_")
        buckets.setdefault(prefix, {})[token] = ids
    search_files = []
    for prefix, mapping in buckets.items():
        payload = json.dumps(mapping, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        # If a bucket is huge, split by third character.
        if len(payload) > 1_500_000:
            sub: dict[str, dict[str, list[str]]] = {}
            for token, ids in mapping.items():
                key = (token[:3] if len(token) >= 3 else token).ljust(3, "_")
                sub.setdefault(key, {})[token] = ids
            for key, submap in sub.items():
                raw = json.dumps(submap, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
                (search_dir / f"{key}.json").write_bytes(raw)
                sizes["searchBytes"] += len(raw)
                sizes["files"] += 1
                search_files.append(f"{key}.json")
        else:
            (search_dir / f"{prefix}.json").write_bytes(payload)
            sizes["searchBytes"] += len(payload)
            sizes["files"] += 1
            search_files.append(f"{prefix}.json")
    manifest = json.dumps({"files": sorted(search_files)}, separators=(",", ":")).encode("utf-8")
    (search_dir / "manifest.json").write_bytes(manifest)
    sizes["searchBytes"] += len(manifest)
    sizes["files"] += 1

    catalog = {
        "generatedAt": snapshot.get("generatedAt"),
        "legiSnapshot": snapshot.get("legiSnapshot"),
        "legiAppliedThrough": snapshot.get("legiAppliedThrough"),
        "source": "https://echanges.dila.gouv.fr/OPENDATA/LEGI/",
        "licence": "Licence Ouverte 2.0",
        "texts": texts,
        "articleCount": sum(t["articleCount"] for t in texts),
        "codeCount": sum(1 for t in texts if t["kind"] == "code"),
        "lawCount": sum(1 for t in texts if t["kind"] == "loi"),
        "fundamentalCount": sum(1 for t in texts if t["kind"] == "fondamental"),
        "europeCount": sum(1 for t in texts if t["kind"] == "europe"),
    }
    catalog_bytes = json.dumps(catalog, ensure_ascii=False, indent=2).encode("utf-8")
    (out_dir / "catalog.json").write_bytes(catalog_bytes)
    sizes["catalogBytes"] = len(catalog_bytes)
    sizes["files"] += 1
    sizes["totalBytes"] = (
        sizes["articleBytes"]
        + sizes["tocBytes"]
        + sizes["searchBytes"]
        + sizes["catalogBytes"]
        + sizes["lookupBytes"]
    )
    sizes["totalMiB"] = round(sizes["totalBytes"] / (1024 * 1024), 2)
    (out_dir / "sizes.json").write_text(json.dumps(sizes, indent=2), encoding="utf-8")
    return {"catalog": catalog, "sizes": sizes}


def natural_key(num: str):
    parts = re.split(r"(\d+)", num or "")
    key = []
    for p in parts:
        if p.isdigit():
            key.append((0, int(p)))
        else:
            key.append((1, p.upper()))
    return key


STOP = {
    "les", "des", "une", "dans", "pour", "par", "sur", "pas", "que", "qui", "aux", "avec", "est", "son", "ses",
    "leur", "plus", "tout", "tous", "cette", "cet", "ces", "elle", "ils", "nous", "vous", "dont", "mais",
    "ou", "donc", "car", "ni", "the", "and", "article", "articles", "code", "loi", "etre", "avoir", "fait",
    "peut", "doit", "sont", "ete", "aux", "auxquels", "lorsque", "ainsi", "entre", "apres", "avant", "sous",
}


def tokens_for_index(text: str) -> set[str]:
    import unicodedata
    s = unicodedata.normalize("NFD", (text or "").lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    found = set()
    for tok in re.findall(r"[a-z0-9]{3,}", s):
        if tok in STOP:
            continue
        found.add(tok)
    return found


def import_extra_texts(con: sqlite3.Connection, extra_dir: Path) -> int:
    if not extra_dir.exists():
        return 0
    count = 0
    for p in sorted(extra_dir.glob("*.json")):
        data = json.loads(p.read_text(encoding="utf-8"))
        tid = data["id"]
        con.execute(
            "INSERT OR REPLACE INTO texts(id, cid, kind, title, full_title, slug, etat) VALUES (?,?,?,?,?,?,?)",
            (tid, data.get("cid") or tid, data.get("kind") or "fondamental", data["title"], data.get("fullTitle") or data["title"], data["slug"], data.get("etat") or "VIGUEUR"),
        )
        batch = []
        for a in data.get("articles") or []:
            batch.append((
                a["id"],
                tid,
                a["num"],
                norm_num(a["num"]),
                a.get("etat") or "VIGUEUR",
                a.get("dateDebut") or "",
                a.get("dateFin") or "",
                a.get("section") or "",
                a.get("texte") or "",
                a.get("nota") or (f"Source : {data['source']} ({data.get('sourceDate', '')})" if data.get("source") else ""),
                data["title"],
            ))
        con.executemany(
            "INSERT OR REPLACE INTO articles(id, text_id, num, num_norm, etat, date_debut, date_fin, section, texte, nota, code_title) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            batch,
        )
        count += 1
        print(f"  extra text {data['slug']}: {len(batch)} articles", flush=True)
    con.commit()
    return count


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--global-dump", required=True)
    parser.add_argument("--increments", default="")
    parser.add_argument("--db", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--snapshot-name", default="")
    args = parser.parse_args()

    db_path = Path(args.db)
    con = open_db(db_path)
    DEFERRED_IDS.clear()
    print("Importing global dump", args.global_dump, flush=True)
    stats = import_archive(con, Path(args.global_dump))
    print("global stats", stats, flush=True)

    applied = []
    if args.increments:
        inc_dir = Path(args.increments)
        files = sorted(inc_dir.glob("LEGI_*.tar.gz"))
        for path in files:
            print("Applying", path.name, flush=True)
            st = apply_incremental(con, path)
            print(" ", st, flush=True)
            applied.append(path.name)

    print("Deferred articles now in force:", promote_deferred(con), flush=True)
    refresh_counts(con)
    # Keep every code in force, plus only the key standalone laws.
    # Incremental dumps can mention decrees that cite those laws; they are not part of the corpus.
    for text_id, title, kind in list(con.execute("SELECT id, COALESCE(NULLIF(full_title, ''), title), kind FROM texts")):
        if kind == "code":
            continue
        if not wanted_law(title or ""):
            con.execute("DELETE FROM articles WHERE text_id=?", (text_id,))
            con.execute("DELETE FROM texts WHERE id=?", (text_id,))
    con.execute(
        """
        DELETE FROM articles
        WHERE text_id NOT IN (SELECT id FROM texts)
          AND text_id NOT IN (SELECT cid FROM texts WHERE cid IS NOT NULL)
        """
    )
    refresh_counts(con)

    snapshot = {
        "generatedAt": TODAY,
        "legiSnapshot": args.snapshot_name or Path(args.global_dump).name,
        "legiAppliedThrough": applied[-1] if applied else None,
    }
    extra_dir = Path(__file__).resolve().parents[1] / "data" / "extra_texts"
    import_extra_texts(con, extra_dir)
    result = export_corpus(con, Path(args.out), snapshot)
    print(json.dumps({"catalog": {k: result["catalog"][k] for k in ("codeCount", "lawCount", "articleCount", "legiSnapshot", "legiAppliedThrough")}, "sizes": result["sizes"]}, indent=2))
    con.close()


if __name__ == "__main__":
    main()
