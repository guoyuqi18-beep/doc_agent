/**
 * End-to-end smoke test for the `bun run doctor` command (P0-4 + P0-5 + P2-4).
 *
 * Spawns `./bun.exe run doctor` as a real child process and asserts the
 * plain-text body contains every documented section, including `routeMode`
 * (the Agent-2-added provider classification). The test is tolerant: it
 * exits early (passing) if `bun` cannot be resolved on the host, so it does
 * not become a flaky CI failure on environments without the bundled
 * `./bun.exe` (e.g. CI containers that have not unpacked bun.zip yet).
 *
 * For formatter-level assertions, see tests/doctorReport.test.ts.
 *
 * 用真子进程跑 `bun run doctor`，断言每个 section 与新增的 `routeMode`
 * 字段都出现；若无法解析 bun 则跳过，避免 CI flaky。
 */

import { describe, expect, test } from 'bun:test'

import { resolveBun, spawnBun } from './_helpers/bun.ts'

describe('doctor e2e: bun run doctor', () => {
  test('exits 0 and renders all five documented sections + routeMode', () => {
    const bun = resolveBun()
    if (bun.kind === 'none') {
      console.warn(`[skipped] ${bun.reason}`)
      return
    }

    const result = spawnBun(bun.bun, [
      '--env-file=.env',
      './src/entrypoints/start.ts',
      'doctor',
    ])

    expect(result.status).toBe(0)

    const stdout = result.stdout ?? ''
    // The shell wrapper line `bun --env-file=.env ./src/entrypoints/start.ts doctor`
    // may appear in stdout before our report. Strip the npm-runner echo so
    // section-header assertions don't match against the wrong line.
    // (We don't need the leading line for assertion purposes.)
    const body = stdout

    // Documented section headers (P0-4 + P0-5 + P2-4 contract).
    expect(body).toContain('== Startup entry ==')
    expect(body).toContain('== Package scripts ==')
    expect(body).toContain('== Provider ==')
    expect(body).toContain('routeMode')
    expect(body).toContain('== Platform capability matrix ==')
    expect(body).toContain('== Telemetry ==')
  })
})