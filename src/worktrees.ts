import { execFileSync } from 'node:child_process'

export type Worktrees = {
  root: string
  candidates: readonly { directory: string; distance: (modified: number) => number }[]
}

function git(...args: string[]) {
  return execFileSync('git', args, {
    maxBuffer: 64 * 1024 * 1024,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).replace(/\n$/, '')
}

function estimatedCommit(head: string, modified: number) {
  // Git timestamps have second precision. Merge histories need not be chronological.
  const after = new Date((Math.floor(modified / 1000) + 1) * 1000).toISOString()
  const log = git('log', '--since-as-filter=' + after, '--format=%ct %H', head, '--')
  let earliest = Infinity
  let commit = head
  for (const line of log.split('\n')) {
    const [time, hash] = line.split(' ')
    if (hash && Number(time) < earliest) {
      earliest = Number(time)
      commit = hash
    }
  }
  return commit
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

    const hash = head.slice('HEAD '.length)
    candidates.push({
      directory,
      distance(modified: number) {
        const commit = estimatedCommit(hash, modified)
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
