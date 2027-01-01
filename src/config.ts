import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse, printParseErrorCode, type ParseError } from 'jsonc-parser'
import type { Result } from './result.js'

export const configNames = ['json', 'jsonc', 'js', 'mjs', 'cjs'].map(ext => `worktree-cache-copy.config.${ext}`)

async function readConfig(path: string): Promise<Result<unknown>> {
  if (path.endsWith('.json')) return { ok: true, value: JSON.parse(readFileSync(path, 'utf8')) }
  if (path.endsWith('.jsonc')) {
    const errors: ParseError[] = []
    const value: unknown = parse(readFileSync(path, 'utf8'), errors, { allowTrailingComma: true })
    const first = errors[0]
    if (first) return { ok: false, error: `${printParseErrorCode(first.error)} at offset ${first.offset}` }
    return { ok: true, value }
  }
  return { ok: true, value: (await import(pathToFileURL(path).href)).default }
}

function validPattern(path: unknown): path is string {
  return typeof path === 'string' && !/^[A-Za-z]:|^[-!]|[\\\0]/.test(path) &&
    path.split('/').every(part => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git')
}

export async function patterns(root: string, args: readonly string[]): Promise<Result<readonly string[]>> {
  if (args.length) return validate(args, 'Invalid relative path')

  const name = configNames.find(candidate => existsSync(join(root, candidate)))
  if (!name) return { ok: false, error: `No config found. Expected one of: ${configNames.join(', ')}` }
  try {
    const config = await readConfig(join(root, name))
    if (!config.ok) return { ok: false, error: `${name}: ${config.error}` }
    const value = config.value
    const paths = value && typeof value === 'object' && 'caches' in value ? value.caches : undefined
    return validate(paths, `${name}: expected a non-empty "caches" array of relative paths`)
  } catch (error) {
    return { ok: false, error: `${name}: ${error instanceof Error ? error.message : String(error)}` }
  }
}

function validate(paths: unknown, error: string): Result<readonly string[]> {
  if (!Array.isArray(paths) || !paths.length) return { ok: false, error }
  const unique = [...new Set(paths)]
  if (!unique.every(validPattern)) return { ok: false, error }
  if (unique.some(path => unique.some(other => other.startsWith(path + '/')))) {
    return { ok: false, error: 'Overlapping cache paths' }
  }
  return { ok: true, value: unique }
}
