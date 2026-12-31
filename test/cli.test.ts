import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync,
  symlinkSync, utimesSync, writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url))

function fixture(t: TestContext) {
  mkdirSync('.tmp', { recursive: true })
  const base = mkdtempSync(resolve('.tmp', 'cli-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const main = join(base, 'main')
  const target = join(base, 'linked tree')
  const git = (...args: string[]) => execFileSync('git', ['-C', main, ...args])
  mkdirSync(main)
  git('init', '-q')
  const commit = () => git('-c', 'user.name=test', '-c', 'user.email=test@example.org',
    'commit', '--allow-empty', '-qm', 'fixture')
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

test('selects a nearby source for each missing path and keeps copies independent', t => {
  const { main, base, target, add, commit } = fixture(t)
  const near = join(base, 'other tree')
  add(near)
  commit()
  put(join(near, 'a/file'), 'near')
  put(join(main, 'a/file'), 'far')
  put(join(main, 'b/nested/file'), 'other')
  run(target, 'a', 'b', 'missing')
  assert.equal(readFileSync(join(target, 'a/file'), 'utf8'), 'near')
  assert.equal(readFileSync(join(target, 'b/nested/file'), 'utf8'), 'other')
  assert.ok(!existsSync(join(target, 'missing')))
  put(join(target, 'a/file'), 'local')
  run(target, 'a')
  assert.equal(readFileSync(join(target, 'a/file'), 'utf8'), 'local')
  assert.equal(readFileSync(join(near, 'a/file'), 'utf8'), 'near')
})

test('breaks equal distance ties by directory modification time', t => {
  const { main, base, target, add } = fixture(t)
  const recent = join(base, 'recent')
  add(recent)
  put(join(main, 'cache/key'), 'old')
  put(join(recent, 'cache/key'), 'new')
  utimesSync(join(main, 'cache'), 1, 1)
  run(target, 'cache')
  assert.equal(readFileSync(join(target, 'cache/key'), 'utf8'), 'new')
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
