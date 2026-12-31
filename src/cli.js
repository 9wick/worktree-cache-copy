#!/usr/bin/env node
import { copyCaches, validPaths } from './cache.js'
import { worktrees } from './worktrees.js'

const paths = [...new Set(process.argv.slice(2))]
const usage = 'Usage: worktree-cache-copy <relative-directory> [...]'
const warn = message => console.error('worktree-cache-copy:', message)

if (paths.length === 1 && ['--help', '-h'].includes(paths[0])) {
  console.log(usage)
} else if (!validPaths(paths)) {
  warn(usage)
  process.exitCode = 2
} else {
  try {
    copyCaches(worktrees(), paths, warn)
  } catch (error) {
    warn(error.message)
  }
}
