#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p .tmp
sandbox=$(mktemp -d "$PWD/.tmp/install.XXXXXXXX")
trap 'rm -rf -- "$sandbox"' EXIT
cd "$sandbox"
mkdir package main
echo '{"name":"wt-probe","version":"0.0.1","scripts":{"postinstall":"node hook.mjs"}}' >package/package.json
cat >package/hook.mjs <<'JS'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
appendFileSync(join(process.env.INIT_CWD, 'dependency.calls'), 'ran\n')
JS
tar czf main/probe.tgz package
cd main
git init -q
echo '{"name":"fixture","private":true,"packageManager":"pnpm@10.33.0","scripts":{"postinstall":"echo ran >> root.calls"}}' >package.json
printf 'packages: ["packages/*"]\nonlyBuiltDependencies: [esbuild]\n' >pnpm-workspace.yaml
printf 'node_modules\n*.calls\n' >.gitignore
echo "store-dir=$sandbox/store" >.npmrc
test "$(pnpm --version)" = 10.33.0
pnpm --allow-build=wt-probe add -D ./probe.tgz
test "$(cat dependency.calls)" = ran
git add .
git -c user.name=probe -c user.email=probe@example.org commit -qm fixture

check_install() {
  pnpm install
  local count=0
  if [[ -f dependency.calls ]]; then count=$(wc -l <dependency.calls); fi
  local root_count
  root_count=$(wc -l <root.calls)
  echo "${PWD##*/} dependency=$count root=$root_count"
  [[ $count == "$1" && $root_count == "$2" ]]
}

for mode in default disabled; do
  git worktree add --quiet --detach "../$mode"
  (
    cd "../$mode"
    expected=0
    if [[ $mode == disabled ]]; then
      echo 'sideEffectsCache: false' >>pnpm-workspace.yaml
      expected=1
    fi
    check_install "$expected" 1
    check_install "$expected" 2
  )
done
