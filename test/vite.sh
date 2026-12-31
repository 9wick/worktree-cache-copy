#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .tmp
sandbox=$(mktemp -d "$PWD/.tmp/cache.XXXXXXXX")
trap 'rm -rf -- "$sandbox"' EXIT
npm pack --silent --pack-destination "$sandbox"
test "$(tar -tzf "$sandbox"/*.tgz | grep "^package/dist/")" = package/dist/cli.mjs
cd "$sandbox"
mkdir "$sandbox/tmp"
export TMPDIR="$sandbox/tmp"
git init -q source
cd source
mv ../worktree-cache-copy-*.tgz cli.tgz
echo '{"name":"fixture","private":true,"packageManager":"pnpm@10.33.0","scripts":{"postinstall":"worktree-cache-copy"},"devDependencies":{"worktree-cache-copy":"file:cli.tgz","vite-plus":"1.12.0","vitest":"5.0.5"}}' >package.json
echo '{"caches":["node_modules/.vite/task-cache","node_modules/.vitest-cache","packages/*/node_modules/.vite"]}' >worktree-cache-copy.config.json
cat >pnpm-workspace.yaml <<'YAML'
packages: ["packages/*"]
overrides:
  vitest: 5.0.5
  '@vitest/browser-preview': 5.0.5
YAML
echo "store-dir=$sandbox/store" >.npmrc
echo node_modules >.gitignore
cat >vite.config.mjs <<JS
export default {
  run: {
    tasks: {
      suite: {
        command: ['vitest run --root packages/a', 'vitest run --root packages/b'],
        cache: {
          input: [{ auto: true }, '!.tmp/**'],
          output: [],
        },
      },
    },
  },
}
JS
for pkg in a b; do
  mkdir -p "packages/$pkg"
  echo "{\"name\":\"$pkg\",\"private\":true}" >"packages/$pkg/package.json"
  echo 'export const value = 1' >"packages/$pkg/src.mjs"
  cat >"packages/$pkg/src.test.mjs" <<'JS'
import { test, expect } from 'vitest'
import { value } from './src.mjs'
test('value', () => expect(value).toBe(1))
JS
done
pnpm install --lockfile-only
git add .
git -c user.name=probe -c user.email=probe@example.org commit -qm fixture
git worktree add --quiet --detach "../linked tree"
pnpm install --frozen-lockfile
pnpm exec vp run suite
for pkg in a b; do
  mkdir -p "packages/$pkg/node_modules/.vite"
  echo "$pkg" >"packages/$pkg/node_modules/.vite/marker"
done
cd "../linked tree"
pnpm install --offline --frozen-lockfile
test -f node_modules/.vite/task-cache/v24/cache.db
test -f node_modules/.vitest-cache/_metadata.json
for pkg in a b; do
  grep -qx "$pkg" "packages/$pkg/node_modules/.vite/marker"
done
check_summary() {
  node --input-type=module - "$1" <<'JS'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const { tasks, exit_code } = JSON.parse(readFileSync('node_modules/.vite/task-cache/v24/last-summary.json'))
const expectedExit = Number(process.argv[2])
assert.equal(exit_code, expectedExit)
assert.equal(tasks.length, 2)
assert.ok(tasks.find(t => t.command.endsWith('packages/a')).result.CacheHit)
const b = tasks.find(t => t.command.endsWith('packages/b')).result
if (expectedExit === 0) assert.ok(b.CacheHit)
else assert.equal(b.Spawned.outcome.Failed.exit_code, 1)
JS
}
pnpm exec vp run suite
check_summary 0
echo 'export const value = 2' >packages/b/src.mjs
if pnpm exec vp run suite >../failure.log 2>&1; then
  echo 'Expected the changed package to fail' >&2
  exit 1
fi
grep 'expected 2 to be 1' ../failure.log
check_summary 1
echo 'OK: both tasks hit, then only the changed package ran and failed.'
