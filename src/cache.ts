import {
  constants, copyFileSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  renameSync, rmSync, utimesSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { cachePaths } from './glob.js'
import { attempt } from './result.js'
import type { Worktrees } from './worktrees.js'

type Warn = (message: string) => void

function stat(path: string) {
  return lstatSync(path, { throwIfNoEntry: false, bigint: true })
}

// An ancestor symlink could redirect a relative cache path outside its worktree.
function location(root: string, path: string) {
  let current = root
  const parts = path.split('/')
  for (const [index, part] of parts.entries()) {
    current = join(current, part)
    const entry = stat(current)
    if (entry && !entry.isDirectory() && !(index === parts.length - 1 && entry.isFile())) return
  }
  return current
}

function* sources({ root, candidates }: Worktrees, patterns: readonly string[], warn: Warn) {
  const available = []
  for (const { directory, distance } of candidates) {
    const caches = []
    let modified = -Infinity
    for (const path of cachePaths(directory, patterns, warn)) {
      const cache = attempt(() => {
        const target = location(root, path)
        if (!target || stat(target)) return
        const source = location(directory, path)
        if (!source || !stat(source)) return
        const modified = scan(source)
        if (modified === undefined) warn(`Skipped unsafe or changing cache: ${source}`)
        else if (Number.isFinite(modified)) return { path, source, target, modified }
      })
      if (!cache.ok) warn(cache.error)
      else if (cache.value) {
        caches.push(cache.value)
        modified = Math.max(modified, cache.value.modified)
      }
    }
    if (!caches.length) continue
    const rank = attempt(() => distance(modified))
    if (!rank.ok) warn(rank.error)
    else if (rank.value === 0) yield { caches, distance: 0 }
    else available.push({ caches, distance: rank.value })
  }
  yield* available.sort((a, b) => a.distance - b.distance)
}

function scan(source: string, entries?: Map<string, readonly bigint[]>, target?: string) {
  let modified = -Infinity
  function visit(path: string, destination?: string): boolean {
    const info = stat(path)
    if (!info || (!info.isDirectory() && !info.isFile())) return false
    entries?.set(path, [info.ino, info.size, info.ctimeNs])
    if (info.isFile()) {
      if (destination) copyFileSync(path, destination, constants.COPYFILE_FICLONE)
    } else {
      const names = readdirSync(path)
      if (path === source && !names.length) return true
      if (destination) mkdirSync(destination)
      for (const name of names) {
        if (name.toLowerCase() === '.git' ||
            !visit(join(path, name), destination && join(destination, name))) return false
      }
    }
    modified = Math.max(modified, Number(info.mtimeMs))
    // Creating children changes the parent directory's mtime.
    if (destination) utimesSync(destination, info.atime, info.mtime)
    return true
  }
  return visit(source, target) ? modified : undefined
}

function snapshot(source: string, target?: string) {
  const entries = new Map<string, readonly bigint[]>()
  const modified = scan(source, entries, target)
  return Number.isFinite(modified) ? entries : undefined
}

function restore(source: string, target: string, warn: Warn) {
  mkdirSync(dirname(target), { recursive: true })
  const stage = mkdtempSync(join(dirname(target), '.worktree-cache-copy-'))
  try {
    const pending = join(stage, 'cache')
    const before = snapshot(source, pending)
    if (!before || !isDeepStrictEqual(before, snapshot(source))) return false
    if (stat(target)) return false
    if (stat(pending)?.isFile()) linkSync(pending, target)
    else renameSync(pending, target)
    return true
  } finally {
    const cleanup = attempt(() => rmSync(stage, { recursive: true, force: true }))
    if (!cleanup.ok) warn(cleanup.error)
  }
}

export function copyCaches(trees: Worktrees, patterns: readonly string[], warn: Warn) {
  for (const { caches } of sources(trees, patterns, warn)) {
    let restored = false
    for (const { path, source, target } of caches) {
      const result = attempt(() => restore(source, target, warn))
      if (!result.ok) warn(result.error)
      else if (!result.value) warn(`Skipped unsafe or changing cache: ${source}`)
      else {
        console.log(`worktree-cache-copy: ${path} <- ${source}`)
        restored = true
      }
    }
    if (restored) return
  }
}
