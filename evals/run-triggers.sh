#!/bin/bash
# Layer 3: does the right skill fire? Runs one plugin's trigger suite (with the
# plugin vs without it).
#
#   evals/run-triggers.sh <core|drupal|drupal-contrib> [max-usd] [extra claude plugin eval flags]
#
# `claude plugin eval <path>` can't resolve a plugin's `dependencies` inside its
# sandbox: drupal and drupal-contrib then silently don't load and every case
# measures plain Claude Code. Trigger cases only need the plugin's own skill
# descriptions, so this runs the suite against a temp copy with `dependencies`
# removed. Results (JSON + HTML report) go to evals/results/triggers-<plugin>/,
# git-ignored.
set -euo pipefail
PLUGIN=${1:?usage: run-triggers.sh <core|drupal|drupal-contrib> [max-usd] [flags...]}
USD=${2:-8}
shift $(( $# >= 2 ? 2 : 1 ))
REPO=$(cd "$(dirname "$0")/.." && pwd)
OUT="$REPO/evals/results/triggers-$PLUGIN"
COPY=$(mktemp -d)/"$PLUGIN"
trap 'rm -rf "$(dirname "$COPY")"' EXIT
cp -R "$REPO/$PLUGIN" "$COPY"
python3 -I - "$COPY/.claude-plugin/plugin.json" <<'PY'
import json, sys
path = sys.argv[1]
data = json.load(open(path))
data.pop('dependencies', None)
json.dump(data, open(path, 'w'), indent=2)
PY
mkdir -p "$OUT"
cd "$COPY"
claude plugin eval . --trust-plugin --no-publish --tag trigger -j 4 --max-cost-usd "$USD" \
  --json "$OUT/result.json" --report "$OUT/report.html" "$@"
python3 -I "$REPO/evals/summarize.py" "$OUT/result.json"
