/**
 * Shared helpers for smoke tests.
 *
 * Locates a runnable `bun` binary without assuming the user's shell PATH
 * already exposes one. Three resolution strategies, in order:
 *   1. `bun` is already on PATH (Windows bash auto-resolves to `bun.exe`).
 *   2. The bundled `./bun.exe` in the project root is reachable.
 *   3. None of the above — callers should treat this as a skip condition.
 *
 * See self-optimization-plan.md §4 P0-2 for the rationale.
 */

import { spawnSync } from 'node:child_process'
import * as path from 'node:path'

// tests/_helpers/ -> project root
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..')

export const BUNDLED_BUN_EXE = path.join(PROJECT_ROOT, 'bun.exe')

export type BunResolution =
  | { kind: 'path'; bun: string; source: 'PATH' | 'bundled' }
  | { kind: 'none'; reason: string }

/**
 * Resolve a `bun` invocation command. Returns an argv-prefix to prepend
 * to test invocations, or `null` if no `bun` is reachable.
 *
 * `mode === 'path'` returns `{ kind: 'path', bun: 'bun' }` (callers should
 * invoke `bunSubcommand` directly, letting shell PATH resolution apply).
 *
 * `mode === 'bundled'` returns `{ kind: 'path', bun: <abs path to bun.exe> }`.
 */
export function resolveBun(): BunResolution {
  // 1) Try PATH resolution via bash (handles Windows `bun` -> `bun.exe`).
  const viaPath = spawnSync(
    'bash',
    ['-lc', 'command -v bun || true'],
    { encoding: 'utf8', cwd: PROJECT_ROOT },
  )
  const found = viaPath.stdout?.trim()
  if (found) {
    return { kind: 'path', bun: 'bun', source: 'PATH' }
  }

  // 2) Bundled ./bun.exe fallback (project ships a copy in tree).
  const probe = spawnSync(BUNDLED_BUN_EXE, ['--version'], {
    encoding: 'utf8',
    cwd: PROJECT_ROOT,
  })
  if (probe.status === 0) {
    return { kind: 'path', bun: BUNDLED_BUN_EXE, source: 'bundled' }
  }

  return {
    kind: 'none',
    reason: `bun not on PATH and ${BUNDLED_BUN_EXE} not executable`,
  }
}

/**
 * Build a child-process env that prepends the project root to `PATH`,
 * so spawned `bash` shells can resolve `bun` -> `./bun.exe` even on
 * machines where `bun` is not on PATH.
 */
export function bashEnvWithBun(
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const sep = process.platform === 'win32' ? ';' : ':'
  const existing = baseEnv.PATH ?? baseEnv.Path ?? ''
  return {
    ...baseEnv,
    PATH: `${PROJECT_ROOT}${sep}${existing}`,
  }
}

/**
 * Spawn a one-shot bun script and return the result.
 */
export function spawnBun(
  bunCmd: string,
  args: string[],
  options: {
    env?: NodeJS.ProcessEnv
    cwd?: string
    timeoutMs?: number
  } = {},
) {
  return spawnSync(bunCmd, args, {
    encoding: 'utf8',
    cwd: options.cwd ?? PROJECT_ROOT,
    env: options.env,
    timeout: options.timeoutMs ?? 30_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}
