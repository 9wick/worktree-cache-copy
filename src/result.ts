export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

export function attempt<T>(operation: () => T): Result<T> {
  try {
    return { ok: true, value: operation() }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
