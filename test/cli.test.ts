import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync,
  statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../dist/cli.mjs', import.meta.url))

function fixture(t: TestContext) {
  mkdirSync('.tmp', { recursive: true })
  const base = mkdtempSync(resolve('.tmp', 'cli-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const main = join(base, 'main')
  const target = join(base, 'linked tree')
  const git = (...args: string[]) => execFileSync('git', ['-C', main, ...args])
  mkdirSync(main)
  git('init', '-q')
  const commit = (time = 1600000000) => execFileSync('git', [
    '-C', main, '-c', 'user.name=test', '-c', 'user.email=test@example.org',
    'commit', '--allow-empty', '-qm', 'fixture',
  ], { env: { ...process.env, GIT_COMMITTER_DATE: `@${time} +0000` } })
  const add = (path: string) => git('worktree', 'add', '-qd', path)
  commit()
  add(target)
  return { base, main, target, add, commit }
}

function put(path: string, value: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, value)
}

function run(cwd: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return result
}

test('uses one nearby worktree for all paths and keeps copies independent', t => {
  const { main, base, target, add, commit } = fixture(t)
  const near = join(base, 'other tree')
  add(near)
  commit()
  put(join(near, 'a/file'), 'near')
  put(join(main, 'a/file'), 'far')
  put(join(main, 'b/nested/file'), 'other')
  run(target, 'b', 'a', 'missing')
  assert.equal(readFileSync(join(target, 'a/file'), 'utf8'), 'near')
  assert.ok(!existsSync(join(target, 'b')))
  assert.ok(!existsSync(join(target, 'missing')))
  put(join(target, 'a/file'), 'local')
  run(target, 'a')
  assert.equal(readFileSync(join(target, 'a/file'), 'utf8'), 'local')
  assert.equal(readFileSync(join(near, 'a/file'), 'utf8'), 'near')
})

test('does not switch worktrees after restoring a cache even if another cache is unsafe', t => {
  const { main, base, target, add, commit } = fixture(t)
  const near = join(base, 'near')
  add(near)
  commit()
  put(join(near, 'tasks/key'), 'near')
  symlinkSync(main, join(near, 'tasks/link'))
  put(join(near, 'results'), 'near')
  put(join(main, 'tasks/key'), 'far')
  run(target, 'results', 'tasks')
  assert.equal(readFileSync(join(target, 'results'), 'utf8'), 'near')
  assert.ok(!existsSync(join(target, 'tasks')))
})

test('ranks by the first commit after a nested cache update even after a fast-forward', t => {
  const { main, base, target, add, commit } = fixture(t)
  const other = join(base, 'other')
  commit(1600000100)
  commit(1600000200)
  add(other)
  commit(1600000300)
  const head = execFileSync('git', ['-C', main, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  execFileSync('git', ['-C', target, 'merge', '--ff-only', head])
  put(join(main, 'cache/key'), 'stale')
  utimesSync(join(main, 'cache/key'), 1, 1600000050)
  utimesSync(join(main, 'cache'), 1, 1600000050)
  put(join(other, 'cache/key'), 'recent')
  utimesSync(join(other, 'cache'), 1, 1)
  utimesSync(join(other, 'cache/key'), 1, 1600000150)
  run(target, 'cache')
  assert.equal(readFileSync(join(target, 'cache/key'), 'utf8'), 'recent')
})

test('uses the next commit even when another cache has a later timestamp', t => {
  const { main, base, target, add, commit } = fixture(t)
  const newer = join(base, 'newer')
  commit(1600000100)
  add(newer)
  commit(1600000200)
  put(join(main, 'key'), 'before initial commit')
  utimesSync(join(main, 'key'), 1, 1599999999)
  put(join(newer, 'key'), 'after second commit')
  run(target, 'key')
  assert.equal(readFileSync(join(target, 'key'), 'utf8'), 'before initial commit')
})

test('preserves file and directory modification times across repeated restores', t => {
  const { main, base, target, add } = fixture(t)
  const next = join(base, 'next')
  add(next)
  put(join(main, 'cache/sub/key'), 'value')
  const paths = ['cache', 'cache/sub', 'cache/sub/key']
  paths.forEach((path, i) => utimesSync(join(main, path), 1, 100 + i))
  run(target, 'cache')
  rmSync(join(main, 'cache'), { recursive: true })
  run(next, 'cache')
  assert.deepEqual(paths.map(path => statSync(join(next, path)).mtimeMs), [100000, 101000, 102000])
})

test('skips symlinks, partial copies, empty sources and existing destinations', t => {
  const { main, target, base } = fixture(t)
  put(join(main, 'bad/a'), 'partial')
  symlinkSync(main, join(main, 'bad/z'))
  symlinkSync(main, join(main, 'alias'))
  symlinkSync(base, join(target, 'redirect'))
  put(join(main, 'redirect/out/key'), 'escape')
  mkdirSync(join(main, 'empty'))
  mkdirSync(join(target, 'existing'))
  put(join(main, 'existing/key'), 'ignored')
  put(join(main, 'safe/key'), 'ok')
  run(target, 'bad', 'alias/safe', 'redirect/out', 'empty', 'existing', 'safe')
  assert.deepEqual(readdirSync(target).sort(), ['.git', 'existing', 'redirect', 'safe'])
  assert.deepEqual(readdirSync(join(target, 'existing')), [])
  assert.ok(!existsSync(join(base, 'out')))
})

test('rejects invalid paths before copying anything', t => {
  const { main, target } = fixture(t)
  put(join(main, 'key/file'), 'example')
  for (const path of ['.', '..', 'nested/../escape', '.git/objects', main, 'key/nested']) {
    const result = spawnSync(process.execPath, [cli, 'key', path], { cwd: target })
    assert.equal(result.status, 2)
    assert.ok(!existsSync(join(target, 'key')))
  }
})

test('a missing Git repository does not fail installation', () => {
  run('/', 'cache')
})

test('falls back to a complete cache when the nearest one contains a link', t => {
  const { main, target, base, add, commit } = fixture(t)
  const near = join(base, 'near')
  add(near)
  commit()
  put(join(near, 'cache/first'), 'partial')
  symlinkSync(main, join(near, 'cache/link'))
  put(join(main, 'cache/full'), 'good')
  const result = run(target, 'cache')
  assert.ok(result.stderr.includes('cache'))
  assert.deepEqual(readdirSync(join(target, 'cache')), ['full'])
  assert.equal(readFileSync(join(target, 'cache/full'), 'utf8'), 'good')
})

test('expands config in other worktrees and restores files and package caches from a subdirectory', t => {
  const { main, target, base, add, commit } = fixture(t)
  const other = join(base, 'other')
  add(other)
  commit()
  const pkg = 'packages/a/node_modules/.vite'
  put(join(other, pkg, 'deps/key'), 'a')
  put(join(main, 'packages/b/node_modules/.vite/deps/key'), 'b')
  put(join(other, 'packages/a/build.tsbuildinfo'), 'original')
  put(join(other, 'packages/a/other.tsbuildinfo'), 'other')
  put(join(other, 'packages/group/c/one.tsbuildinfo'), 'nested')
  put(join(other, 'packages/a/source.ts'), 'skip')
  put(join(other, 'packages/a/node_modules/lib/skip.tsbuildinfo'), 'skip')
  put(join(target, 'packages/a/build.tsbuildinfo'), 'local')
  put(join(target, 'worktree-cache-copy.config.json'), JSON.stringify({
    caches: ['packages/*/node_modules/.vite', 'packages/**/*.tsbuildinfo', 'missing/*'],
  }))
  run(join(target, 'packages/a'))
  assert.equal(readFileSync(join(target, pkg, 'deps/key'), 'utf8'), 'a')
  assert.ok(!existsSync(join(target, 'packages/b')))
  assert.equal(readFileSync(join(target, 'packages/a/build.tsbuildinfo'), 'utf8'), 'local')
  assert.equal(readFileSync(join(target, 'packages/a/other.tsbuildinfo'), 'utf8'), 'other')
  assert.equal(readFileSync(join(target, 'packages/group/c/one.tsbuildinfo'), 'utf8'), 'nested')
  assert.ok(!existsSync(join(target, 'packages/a/source.ts')))
  assert.ok(!existsSync(join(target, 'packages/a/node_modules/lib')))
  put(join(target, 'packages/a/other.tsbuildinfo'), 'edited')
  assert.equal(readFileSync(join(other, 'packages/a/other.tsbuildinfo'), 'utf8'), 'other')
})

test('reads JSONC comments and trailing commas without changing glob strings', t => {
  const { main, target } = fixture(t)
  put(join(main, 'packages/ui/cache'), 'value')
  put(join(target, 'worktree-cache-copy.config.jsonc'), `{
    // Workspace caches
    "caches": ["packages/*/cache", /* more later */],
  }`)
  run(target)
  assert.equal(readFileSync(join(target, 'packages/ui/cache'), 'utf8'), 'value')
})

test('combines imported paths in JavaScript config relative to the worktree root', t => {
  const { main, target } = fixture(t)
  put(join(main, 'a/key'), 'a')
  put(join(main, 'b/key'), 'b')
  put(join(target, 'package.json'), '{"type":"module"}')
  put(join(target, 'shared.js'), "export const shared = ['a']")
  put(join(target, 'worktree-cache-copy.config.js'), `
    import { shared } from './shared.js'
    export default { caches: [...shared, 'b'] }
  `)
  mkdirSync(join(target, 'nested'))
  run(join(target, 'nested'))
  for (const key of ['a', 'b']) assert.equal(readFileSync(join(target, key, 'key'), 'utf8'), key)
})

for (const [ext, source] of [
  ['mjs', 'export default { caches: ["cache"] }'],
  ['cjs', 'module.exports = { caches: ["cache"] }'],
] as const) {
  test(`restores caches from .${ext} config`, t => {
    const { main, target } = fixture(t)
    put(join(main, 'cache/key'), 'value')
    put(join(target, `worktree-cache-copy.config.${ext}`), source)
    run(target)
    assert.equal(readFileSync(join(target, 'cache/key'), 'utf8'), 'value')
  })
}

test('uses the first config and skips JavaScript execution for explicit paths', t => {
  const { main, target } = fixture(t)
  put(join(main, 'cache/key'), 'value')
  put(join(target, 'worktree-cache-copy.config.js'), 'throw new Error("unexpected execution")')
  run(target, 'missing')
  put(join(target, 'worktree-cache-copy.config.jsonc'), '{')
  put(join(target, 'worktree-cache-copy.config.json'), '{"caches":["cache"]}')
  run(target)
  assert.equal(readFileSync(join(target, 'cache/key'), 'utf8'), 'value')
})

for (const [ext, source] of [
  ['jsonc', '{"caches":["cache"]'],
  ['js', 'throw new Error("bad config")'],
  ['mjs', 'export default { caches: ["cache", "../outside"] }'],
  ['mjs', 'export default { caches: ["cache", , "other"] }'],
] as const) {
  test(`rejects invalid .${ext} config before copying: ${source}`, t => {
    const { main, target } = fixture(t)
    put(join(main, 'cache/key'), 'value')
    const name = `worktree-cache-copy.config.${ext}`
    put(join(target, name), source)
    const result = spawnSync(process.execPath, [cli], { cwd: target, encoding: 'utf8' })
    assert.equal(result.status, 2, result.stderr)
    assert.ok(result.stderr.includes(name))
    assert.ok(!existsSync(join(target, 'cache')))
  })
}

test('rejects malformed config before copying and allows explicit glob overrides', t => {
  const { main, target } = fixture(t)
  put(join(main, 'cache/key'), 'value')
  const config = join(target, 'worktree-cache-copy.config.json')
  for (const content of ['{', '{}', '{"caches":[]}', '{"caches":["cache",1]}', '{"caches":["cache","../*"]}']) {
    put(config, content)
    const result = spawnSync(process.execPath, [cli], { cwd: target, encoding: 'utf8' })
    assert.equal(result.status, 2)
    assert.match(result.stderr, /worktree-cache-copy.config.json/)
    assert.ok(!existsSync(join(target, 'cache')))
  }
  run(target, 'cache/k?y')
  assert.equal(readFileSync(join(target, 'cache/key'), 'utf8'), 'value')
})

test('glob expansion skips linked directories and Git metadata', t => {
  const { main, target, base } = fixture(t)
  put(join(base, 'outside/cache/key'), 'outside')
  mkdirSync(join(main, 'packages'))
  symlinkSync(join(base, 'outside'), join(main, 'packages/link'))
  put(join(main, 'packages/.git/cache/key'), 'hidden')
  run(target, 'packages/*/cache', 'packages/.*/cache')
  assert.ok(!existsSync(join(target, 'packages')))
})
