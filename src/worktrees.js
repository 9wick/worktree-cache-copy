import { execFileSync } from 'node:child_process'

function git(...args) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).replace(/\n$/, '')
}

export function worktrees() {
  const root = git('rev-parse', '--show-toplevel')
  const records = git('worktree', 'list', '--porcelain', '-z').split('\0\0')
  const candidates = []
  const distances = new Map()
  for (const record of records) {
    const [path, head, ...flags] = record.split('\0')
    const directory = path.slice('worktree '.length)
    if (directory === root || !head?.startsWith('HEAD ') ||
        flags.some(flag => flag.startsWith('prunable'))) continue

    const commit = head.slice('HEAD '.length)
    candidates.push({
      directory,
      distance() {
        if (!distances.has(commit)) {
          distances.set(commit, Number(git('rev-list', '--count', 'HEAD...' + commit)))
        }
        return distances.get(commit)
      },
    })
  }
  return { root, candidates }
}
