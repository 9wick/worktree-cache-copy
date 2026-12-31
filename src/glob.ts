import { lstatSync, readdirSync } from 'node:fs'
import { join, matchesGlob } from 'node:path'
import { attempt } from './result.js'
import type { Worktrees } from './worktrees.js'

function dynamic(part: string) {
  return /[*?[{(]/.test(part)
}

// Match one level at a time so ** never walks the pnpm store or follows links.
function expand(root: string, pattern: string, paths: Set<string>) {
  const parts = pattern.split('/')
  const visited = new Set<string>()
  function walk(parent: string, index: number) {
    const part = parts[index]
    if (!part || visited.has(index + ':' + parent)) return
    visited.add(index + ':' + parent)
    const directory = join(root, parent)
    const recursive = part === '**'
    if (recursive && index + 1 < parts.length) walk(parent, index + 1)
    const names = dynamic(part) ? readdirSync(directory) : [part]
    for (const name of names) {
      if (name.toLowerCase() === '.git' || (recursive && name === 'node_modules')) continue
      if (!recursive && name !== part && !matchesGlob(name, part)) continue
      if (name.startsWith('.') && !part.startsWith('.')) continue
      const path = parent ? parent + '/' + name : name
      const info = lstatSync(join(root, path), { throwIfNoEntry: false })
      if (!info || info.isSymbolicLink()) continue
      if (index === parts.length - 1) paths.add(path)
      else if (info.isDirectory()) walk(path, recursive ? index : index + 1)
    }
  }
  walk('', 0)
}

export function cachePaths(candidates: Worktrees['candidates'], patterns: readonly string[], warn: (message: string) => void) {
  const paths = new Set<string>()
  for (const pattern of patterns) {
    if (!dynamic(pattern)) {
      paths.add(pattern)
      continue
    }
    for (const { directory } of candidates) {
      const result = attempt(() => expand(directory, pattern, paths))
      if (!result.ok) warn(result.error)
    }
  }
  return paths
}
