import {
  constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  renameSync, rmSync,
} from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { attempt } from './result.js'
import type { Worktrees } from './worktrees.js'

type Warn = (message: string) => void

export function validPaths(paths: readonly string[]) {
  return paths.length > 0 && paths.every(path =>
    !isAbsolute(path) && !path.startsWith('-') &&
    !path.includes('\\') &&
    path.split('/').every(part => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git') &&
    !paths.some(other => other.startsWith(path + '/'))
  )
}

function stat(path: string) {
  return lstatSync(path, { throwIfNoEntry: false, bigint: true })
}

// An ancestor symlink could redirect a relative cache path outside its worktree.
function location(root: string, path: string) {
  let current = root
  for (const part of path.split('/')) {
    current = join(current, part)
    const entry = stat(current)
    if (entry && !entry.isDirectory()) return
  }
  return current
}

function sources(candidates: Worktrees['candidates'], path: string, warn: Warn) {
  const available = []
  for (const { directory, distance } of candidates) {
    const candidate = attempt(() => {
      const source = location(directory, path)
      const info = source && stat(source)
      if (info && readdirSync(source).length > 0) {
        return { source, distance: distance(), modified: Number(info.mtimeMs) }
      }
    })
    if (!candidate.ok) warn(candidate.error)
    else if (candidate.value) available.push(candidate.value)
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

function restore(source: string, target: string) {
  mkdirSync(dirname(target), { recursive: true })
  const stage = mkdtempSync(join(dirname(target), '.worktree-cache-copy-'))
  try {
    const pending = join(stage, 'cache')
    const before = snapshot(source, pending)
    if (!before || !isDeepStrictEqual(before, snapshot(source))) return false
    if (stat(target)) return false
    renameSync(pending, target)
    return true
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

export function copyCaches({ root, candidates }: Worktrees, paths: readonly string[], warn: Warn) {
  for (const path of paths) {
    const destination = attempt(() => {
      const target = location(root, path)
      return target && !stat(target) ? target : undefined
    })
    if (!destination.ok) {
      warn(destination.error)
      continue
    }
    const target = destination.value
    if (!target) continue
    for (const { source } of sources(candidates, path, warn)) {
      const result = attempt(() => restore(source, target))
      if (!result.ok) warn(result.error)
      else if (!result.value) warn(`Skipped unsafe or changing cache: ${source}`)
      else {
        console.log(`worktree-cache-copy: ${path} <- ${source}`)
        break
      }
    }
  }
}
