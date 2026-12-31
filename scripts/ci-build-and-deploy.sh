#!/usr/bin/env bash
# Reconstruit le corpus officiel LEGI + Service-Public, valide les seuils,
# puis déploie de façon idempotente sur le Worker Cloudflare existant.
# En cas d'erreur de téléchargement, d'import ou de validation, le script s'arrête
# avant tout déploiement et la version en ligne reste intacte.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DATA="${MES_DROITS_DATA:-/tmp/mes-droits-data}"
LEGI_INDEX="https://echanges.dila.gouv.fr/OPENDATA/LEGI/"
SP_ZIP="https://lecomarquage.service-public.gouv.fr/vdd/3.5/part/zip/vosdroits-latest.zip"
WORKER_NAME="mes-droits"
EXPECTED_D1_ID="f2b31f86-9687-4073-a0a4-f6c379d33b03"
EXPECTED_KV_ID="5cf17fd3e30440f2838112d01c5181f4"

if [[ -z "${CLOUDFLARE_API_TOKEN:-}" || -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]]; then
  echo "CLOUDFLARE_API_TOKEN et CLOUDFLARE_ACCOUNT_ID sont obligatoires." >&2
  exit 1
fi

export CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID

# Vérifier que wrangler.jsonc référence bien les ressources existantes (idempotent, aucun doublon)
if ! grep -q "$EXPECTED_D1_ID" "$ROOT/wrangler.jsonc" || ! grep -q "$EXPECTED_KV_ID" "$ROOT/wrangler.jsonc"; then
  echo "wrangler.jsonc ne contient pas les identifiants D1/KV attendus." >&2
  exit 1
fi

mkdir -p "$DATA/legi/increments" "$DATA/sp/xml" "$ROOT/public/corpus"

echo "1/6 — Lecture de l'index LEGI"
INDEX_HTML="$(curl -fsSL --retry 4 --retry-delay 5 "$LEGI_INDEX")"
GLOBAL_NAME="$(printf '%s' "$INDEX_HTML" | grep -oE 'Freemium_legi_global_[0-9]+-[0-9]+\.tar\.gz' | sort -u | tail -1)"
if [[ -z "$GLOBAL_NAME" ]]; then
  echo "Stock global LEGI introuvable dans l'index." >&2
  exit 1
fi

if [[ ! -s "$DATA/legi/$GLOBAL_NAME" ]]; then
  echo "Téléchargement du stock global : $GLOBAL_NAME"
  rm -f "$DATA"/legi/Freemium_legi_global_*.tar.gz 2>/dev/null || true
  MIRROR="https://github.com/bastien1051/mes-droits/releases/download/legi-mirror/$GLOBAL_NAME"
  if curl -fL --no-progress-meter --retry 3 --retry-delay 5 -o "$DATA/legi/$GLOBAL_NAME" "$MIRROR"; then
    echo "Stock global récupéré depuis le miroir GitHub (rapide)."
  else
    echo "Miroir indisponible pour ce stock, téléchargement depuis la DILA."
    rm -f "$DATA/legi/$GLOBAL_NAME"
    curl -fL --no-progress-meter --retry 8 --retry-delay 10 --retry-all-errors -o "$DATA/legi/$GLOBAL_NAME" "$LEGI_INDEX$GLOBAL_NAME"
  fi
fi

GLOBAL_DAY="${GLOBAL_NAME#Freemium_legi_global_}"
GLOBAL_DAY="${GLOBAL_DAY%%-*}"
mapfile -t INCREMENTS < <(printf '%s' "$INDEX_HTML" | grep -oE 'LEGI_[0-9]{8}-[0-9]+\.tar\.gz' | sort -u)
INC_COUNT=0
for name in "${INCREMENTS[@]}"; do
  day="${name#LEGI_}"
  day="${day%%-*}"
  if [[ "$day" < "$GLOBAL_DAY" ]]; then
    continue
  fi
  if [[ ! -s "$DATA/legi/increments/$name" ]]; then
    curl -fL --no-progress-meter --retry 8 --retry-delay 10 --retry-all-errors -o "$DATA/legi/increments/$name" "$LEGI_INDEX$name"
  fi
  INC_COUNT=$((INC_COUNT + 1))
done
echo "Incréments LEGI récupérés : $INC_COUNT"

echo "2/6 — Téléchargement des fiches Service-Public"
curl -fL --retry 4 --retry-delay 5 -o "$DATA/sp/vosdroits-latest.zip" "$SP_ZIP"
rm -rf "$DATA/sp/xml"
mkdir -p "$DATA/sp/xml"
unzip -qo "$DATA/sp/vosdroits-latest.zip" -d "$DATA/sp/xml"

echo "3/6 — Reconstruction du corpus"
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

echo "3b/6 — Mise à jour des conventions collectives (KALI)"
mkdir -p "$DATA/kali/increments"
KALI_BACKUP="$(mktemp -d)/kali"
cp -a "$ROOT/public/data/kali" "$KALI_BACKUP"
if python3 "$ROOT/scripts/build_kali.py" --cache "$DATA/kali" --out "$ROOT/public/data/kali" --catalog "$ROOT/public/corpus/catalog.json"; then
  echo "Conventions collectives reconstruites depuis la DILA."
else
  echo "AVERTISSEMENT : mise à jour KALI impossible, conservation des conventions déjà présentes dans le dépôt."
  rm -rf "$ROOT/public/data/kali"
  cp -a "$KALI_BACKUP" "$ROOT/public/data/kali"
fi
# Contrôle final : jamais de données KALI vides ou cassées en ligne.
if ! python3 - "$ROOT/public/data/kali" <<'PYK'
import json, sys
from pathlib import Path
d = Path(sys.argv[1])
idx = json.loads((d / "index.json").read_text(encoding="utf-8"))
conv = idx.get("conventions") or []
ok = int(idx.get("count") or 0) >= 20 and len(conv) >= 20 and (d / "idcc-0016.json").exists()
for c in conv:
    f = d / c["file"]
    if not f.exists() or len(json.loads(f.read_text(encoding="utf-8")).get("articles") or []) < 50:
        ok = False
sys.exit(0 if ok else 1)
PYK
then
  echo "AVERTISSEMENT : données KALI invalides après construction, restauration de la version du dépôt."
  rm -rf "$ROOT/public/data/kali"
  cp -a "$KALI_BACKUP" "$ROOT/public/data/kali"
fi

echo "4/6 — Validation stricte avant déploiement (sécurité)"
python3 - <<PY
import json, os, sys
from pathlib import Path

root = Path("$ROOT")
cat = json.loads((root / "public/corpus/catalog.json").read_text(encoding="utf-8"))
texts = cat.get("texts") or []
codes = [t for t in texts if t.get("kind") == "code"]
laws = [t for t in texts if t.get("kind") != "code"]
articles = sum(int(t.get("articleCount") or 0) for t in texts)

print(f"Corpus : {len(codes)} codes, {len(laws)} lois, {articles} articles, généré le {cat.get('generatedAt')}, LEGI jusqu'à {cat.get('legiAppliedThrough')}")

errors = []
if len(codes) < 76:
    errors.append(f"Trop peu de codes : {len(codes)} < 76")
if len(laws) < 9:
    errors.append(f"Trop peu de lois : {len(laws)} < 9")
if articles < 150000:
    errors.append(f"Trop peu d'articles : {articles} < 150000")

cp = next((t for t in texts if t.get("slug") == "code-penal"), None)
if not cp or int(cp.get("articleCount") or 0) < 1000:
    errors.append(f"Code pénal invalide : {cp}")

presse = next((t for t in texts if "1881" in (t.get("slug") or "") or "presse" in (t.get("slug") or "") or "presse" in (t.get("title") or "").lower()), None)
if not presse or int(presse.get("articleCount") or 0) < 60:
    errors.append(f"Loi liberté de la presse invalide : {presse}")

sit = json.loads((root / "public/data/situations.json").read_text(encoding="utf-8"))
kali_idx = json.loads((root / "public/data/kali/index.json").read_text(encoding="utf-8"))
if int(kali_idx.get("count") or 0) < 20 or not (root / "public/data/kali/idcc-0016.json").exists():
    errors.append(f"Conventions collectives KALI invalides : {kali_idx.get('count')}")
if int(cat.get("fundamentalCount") or 0) < 5:
    errors.append(f"Trop peu de textes fondamentaux : {cat.get('fundamentalCount')}")
if int(cat.get("europeCount") or 0) < 2:
    errors.append(f"Trop peu de textes européens : {cat.get('europeCount')}")

if len(sit.get("situations") or []) < 150:
    errors.append(f"Trop peu de situations : {len(sit.get('situations') or [])}")

files = 0
total = 0
largest = (0, "")
for dirpath, _, names in os.walk(root / "public"):
    for name in names:
        p = os.path.join(dirpath, name)
        sz = os.path.getsize(p)
        files += 1
        total += sz
        if sz > largest[0]:
            largest = (sz, p)

print(f"Assets public/ : {files} fichiers, {total/1024/1024:.2f} Mio, plus gros {largest[1]} ({largest[0]} octets)")
if files > 20000:
    errors.append(f"Trop de fichiers pour le plan gratuit : {files} > 20000")
if largest[0] > 25 * 1024 * 1024:
    errors.append(f"Un fichier dépasse 25 Mio : {largest[1]}")

if errors:
    for e in errors:
        print("ERREUR:", e, file=sys.stderr)
    sys.exit(1)
print("Validation OK.")
PY

cd "$ROOT"
npm test

echo "5/6 — Migrations D1 et déploiement Cloudflare Workers"
npx wrangler d1 migrations apply mes-droits --remote
npx wrangler deploy --name "$WORKER_NAME"

echo "6/6 — Vérification post-déploiement"
sleep 5
HEALTH="$(curl -fsSL "https://mes-droits.bastien1051.workers.dev/api/health")"
echo "Health: $HEALTH"
HEALTH="$HEALTH" python3 - <<'PY'
import json, os, sys
h = json.loads(os.environ["HEALTH"])
if not h.get("ok") or not h.get("corpusDate"):
    print("Vérification santé échouée:", h, file=sys.stderr)
    sys.exit(1)
print("Déploiement vérifié : corpusDate =", h.get("corpusDate"))
PY
