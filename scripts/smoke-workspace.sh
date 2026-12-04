#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "$0")/.." && pwd)
workspace=$(mktemp -d)

make_site() {
  local site=$1 docroot=$2 marker=$3
  local module_dir="$workspace/$site/$docroot/modules/contrib/smoke_probe"
  mkdir -p "$workspace/$site/.ddev" "$module_dir"
  cat > "$workspace/$site/.ddev/config.yaml" <<EOF
name: $site
type: drupal11
docroot: $docroot
php_version: "8.3"
database: {type: mariadb, version: "10.11"}
EOF
  cat > "$module_dir/smoke_probe.info.yml" <<'EOF'
name: Smoke Probe
type: module
core_version_requirement: ^11
EOF
  printf '%s\n' "$marker" > "$module_dir/smoke-check.txt"
}

make_site smoke-primary web wrong-site
make_site smoke-secondary docroot "$(node -p 'require("node:crypto").randomUUID()')"
(
  cd "$workspace"
  DRUPAL_CONTRIB_LOCAL="$workspace/unused-local-settings.json" \
    node "$repo_root/installer/bin/setup.js" --target both --no-plugins --yes --skip-external
) >&2
printf '%s\n' "$workspace"
