#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p .tmp
sandbox=$(mktemp -d "$PWD/.tmp/nx.XXXXXXXX")
trap 'rm -rf -- "$sandbox"' EXIT
cd "$sandbox"
git init -q main
cd main
echo '{"name":"probe","private":true,"packageManager":"pnpm@10.33.0","devDependencies":{"nx":"24.2.1"}}' >package.json
echo "store-dir=$sandbox/store" >.npmrc
echo '{}' >nx.json
cat >project.json <<'JSON'
{
  "name": "probe",
  "targets": {
    "build": {
      "command": "node task.mjs",
      "cache": true,
      "inputs": ["{projectRoot}/input", "{projectRoot}/task.mjs"],
      "outputs": ["{projectRoot}/dist"]
    }
  }
}
JSON
cat >task.mjs <<'JS'
import fs from 'node:fs'
fs.writeFileSync('ran', 'yes')
fs.mkdirSync('dist', { recursive: true })
fs.copyFileSync('input', 'dist/result')
JS
printf 'node_modules\n.nx\nran\ndist\n' >.gitignore
echo original >input
pnpm install
git add .
git -c user.name=probe -c user.email=probe@example.org commit -qm fixture
git worktree add -qd '../linked tree'
(cd '../linked tree' && pnpm install --offline --frozen-lockfile)

mkdir "$sandbox/home"
export HOME="$sandbox/home" NX_NATIVE_FILE_CACHE_DIRECTORY="$sandbox/native"
export NX_DAEMON=false NX_NO_CLOUD=true NX_TUI=false
unset NX_CACHE_DIRECTORY NX_WORKSPACE_DATA_DIRECTORY NX_PROJECT_GRAPH_CACHE_DIRECTORY
build() {
  rm -f ran dist/result
  node_modules/.bin/nx run probe:build
  cmp input dist/result
  if [[ $1 == hit ]]; then
    test ! -e ran
  else
    test -f ran
  fi
}
build miss
cd '../linked tree'
build hit
echo changed >input
build miss
git restore input
cmp input ../main/dist/result

export NX_CACHE_DIRECTORY=.nx/cache
cd ../main
build miss
cd '../linked tree'
mkdir -p .nx
test ! -e .nx/cache
cp -R ../main/.nx/cache .nx/
build miss
build hit
echo 'OK: Nx shared the default cache. Copying the custom cache alone did not restore the task.'
