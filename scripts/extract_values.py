#!/usr/bin/env python3
"""Extract yearly official values from Service-Public fiches already downloaded."""

import json
import re
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = Path("/tmp/mes-droits-data/sp/xml")
OUT = ROOT / "public" / "data" / "values.json"

FICHES = {
    "smic": "F2300",
    "aideJuridictionnelle": "F18074",
    "interetLegal": "F20688",
    "interetLegalCalcul": "F783",
}


def text_of(xml: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", xml)).strip()


def main() -> None:
    values = {"generatedAt": date.today().isoformat(), "source": "Service-Public.gouv.fr / DILA, flux vosdroits 3.5, licence ouverte", "items": {}}
    for key, fiche in FICHES.items():
        path = SRC / f"{fiche}.xml"
        if not path.exists():
            values["items"][key] = {"ok": False, "fiche": fiche, "reason": "fiche absente"}
            continue
        xml = path.read_text(encoding="utf-8", errors="replace")
        modified = ""
        m = re.search(r'modified ([0-9-]+)', xml)
        if m:
            modified = m.group(1)
        title = ""
        t = re.search(r"<dc:title>([^<]+)</dc:title>", xml)
        if t:
            title = t.group(1)
        blob = text_of(xml)
        amounts = re.findall(r"\d[\d\s]*,\d{2}\s*€|\d[\d\s]{1,8}\s*€", blob)
        values["items"][key] = {
            "ok": True,
            "fiche": fiche,
            "title": title,
            "modified": modified,
            "url": f"https://www.service-public.gouv.fr/particuliers/vosdroits/{fiche}",
            "amounts": [a.strip() for a in amounts[:16]],
            "excerpt": blob[blob.find(title) : blob.find(title) + 400] if title and title in blob else blob[:400],
        }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(values, ensure_ascii=False, indent=2), encoding="utf-8")
    print(OUT)


if __name__ == "__main__":
    main()
