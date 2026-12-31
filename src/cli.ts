#!/usr/bin/env node
import { copyCaches } from './cache.js'
import { configNames, patterns } from './config.js'
import { attempt } from './result.js'
import { worktrees } from './worktrees.js'

const warn = (message: string) => console.error('worktree-cache-copy:', message)

async function main(args: readonly string[]) {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    console.log(`Usage: worktree-cache-copy [<path-or-glob> ...]
Without arguments, reads "caches" from the first file found at the Git worktree root:
  ${configNames.join('\n  ')}
JavaScript configs execute code. Only use trusted worktrees.`)
    return
  }
  const trees = attempt(worktrees)
  if (!trees.ok) return warn(trees.error)
  const input = await patterns(trees.value.root, args)
  if (!input.ok) {
    warn(input.error)
    process.exitCode = 2
    return
  }
  copyCaches(trees.value, input.value, warn)
}

await main(process.argv.slice(2))
