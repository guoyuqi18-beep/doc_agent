/**
 * Smoke test: `bun run ./src/entrypoints/start.ts --version` exits 0 and
 * prints a version string. This exercises the canonical entry that the
 * bash wrapper now invokes (see self-optimization-plan.md §4 P0-1).
 */

import { describe, expect, test } from 'bun:test'

import {
  PROJECT_ROOT,
  resolveBun,
  spawnBun,
} from '../_helpers/bun.ts'

describe('startup: start.ts --version', () => {
  test('exits 0 and prints a version string', () => {
    const bun = resolveBun()
    if (bun.kind === 'none') {
      // Surface the reason so a CI failure is diagnosable.
      console.warn(`[skipped] ${bun.reason}`)
      return
    }

    const result = spawnBun(bun.bun, [
      '--env-file=.env',
      './src/entrypoints/start.ts',
      '--version',
    ])

    expect(result.status).toBe(0)
    // The version is inlined at build time via MACRO.VERSION
    // (preload.ts: --version prints `999.0.0-local (Claude Code)`).
    // Don't pin the exact format; just assert we got non-empty output
    // that looks like a version.
    const stdout = (result.stdout ?? '').trim()
    expect(stdout.length).toBeGreaterThan(0)
    expect(stdout.toLowerCase()).toMatch(/(version|999)/)
  })

  test('project root resolves to the expected directory', () => {
    // Sanity check the helper. Catches a future restructure.
    expect(PROJECT_ROOT.endsWith('cc-haha-dev')).toBeTrue()
  })
})
