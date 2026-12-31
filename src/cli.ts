#!/usr/bin/env node
import { copyCaches, validPaths } from './cache.js'
import { attempt } from './result.js'
import { worktrees } from './worktrees.js'

const paths = [...new Set(process.argv.slice(2))]
const usage = 'Usage: worktree-cache-copy <relative-directory> [...]'
const warn = (message: string) => console.error('worktree-cache-copy:', message)

if (paths.length === 1 && (paths[0] === '--help' || paths[0] === '-h')) {
  console.log(usage)
} else if (!validPaths(paths)) {
  warn(usage)
  process.exitCode = 2
} else {
  const result = attempt(worktrees)
  if (result.ok) copyCaches(result.value, paths, warn)
  else warn(result.error)
}
