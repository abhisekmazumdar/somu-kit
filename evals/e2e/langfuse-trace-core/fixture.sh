#!/bin/bash
# Builds the workspace for the ai_answers #3610879 case: the module at the commit
# before the fix (b39adf9, parent of 6d06473), and the langfuse module it depends
# on, both from local checkouts. Runs only with --scaffold, in the empty workspace.
# EVAL_SRC_ROOT overrides where the checkouts live (default: the author's workspace).
set -euo pipefail
SRC=${EVAL_SRC_ROOT:-/Users/horus/Code/drupal-projects/contrib-ai/drupal/web/modules/contrib}
mkdir -p ai_answers langfuse
git -C "$SRC/ai_answers" archive b39adf9 | tar -x -C ai_answers
tar -C "$SRC/langfuse" --exclude .git -cf - . | tar -x -C langfuse
git init -q .
git -c user.name=eval -c user.email=eval@example.invalid add -A
git -c user.name=eval -c user.email=eval@example.invalid commit -qm baseline
