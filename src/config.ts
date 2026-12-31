import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { attempt, type Result } from './result.js'

export const configName = 'worktree-cache-copy.config.json'

function validPattern(path: unknown): path is string {
  return typeof path === 'string' && !/^[A-Za-z]:|^[-!]|[\\\0]/.test(path) &&
    path.split('/').every(part => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git')
}

export function patterns(root: string, args: readonly string[]): Result<readonly string[]> {
  let paths: unknown = args
  if (!args.length) {
    const config = attempt((): unknown => JSON.parse(readFileSync(join(root, configName), 'utf8')))
    if (!config.ok) return { ok: false, error: `${configName}: ${config.error}` }
    const value = config.value
    paths = value && typeof value === 'object' && 'caches' in value ? value.caches : undefined
  }
  if (!Array.isArray(paths) || !paths.length || !paths.every(validPattern)) {
    return { ok: false, error: args.length ? 'Invalid relative path' : `${configName}: expected a non-empty "caches" array of relative paths` }
  }
  const unique = [...new Set(paths)]
  if (unique.some(path => unique.some(other => other.startsWith(path + '/')))) {
    return { ok: false, error: 'Overlapping cache paths' }
  }
  return { ok: true, value: unique }
}
