#!/usr/bin/env python3
"""Reconstruit les conventions collectives (KALI) de Mes Droits.

Télécharge le stock global KALI Freemium de la DILA (miroir GitHub d'abord,
DILA en secours) puis tous les incréments publiés ensuite, applique les
ajouts, modifications et suppressions, et écrit public/data/kali au même
format que les fichiers déjà en ligne (articles en vigueur uniquement).

En cas d'échec (téléchargement, lecture, moins de 20 conventions ou IDCC 16
absent), les fichiers existants ne sont pas modifiés et le script sort avec
le code 2 : la CI conserve alors la version déjà présente dans le dépôt.
"""
import argparse
import datetime as dt
import json
import os
import re
import shutil
import sys
import tarfile
import tempfile
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

KALI_INDEX = "https://echanges.dila.gouv.fr/OPENDATA/KALI/"
MIRROR = "https://github.com/bastien1051/mes-droits/releases/download/legi-mirror/"
SOURCE = "DILA KALI Open Data (echanges.dila.gouv.fr/OPENDATA/KALI/)"

TARGET_IDCCS = [
    "0016", "3248", "1486", "2216", "1979", "1597", "1090", "2264", "2098",
    "1516", "3127", "2511", "1517", "0573", "2941", "1501", "3043", "0044",
    "1702", "2120", "1480", "0018", "0843", "1672",
]
TARGET_SET = set(TARGET_IDCCS)
VALID_STATES = {"VIGUEUR", "VIGUEUR_ETEN", "VIGUEUR_NON_ETEN"}
UA = {"User-Agent": "mes-droits-kali-builder"}


def log(msg):
    print(msg, flush=True)


def fetch(url, dest=None, retries=5):
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=120) as resp:
                if dest is None:
                    return resp.read()
                tmp = Path(str(dest) + ".part")
                with open(tmp, "wb") as out:
                    shutil.copyfileobj(resp, out, 1024 * 1024)
                expected = resp.headers.get("Content-Length")
                if expected and tmp.stat().st_size != int(expected):
                    raise IOError(f"taille inattendue pour {url}")
                tmp.replace(dest)
                return dest
        except Exception as exc:  # noqa: BLE001
            last = exc
            log(f"  tentative {attempt + 1} échouée pour {url} : {exc}")
    raise RuntimeError(f"téléchargement impossible : {url} ({last})")


def stamp(name):
    m = re.search(r"(\d{8})-(\d{6})", name)
    return m.group(1) + m.group(2) if m else ""


def download_all(cache: Path):
    cache.mkdir(parents=True, exist_ok=True)
    (cache / "increments").mkdir(exist_ok=True)
    html = fetch(KALI_INDEX).decode("utf-8", "replace")
    globals_ = sorted(set(re.findall(r"Freemium_kali_global_\d{8}-\d{6}\.tar\.gz", html)))
    if not globals_:
        raise RuntimeError("stock global KALI introuvable dans l'index DILA")
    global_name = globals_[-1]
    gpath = cache / global_name
    if not (gpath.is_file() and gpath.stat().st_size > 0):
        for old in cache.glob("Freemium_kali_global_*.tar.gz"):
            old.unlink()
        try:
            log(f"Stock global KALI : {global_name} (miroir GitHub)")
            fetch(MIRROR + global_name, gpath, retries=2)
        except Exception as exc:  # noqa: BLE001
            log(f"Miroir indisponible ({exc}), téléchargement depuis la DILA")
            gpath.unlink(missing_ok=True)
            fetch(KALI_INDEX + global_name, gpath, retries=8)
    else:
        log(f"Stock global KALI en cache : {global_name}")
    tarfile.open(gpath, "r:gz").close()

    gstamp = stamp(global_name)
    names = sorted(set(re.findall(r"KALI_\d{8}-\d{6}\.tar\.gz", html)))
    incs = []
    for name in names:
        if stamp(name) < gstamp:
            continue
        p = cache / "increments" / name
        if not (p.is_file() and p.stat().st_size > 0):
            fetch(KALI_INDEX + name, p, retries=8)
        tarfile.open(p, "r:gz").close()
        incs.append(p)
    log(f"Incréments KALI appliqués : {len(incs)}")
    last = incs[-1].name if incs else global_name
    return global_name, gpath, incs, last


def local(tag):
    return tag.split("}", 1)[-1]


def find_child(el, name):
    for c in el.iter():
        if local(c.tag) == name:
            return c
    return None


def text_of(el):
    if el is None:
        return ""
    raw = "".join(el.itertext())
    return re.sub(r"\s+", " ", raw.replace("\xa0", " ").replace("\u202f", " ")).strip()


def parse_article(data):
    """Retourne (id, idcc|None, titre_conteneur, article|None)."""
    try:
        root = ET.fromstring(data)
    except Exception:  # noqa: BLE001
        return None
    meta = find_child(root, "META_ARTICLE")
    commun = find_child(root, "META_COMMUN")
    if meta is None or commun is None:
        return None
    id_el = find_child(commun, "ID")
    art_id = (id_el.text or "").strip() if id_el is not None else ""
    if not art_id:
        return None
    etat_el = find_child(meta, "ETAT")
    etat = (etat_el.text or "").strip() if etat_el is not None else ""
    ctx = find_child(root, "CONTEXTE")
    matched, title = None, ""
    if ctx is not None:
        for c in ctx.iter():
            if local(c.tag) != "CONTENEUR":
                continue
            num = (c.attrib.get("num") or "").strip().zfill(4)
            if num in TARGET_SET:
                matched = num
                title = (c.attrib.get("titre") or "").strip()
                break
    if etat not in VALID_STATES or matched is None or ctx is None:
        return (art_id, None, "", None)
    num_el = find_child(meta, "NUM")
    num = (num_el.text or "").strip() if num_el is not None else ""
    body = text_of(find_child(root, "BLOC_TEXTUEL"))
    if not body:
        return (art_id, None, "", None)
    sec_parts = []
    for el in ctx.iter():
        if local(el.tag) in ("TITRE_TXT", "TITRE_TM"):
            t = (el.text or "").strip()
            if t and t not in sec_parts:
                sec_parts.append(t)
    section = " › ".join(sec_parts[-2:]) if sec_parts else ""
    art = {"id": art_id, "num": num or "Texte", "etat": etat, "section": section[:220], "texte": body[:8000]}
    return (art_id, matched, title, art)


class Store:
    def __init__(self):
        self.articles = {i: {} for i in TARGET_IDCCS}  # id -> article (ordre d'insertion)
        self.where = {}  # id -> idcc
        self.titles = {}

    def remove(self, art_id):
        idcc = self.where.pop(art_id, None)
        if idcc:
            self.articles[idcc].pop(art_id, None)

    def apply_article(self, data, replace):
        parsed = parse_article(data)
        if not parsed:
            return
        art_id, idcc, title, art = parsed
        if idcc is None:
            if replace:
                self.remove(art_id)
            return
        if not replace and art_id in self.where:
            return
        if replace and art_id in self.where and self.where[art_id] != idcc:
            self.remove(art_id)
        self.articles[idcc][art_id] = art
        self.where[art_id] = idcc
        if title and idcc not in self.titles:
            self.titles[idcc] = title


def read_tar(path: Path, store: Store, replace: bool):
    with tarfile.open(path, "r:gz") as tar:
        for m in tar:
            if not m.isfile():
                continue
            name = m.name
            if name.endswith("liste_suppression_kali.dat"):
                fh = tar.extractfile(m)
                for line in fh.read().decode("utf-8", "replace").splitlines():
                    mm = re.search(r"(KALIARTI\d+)", line)
                    if mm:
                        store.remove(mm.group(1))
                continue
            if not name.endswith(".xml") or "/article/" not in name:
                continue
            fh = tar.extractfile(m)
            if fh:
                store.apply_article(fh.read(), replace)


def write_output(store: Store, out: Path, applied: str, snapshot: str):
    tmp = Path(tempfile.mkdtemp(prefix="kali-build-", dir=str(out.parent)))
    index = []
    total = 0
    for idcc in sorted(TARGET_IDCCS):
        arts = list(store.articles[idcc].values())
        if not arts:
            continue
        titre = re.sub(r"\s+", " ", store.titles.get(idcc, f"Convention collective IDCC {int(idcc)}")).strip()
        payload = json.dumps({
            "idcc": str(int(idcc)),
            "idccPadded": idcc,
            "titre": titre,
            "source": SOURCE,
            "articleCount": len(arts),
            "articles": arts,
        }, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        (tmp / f"idcc-{idcc}.json").write_bytes(payload)
        total += len(arts)
        index.append({"idcc": str(int(idcc)), "idccPadded": idcc, "titre": titre,
                      "articleCount": len(arts), "file": f"idcc-{idcc}.json"})
        log(f"IDCC {int(idcc):4d}: {len(arts):5d} articles — {titre[:70]}")
    applied_date = f"{stamp(applied)[:4]}-{stamp(applied)[4:6]}-{stamp(applied)[6:8]}"
    (tmp / "index.json").write_text(json.dumps({
        "generatedAt": dt.date.today().isoformat(),
        "source": SOURCE + ", Licence Ouverte 2.0",
        "kaliSnapshot": snapshot,
        "kaliAppliedThrough": applied,
        "kaliAppliedDate": applied_date,
        "count": len(index),
        "conventions": index,
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    return tmp, index, total, applied_date


def validate(tmp: Path, index):
    errors = []
    if len(index) < 20:
        errors.append(f"trop peu de conventions : {len(index)}")
    if not (tmp / "idcc-0016.json").exists():
        errors.append("IDCC 16 absent")
    for c in index:
        p = tmp / c["file"]
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
            if len(d.get("articles") or []) < 50 or d.get("articleCount") != len(d["articles"]):
                errors.append(f"{c['file']} incomplet")
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{c['file']} illisible : {exc}")
    return errors


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", default="/tmp/mes-droits-data/kali")
    ap.add_argument("--out", default=str(Path(__file__).resolve().parent.parent / "public/data/kali"))
    ap.add_argument("--catalog", default=str(Path(__file__).resolve().parent.parent / "public/corpus/catalog.json"))
    args = ap.parse_args()
    out = Path(args.out)
    tmp = None
    try:
        snapshot, gpath, incs, applied = download_all(Path(args.cache))
        store = Store()
        log("Lecture du stock global KALI…")
        read_tar(gpath, store, replace=False)
        for p in incs:
            read_tar(p, store, replace=True)
        out.parent.mkdir(parents=True, exist_ok=True)
        tmp, index, total, applied_date = write_output(store, out, applied, snapshot)
        errors = validate(tmp, index)
        if errors:
            raise RuntimeError("; ".join(errors))
        # Remplacement atomique du dossier : l'ancien contenu n'est retiré qu'après validation.
        backup = out.with_name(out.name + ".old")
        if backup.exists():
            shutil.rmtree(backup)
        if out.exists():
            out.rename(backup)
        tmp.rename(out)
        tmp = None
        shutil.rmtree(backup, ignore_errors=True)
        cat_path = Path(args.catalog)
        if cat_path.is_file():
            cat = json.loads(cat_path.read_text(encoding="utf-8"))
            cat["kaliAppliedThrough"] = applied
            cat["kaliAppliedDate"] = applied_date
            cat["kaliCount"] = len(index)
            cat["kaliArticleCount"] = total
            cat_path.write_text(json.dumps(cat, ensure_ascii=False, indent=2), encoding="utf-8")
        log(f"KALI OK : {len(index)} conventions, {total} articles, données au {applied_date} ({applied})")
        return 0
    except Exception as exc:  # noqa: BLE001
        if tmp and tmp.exists():
            shutil.rmtree(tmp, ignore_errors=True)
        log(f"AVERTISSEMENT KALI : {exc}")
        return 2


if __name__ == "__main__":
    sys.exit(main())
