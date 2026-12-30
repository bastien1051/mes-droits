#!/usr/bin/env python3
"""Write the small article watchlist used by the Worker cron."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "public" / "data" / "situations.json"
OUT = ROOT / "public" / "data" / "watch-articles.json"


def main() -> None:
    data = json.loads(SRC.read_text(encoding="utf-8"))
    ids = []
    seen = set()
    for situation in data.get("situations") or []:
        for article in situation.get("articles") or []:
            article_id = article.get("id")
            if article_id and article_id not in seen:
                seen.add(article_id)
                ids.append(article_id)
    OUT.write_text(json.dumps({"ids": ids, "count": len(ids)}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"watchlist {len(ids)}")


if __name__ == "__main__":
    main()
