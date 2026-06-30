/**
 * Smoke test: `bash ./bin/claude-haha --version` exits 0. This is the
 * invocation recommended for non-Windows users in README.md and the
 * path explicitly preserved by the startup-chain unification (P0-1).
 */

import { spawnSync } from 'node:child_process'
import { describe, expect, test } from 'bun:test'

import {
  BUNDLED_BUN_EXE,
  bashEnvWithBun,
  PROJECT_ROOT,
} from '../_helpers/bun.ts'

describe('startup: bash ./bin/claude-haha --version', () => {
  test('exits 0 with the project bun.exe on PATH', () => {
    // Bash on Windows auto-resolves `bun` to `bun.exe` when the dir is
    // on PATH. This is what the wrapper relies on.
    const result = spawnSync('bash', ['./bin/claude-haha', '--version'], {
      encoding: 'utf8',
      cwd: PROJECT_ROOT,
      env: bashEnvWithBun(),
    })

    expect(result.status).toBe(0)
    const stdout = (result.stdout ?? '').trim()
    expect(stdout.length).toBeGreaterThan(0)
  })

  test('bin/claude-haha script is executable', () => {
    const probe = spawnSync('test', ['-x', './bin/claude-haha'], {
      encoding: 'utf8',
      cwd: PROJECT_ROOT,
    })
    expect(probe.status).toBe(0)
  })

  test('bundled bun.exe is present and runnable', () => {
    // If this fails, the upstream bun.zip hasn't been unpacked. The
    // first-time setup in README.md needs to be re-run.
    const probe = spawnSync(BUNDLED_BUN_EXE, ['--version'], {
      encoding: 'utf8',
      cwd: PROJECT_ROOT,
    })
    expect(probe.status).toBe(0)
  })
})
