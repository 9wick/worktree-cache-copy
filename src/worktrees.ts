import { execFileSync } from 'node:child_process'

export type Worktrees = {
  root: string
  candidates: readonly { directory: string; distance: () => number }[]
}

function git(...args: string[]) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).replace(/\n$/, '')
}

export function worktrees(): Worktrees {
  const root = git('rev-parse', '--show-toplevel')
  const records = git('worktree', 'list', '--porcelain', '-z').split('\0\0')
  const candidates = []
  const distances = new Map<string, number>()
  for (const record of records) {
    const [path, head, ...flags] = record.split('\0')
    if (!path?.startsWith('worktree ')) continue
    const directory = path.slice('worktree '.length)
    if (directory === root || !head?.startsWith('HEAD ') ||
        flags.some(flag => flag.startsWith('prunable'))) continue

    const commit = head.slice('HEAD '.length)
    candidates.push({
      directory,
      distance() {
        const cached = distances.get(commit)
        if (cached !== undefined) return cached
        const distance = Number(git('rev-list', '--count', 'HEAD...' + commit))
        distances.set(commit, distance)
        return distance
      },
    })
  }
  return { root, candidates }
}
