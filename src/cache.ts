import {
  constants, copyFileSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  renameSync, rmSync,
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

function sources({ root, candidates }: Worktrees, patterns: readonly string[], warn: Warn) {
  const available = []
  for (const { directory, distance } of candidates) {
    const caches = []
    let modified = -Infinity
    for (const path of cachePaths(directory, patterns, warn)) {
      const cache = attempt(() => {
        const target = location(root, path)
        if (!target || stat(target)) return
        const source = location(directory, path)
        const info = source && stat(source)
        if (info && (info.isFile() || readdirSync(source).length > 0)) {
          return { path, source, target, modified: Number(info.mtimeMs) }
        }
      })
      if (!cache.ok) warn(cache.error)
      else if (cache.value) {
        caches.push(cache.value)
        modified = Math.max(modified, cache.value.modified)
      }
    }
    if (!caches.length) continue
    const rank = attempt(distance)
    if (!rank.ok) warn(rank.error)
    else available.push({ caches, distance: rank.value, modified })
  }
  return available.sort((a, b) => a.distance - b.distance || b.modified - a.modified)
}

// Check the entire tree again before publishing, including directories where
// files may have appeared or disappeared while another file was being copied.
function snapshot(source: string, target?: string) {
  const entries = new Map<string, readonly bigint[]>()
  function visit(path: string, destination?: string): boolean {
    const info = stat(path)
    if (!info || (!info.isDirectory() && !info.isFile())) return false
    entries.set(path, [info.ino, info.size, info.ctimeNs])
    if (info.isFile()) {
      if (destination) copyFileSync(path, destination, constants.COPYFILE_FICLONE)
      return true
    }
    if (destination) mkdirSync(destination)
    for (const name of readdirSync(path)) {
      if (name.toLowerCase() === '.git' ||
          !visit(join(path, name), destination && join(destination, name))) return false
    }
    return true
  }
  return visit(source, target) ? entries : undefined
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
