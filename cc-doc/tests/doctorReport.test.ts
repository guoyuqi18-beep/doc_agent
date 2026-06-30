/**
 * Unit tests for `src/commands/doctor/doctorReport.ts` (P0-4 + P0-5 + P2-4).
 *
 * The doctor formatter composes all the diagnostic surfaces into a single
 * plain-text body. It must never throw — a partial environment should yield
 * a degraded but populated report rather than an exception.
 *
 * doctorReport 必须不抛异常；每个子模块都在 try/catch 之内，失败时降级为
 * "not available" 提示。
 */

import { describe, expect, test } from 'bun:test'

import { buildDoctorReport } from '../src/commands/doctor/doctorReport.ts'

/**
 * Run `buildDoctorReport()` with a synthetic ANTHROPIC_BASE_URL / USER_TYPE
 * and restore the previous values afterward. This lets the routeMode +
 * providerCompat assertions exercise specific URLs without leaking state
 * into sibling tests.
 *
 * 用临时 env 跑 doctor，再恢复原值；让 routeMode / providerCompat
 * 断言可以针对具体 URL，但不会影响其它测试。
 */
async function withEnv<T>(
  overrides: { ANTHROPIC_BASE_URL?: string; USER_TYPE?: string },
  fn: () => Promise<T>,
): Promise<T> {
  const savedBase = process.env.ANTHROPIC_BASE_URL
  const savedUserType = process.env.USER_TYPE
  if (overrides.ANTHROPIC_BASE_URL === undefined) {
    delete process.env.ANTHROPIC_BASE_URL
  } else {
    process.env.ANTHROPIC_BASE_URL = overrides.ANTHROPIC_BASE_URL
  }
  if (overrides.USER_TYPE === undefined) {
    delete process.env.USER_TYPE
  } else {
    process.env.USER_TYPE = overrides.USER_TYPE
  }
  try {
    return await fn()
  } finally {
    if (savedBase === undefined) {
      delete process.env.ANTHROPIC_BASE_URL
    } else {
      process.env.ANTHROPIC_BASE_URL = savedBase
    }
    if (savedUserType === undefined) {
      delete process.env.USER_TYPE
    } else {
      process.env.USER_TYPE = savedUserType
    }
  }
}

describe('buildDoctorReport', () => {
  test('returns a non-empty plain-text body', async () => {
    const text = await buildDoctorReport()
    expect(typeof text).toBe('string')
    expect(text.length).toBeGreaterThan(0)
  })

  test('includes the documented section headers', async () => {
    const text = await buildDoctorReport()
    expect(text).toContain('== Startup entry ==')
    expect(text).toContain('== Package scripts ==')
    expect(text).toContain('== Provider ==')
    expect(text).toContain('== Platform capability matrix ==')
    expect(text).toContain('== Telemetry ==')
  })

  test('does not throw even if a sub-module misbehaves', async () => {
    // The doctor wraps each sub-section in try/catch. We assert that on a
    // healthy environment the call resolves (and not rejects).
    let resolved = false
    await expect(
      buildDoctorReport().then(() => {
        resolved = true
      }),
    ).resolves.toBeUndefined()
    expect(resolved).toBe(true)
  })

  test('package scripts section lists the expected scripts', async () => {
    const text = await buildDoctorReport()
    // scripts.start / claude-haha / doctor / test / test:smoke are all
    // expected to be present in this build.
    expect(text).toMatch(/start\s+\.\/bun\.exe/)
    expect(text).toMatch(/doctor\s+\.\/bun\.exe/)
    expect(text).toMatch(/test\s+\.\/bun\.exe test/)
  })

  test('platform capability section covers the matrix keys', async () => {
    const text = await buildDoctorReport()
    expect(text).toMatch(/shell\s+(yes|no)\b/)
    expect(text).toMatch(/gitBash\s+(yes|no)\b/)
    expect(text).toMatch(/ripgrep\s+(yes|no)\b/)
    expect(text).toMatch(/powershell\s+(yes|no)\b/)
    expect(text).toMatch(/computerUse\s+(yes|no)\b/)
    expect(text).toMatch(/voice\s+(yes|no)\b/)
    expect(text).toMatch(/chromeMcp\s+(yes|no)\b/)
    expect(text).toMatch(/sandbox\s+(yes|no)\b/)
  })

  test('telemetry section renders the kill switches', async () => {
    const text = await buildDoctorReport()
    expect(text).toContain('DISABLE_TELEMETRY')
    expect(text).toContain('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC')
    expect(text).toContain('Datadog')
    expect(text).toContain('BigQuery')
    expect(text).toContain('OTel')
    expect(text).toContain('first-party analytics')
  })

  test('provider section includes a routeMode line', async () => {
    const text = await buildDoctorReport()
    // 新的 Provider section 必须显式显示 routeMode，不再用
    // apiProvider firstParty + firstPartyUrl no 这种容易误导的组合。
    expect(text).toContain('routeMode')
    expect(text).toContain('firstPartyUrl')
    expect(text).toContain('compat id')
    expect(text).toContain('compat name')
    // 老的误导性字段 apiProvider 不应再出现。
    expect(text).not.toMatch(/^\s*apiProvider\b/m)
  })

  test('routeMode reports first-party SDK stream when env is unset', async () => {
    const text = await withEnv(
      { ANTHROPIC_BASE_URL: undefined },
      () => buildDoctorReport(),
    )
    expect(text).toContain('firstPartyUrl   yes')
    expect(text).toMatch(/routeMode\s+first-party SDK stream/)
    expect(text).toContain('compat id       anthropicFirstParty')
  })

  test('routeMode reports third-party raw stream for MiniMax (.minimax.io)', async () => {
    // 修复前的 doctor 看到 https://api.minimax.io/anthropic 会把
    // compat id 显示成 litellm；修复后应显示 minimax。
    const text = await withEnv(
      { ANTHROPIC_BASE_URL: 'https://api.minimax.io/anthropic' },
      () => buildDoctorReport(),
    )
    expect(text).toContain('firstPartyUrl   no')
    expect(text).toContain('compat id       minimax')
    // 不应该再泄漏成 litellm。
    expect(text).not.toContain('compat id       litellm')
    expect(text).toMatch(/routeMode\s+third-party raw stream/)
  })

  test('routeMode reports first-party SDK stream for api.anthropic.com', async () => {
    const text = await withEnv(
      { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' },
      () => buildDoctorReport(),
    )
    expect(text).toContain('firstPartyUrl   yes')
    expect(text).toContain('compat id       anthropicFirstParty')
    expect(text).toMatch(/routeMode\s+first-party SDK stream/)
  })

  test('routeMode reports third-party raw stream for OpenRouter', async () => {
    const text = await withEnv(
      { ANTHROPIC_BASE_URL: 'https://openrouter.ai/api/v1' },
      () => buildDoctorReport(),
    )
    expect(text).toContain('firstPartyUrl   no')
    expect(text).toContain('compat id       openrouter')
    expect(text).toMatch(/routeMode\s+third-party raw stream/)
  })

  test('localhost:4000 shows the LiteLLM port hint', async () => {
    const text = await withEnv(
      { ANTHROPIC_BASE_URL: 'http://localhost:4000' },
      () => buildDoctorReport(),
    )
    expect(text).toContain('compat id       localhostProxy')
    expect(text).toMatch(/port hint\s+.*LiteLLM/i)
  })

  test('localhost:11434 shows the Ollama port hint', async () => {
    const text = await withEnv(
      { ANTHROPIC_BASE_URL: 'http://localhost:11434' },
      () => buildDoctorReport(),
    )
    expect(text).toContain('compat id       localhostProxy')
    expect(text).toMatch(/port hint\s+.*Ollama/i)
  })
})