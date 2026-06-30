/**
 * Smoke test: when `CLAUDE_CODE_FORCE_RECOVERY_CLI=1` is set, start.ts
 * routes to `src/localRecoveryCli.ts` instead of `src/entrypoints/cli.tsx`.
 * We exercise the routing with `--help`, which is handled by both paths
 * and exits cleanly without any API key.
 */

import { describe, expect, test } from 'bun:test'

import { resolveBun, spawnBun } from '../_helpers/bun.ts'

describe('startup: recovery-CLI routing does not crash', () => {
  test('start.ts with CLAUDE_CODE_FORCE_RECOVERY_CLI=1 exits 0 on --help', () => {
    const bun = resolveBun()
    if (bun.kind === 'none') {
      console.warn(`[skipped] ${bun.reason}`)
      return
    }

    const result = spawnBun(
      bun.bun,
      [
        '--env-file=.env',
        './src/entrypoints/start.ts',
        '--help',
      ],
      {
        env: {
          ...process.env,
          CLAUDE_CODE_FORCE_RECOVERY_CLI: '1',
        },
      },
    )

    // localRecoveryCli.ts prints help and returns. Process should exit 0.
    // If the routing is broken (e.g. accidentally loaded cli.tsx instead),
    // cli.tsx would try to render Ink and either hang or print different
    // help text — neither is "exit 0 with the recovery-CLI help string".
    expect(result.status).toBe(0)
    const stdout = (result.stdout ?? '').toLowerCase()
    expect(stdout).toMatch(/usage/)
  })

  test('start.ts with CLAUDE_CODE_FORCE_RECOVERY_CLI unset routes elsewhere', () => {
    const bun = resolveBun()
    if (bun.kind === 'none') {
      console.warn(`[skipped] ${bun.reason}`)
      return
    }

    // Without the env var, start.ts routes into cli.tsx, which uses
    // Commander.js. --version exits 0 cleanly.
    const result = spawnBun(
      bun.bun,
      [
        '--env-file=.env',
        './src/entrypoints/start.ts',
        '--version',
      ],
      {
        env: {
          ...process.env,
          CLAUDE_CODE_FORCE_RECOVERY_CLI: undefined,
        },
      },
    )

    expect(result.status).toBe(0)
  })
})
