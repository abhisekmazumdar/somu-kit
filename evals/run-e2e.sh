#!/bin/bash
# Layer 4: is the work better with the setup? Runs the end-to-end cases in
# evals/e2e/ in 3 setups:
#   full  = core + drupal + drupal-contrib   (case *-full, plus its no-plugin baseline arm)
#   core  = core only                        (case *-core, no baseline: the full case has it)
#
#   evals/run-e2e.sh [case-glob] [max-usd-full] [max-usd-core]
#
# Each case's fixture.sh clones the module at the commit before the real fix
# (network, runs as you: only run suites you trust). Agents can edit files and
# run the granted read-only git/php commands, nothing else. Results go to
# evals/results/e2e/, git-ignored.
set -euo pipefail
GLOB=${1:-*}
USD_FULL=${2:-18}
USD_CORE=${3:-8}
REPO=$(cd "$(dirname "$0")/.." && pwd)
OUT="$REPO/evals/results/e2e"
mkdir -p "$OUT"
cd "$REPO"
GRANTS=(Edit Write "Bash(git diff*)" "Bash(git status*)" "Bash(php -l *)")
claude plugin eval . --eval-dir evals/e2e --case "$GLOB-full" --trust-plugin --scaffold --no-publish \
  --allow-tools "${GRANTS[@]}" -j 4 --max-cost-usd "$USD_FULL" \
  --json "$OUT/full.json" --report "$OUT/full.html"
claude plugin eval . --eval-dir evals/e2e --case "$GLOB-core" --trust-plugin --scaffold --no-publish \
  --allow-tools "${GRANTS[@]}" --ablation none -j 2 --max-cost-usd "$USD_CORE" \
  --json "$OUT/core.json" --report "$OUT/core.html"
python3 -I "$REPO/evals/summarize.py" "$OUT/full.json" "$OUT/core.json"
