#!/usr/bin/env bash
# Rebuild the official corpus on Linux, then deploy mes-droits to Cloudflare.
# Required environment:
#   CLOUDFLARE_API_TOKEN
#   CLOUDFLARE_ACCOUNT_ID
# Optional, never required:
#   PISTE_CLIENT_ID / PISTE_CLIENT_SECRET are Worker secrets, set separately.
# R2 is not used.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DATA="${MES_DROITS_DATA:-/tmp/mes-droits-data}"
LEGI_INDEX="https://echanges.dila.gouv.fr/OPENDATA/LEGI/"
SP_ZIP="https://lecomarquage.service-public.gouv.fr/vdd/3.5/part/zip/vosdroits-latest.zip"
WORKER_NAME="mes-droits"

if [[ -z "${CLOUDFLARE_API_TOKEN:-}" || -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]]; then
  echo "CLOUDFLARE_API_TOKEN et CLOUDFLARE_ACCOUNT_ID sont obligatoires." >&2
  exit 1
fi

export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID

mkdir -p "$DATA/legi/increments" "$DATA/sp/xml" "$ROOT/public/corpus"

echo "Lecture de l'index LEGI"
INDEX_HTML="$(curl -fsSL "$LEGI_INDEX")"
GLOBAL_NAME="$(printf '%s' "$INDEX_HTML" | grep -oE 'Freemium_legi_global_[0-9]+-[0-9]+\.tar\.gz' | tail -1)"
if [[ -z "$GLOBAL_NAME" ]]; then
  echo "Stock global LEGI introuvable dans l'index." >&2
  exit 1
fi

if [[ ! -s "$DATA/legi/$GLOBAL_NAME" ]]; then
  echo "Téléchargement de $GLOBAL_NAME"
  curl -fL --retry 4 --retry-delay 4 -o "$DATA/legi/$GLOBAL_NAME" "$LEGI_INDEX$GLOBAL_NAME"
fi

GLOBAL_DAY="${GLOBAL_NAME#Freemium_legi_global_}"
GLOBAL_DAY="${GLOBAL_DAY%%-*}"
mapfile -t INCREMENTS < <(printf '%s' "$INDEX_HTML" | grep -oE 'LEGI_[0-9]{8}-[0-9]+\.tar\.gz' | sort -u)
for name in "${INCREMENTS[@]}"; do
  day="${name#LEGI_}"
  day="${day%%-*}"
  if [[ "$day" < "$GLOBAL_DAY" ]]; then
    continue
  fi
  if [[ ! -s "$DATA/legi/increments/$name" ]]; then
    echo "Téléchargement de $name"
    curl -fL --retry 4 --retry-delay 4 -o "$DATA/legi/increments/$name" "$LEGI_INDEX$name"
  fi
done

if [[ ! -s "$DATA/sp/vosdroits-latest.zip" ]]; then
  echo "Téléchargement des fiches Service-Public"
  curl -fL --retry 4 --retry-delay 4 -o "$DATA/sp/vosdroits-latest.zip" "$SP_ZIP"
fi
unzip -qo "$DATA/sp/vosdroits-latest.zip" -d "$DATA/sp/xml"

echo "Reconstruction du corpus"
rm -rf "$DATA/legi.sqlite" "$ROOT/public/corpus"
python3 "$ROOT/scripts/import_legi.py" \
  --global-dump "$DATA/legi/$GLOBAL_NAME" \
  --increments "$DATA/legi/increments" \
  --db "$DATA/legi.sqlite" \
  --out "$ROOT/public/corpus" \
  --snapshot-name "$GLOBAL_NAME"

python3 "$ROOT/scripts/build_situations.py" "$DATA/legi.sqlite" "$ROOT/public/data/situations.json"
python3 "$ROOT/scripts/extract_values.py"
python3 "$ROOT/scripts/write_watchlist.py"

python3 - <<PY
import os
root = "$ROOT/public/corpus"
files = 0
total = 0
largest = (0, "")
for dirpath, _, names in os.walk(root):
    for name in names:
        path = os.path.join(dirpath, name)
        size = os.path.getsize(path)
        files += 1
        total += size
        if size > largest[0]:
            largest = (size, path)
print(f"corpus files={files} bytes={total} MiB={total/1024/1024:.2f}")
print(f"largest {largest[1]} {largest[0]}")
if files > 20000:
    raise SystemExit("Trop de fichiers pour le plan gratuit (20 000).")
if largest[0] > 25 * 1024 * 1024:
    raise SystemExit("Un fichier dépasse 25 Mio.")
PY

cd "$ROOT"
npm install

echo "D1 mes-droits"
D1_JSON="$(npx wrangler d1 list --json)"
D1_ID="$(D1_JSON="$D1_JSON" python3 - <<'PY'
import json, os
rows = json.loads(os.environ["D1_JSON"])
for row in rows:
    if row.get("name") == "mes-droits":
        print(row.get("uuid") or row.get("id") or "")
        break
PY
)"
if [[ -z "$D1_ID" ]]; then
  CREATE_OUT="$(npx wrangler d1 create mes-droits)"
  printf '%s\n' "$CREATE_OUT"
  D1_ID="$(printf '%s' "$CREATE_OUT" | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)"
fi
if [[ -z "$D1_ID" ]]; then
  echo "Identifiant D1 introuvable." >&2
  exit 1
fi

echo "KV STATE"
KV_JSON="$(npx wrangler kv namespace list)"
KV_ID="$(KV_JSON="$KV_JSON" python3 - <<'PY'
import json, os
rows = json.loads(os.environ["KV_JSON"])
for row in rows:
    title = row.get("title") or ""
    if title in ("mes-droits-state", "STATE"):
        print(row.get("id") or "")
        break
PY
)"
if [[ -z "$KV_ID" ]]; then
  CREATE_KV="$(npx wrangler kv namespace create mes-droits-state)"
  printf '%s\n' "$CREATE_KV"
  KV_ID="$(printf '%s' "$CREATE_KV" | grep -oE '[0-9a-f]{32}' | head -1)"
fi
if [[ -z "$KV_ID" ]]; then
  echo "Identifiant KV introuvable." >&2
  exit 1
fi

python3 - <<PY
from pathlib import Path
path = Path("$ROOT/wrangler.jsonc")
text = path.read_text()
text = text.replace("REPLACE_WITH_D1_DATABASE_ID", "$D1_ID")
text = text.replace("REPLACE_WITH_KV_NAMESPACE_ID", "$KV_ID")
# If a previous deploy already wrote ids, keep the freshly resolved ones.
import re
text = re.sub(r'("database_id"\s*:\s*")[^"]+(")', r'\g<1>$D1_ID\2', text, count=1)
text = re.sub(r'("binding"\s*:\s*"STATE"\s*,\s*"id"\s*:\s*")[^"]+(")', r'\g<1>$KV_ID\2', text, count=1)
path.write_text(text)
print("wrangler.jsonc updated")
PY

npx wrangler d1 migrations apply mes-droits --remote
npx wrangler deploy --name "$WORKER_NAME"

echo "Déployé : https://mes-droits.bastien1051.workers.dev"
echo "Santé : https://mes-droits.bastien1051.workers.dev/api/health"
echo "Secrets PISTE facultatifs :"
echo "  npx wrangler secret put PISTE_CLIENT_ID"
echo "  npx wrangler secret put PISTE_CLIENT_SECRET"
