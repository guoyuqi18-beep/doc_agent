/**
 * Unit tests for `src/utils/model/providerUsage.ts`.
 *
 * P2-3 (provider usage normalization) gates on these assertions. Each test
 * 覆盖一个真实的 wire-shape 场景；任何"猜 0"或"throw on unknown"的回归都
 * 应该被这些 case 抓住。
 */

import { describe, expect, test } from 'bun:test'

import {
  detectUsageShape,
  formatUsageNormalizationWarning,
  normalizeProviderUsage,
  type NormalizedUsage,
  UsageWarningTag,
} from '../src/utils/model/providerUsage.ts'

describe('detectUsageShape', () => {
  test('top-level anthropic fields', () => {
    expect(
      detectUsageShape({
        input_tokens: 100,
        output_tokens: 50,
      }),
    ).toBe('anthropic')
  })

  test('top-level openai fields', () => {
    expect(
      detectUsageShape({
        prompt_tokens: 100,
        completion_tokens: 50,
      }),
    ).toBe('openai')
  })

  test('nested anthropic fields under .usage', () => {
    expect(
      detectUsageShape({
        usage: { input_tokens: 100, output_tokens: 50 },
      }),
    ).toBe('anthropic')
  })

  test('nested openai fields under .usage', () => {
    expect(
      detectUsageShape({
        usage: { prompt_tokens: 100, completion_tokens: 50 },
      }),
    ).toBe('openai')
  })

  test('empty object → unknown', () => {
    expect(detectUsageShape({})).toBe('unknown')
  })

  test('null/undefined → unknown', () => {
    expect(detectUsageShape(null)).toBe('unknown')
    expect(detectUsageShape(undefined)).toBe('unknown')
  })

  test('string / number → unknown', () => {
    expect(detectUsageShape('lol')).toBe('unknown')
    expect(detectUsageShape(42)).toBe('unknown')
  })

  test('prefers anthropic when both shapes co-exist', () => {
    // Some proxies paste both shapes; the downstream Statsig event expects
    // Anthropic semantics, so Anthropic wins detection.
    expect(
      detectUsageShape({
        input_tokens: 100,
        prompt_tokens: 100,
      }),
    ).toBe('anthropic')
  })
})

describe('normalizeProviderUsage — Anthropic shape', () => {
  test('preserves all four token fields and marks normalized=true', () => {
    const raw = {
      input_tokens: 100,
      output_tokens: 50,
      cache_creation_input_tokens: 10,
      cache_read_input_tokens: 20,
    }
    const r = normalizeProviderUsage(raw, 'anthropicFirstParty')
    expect(r.sourceShape).toBe('anthropic')
    expect(r.normalized).toBe(true)
    expect(r.input_tokens).toBe(100)
    expect(r.output_tokens).toBe(50)
    expect(r.cache_creation_input_tokens).toBe(10)
    expect(r.cache_read_input_tokens).toBe(20)
    expect(r.warnings).toEqual([])
  })

  test('keeps raw reference for diagnostics', () => {
    const raw = { input_tokens: 1, output_tokens: 2 }
    const r = normalizeProviderUsage(raw, 'anthropicFirstParty')
    expect(r.raw).toBe(raw)
  })

  test('missing field is NOT coerced to 0', () => {
    const r = normalizeProviderUsage(
      { input_tokens: 100 },
      'anthropicFirstParty',
    )
    expect(r.sourceShape).toBe('anthropic')
    expect(r.input_tokens).toBe(100)
    expect(r.output_tokens).toBeUndefined()
    // normalized 仍是 true (至少有一个 token)。
    expect(r.normalized).toBe(true)
    // 没有 false-positive warning：anthropic shape 内部缺字段不视为错误。
    expect(r.warnings).toEqual([])
  })
})

describe('normalizeProviderUsage — OpenAI shape', () => {
  test('top-level prompt/completion → mapped to input/output', () => {
    const r = normalizeProviderUsage(
      {
        prompt_tokens: 100,
        completion_tokens: 50,
        total_tokens: 150,
      },
      'openrouter',
    )
    expect(r.sourceShape).toBe('openai')
    expect(r.normalized).toBe(true)
    expect(r.input_tokens).toBe(100)
    expect(r.output_tokens).toBe(50)
    // OpenAI 没有 cache_* fields — 这条 warning 必须出现。
    expect(r.warnings).toContain('openai_usage_shape_no_cache_fields')
  })

  test('nested openai under .usage also maps', () => {
    const r = normalizeProviderUsage(
      {
        usage: { prompt_tokens: 100, completion_tokens: 50 },
      },
      'litellm',
    )
    expect(r.sourceShape).toBe('openai')
    expect(r.normalized).toBe(true)
    expect(r.input_tokens).toBe(100)
    expect(r.output_tokens).toBe(50)
  })

  test('OpenAI shape missing one field → normalized=false, no guessing', () => {
    const r = normalizeProviderUsage(
      { prompt_tokens: 100 } as Record<string, number>,
      'openrouter',
    )
    expect(r.sourceShape).toBe('openai')
    expect(r.normalized).toBe(false)
    expect(r.input_tokens).toBeUndefined()
    expect(r.output_tokens).toBeUndefined()
    expect(r.warnings).toContain(UsageWarningTag.OpenAIMissingFields)
  })

  test('OpenAI shape on first-party → flagged as suspicious', () => {
    // First-party returning OpenAI-shape is almost certainly upstream
    // tampering or an SDK mock — must surface a warning.
    const r = normalizeProviderUsage(
      { prompt_tokens: 100, completion_tokens: 50 },
      'anthropicFirstParty',
    )
    expect(r.sourceShape).toBe('openai')
    expect(r.warnings).toContain(UsageWarningTag.FirstPartyNonAnthropic)
  })
})

describe('normalizeProviderUsage — unknown shape', () => {
  test('does NOT throw and does NOT guess 0', () => {
    let caught: unknown = undefined
    let result: NormalizedUsage | undefined
    try {
      result = normalizeProviderUsage(
        { foo: 'bar', random: 42 },
        'unknownThirdParty',
      )
    } catch (e) {
      caught = e
    }
    expect(caught).toBeUndefined()
    expect(result).toBeDefined()
    expect(result!.sourceShape).toBe('unknown')
    expect(result!.normalized).toBe(false)
    expect(result!.input_tokens).toBeUndefined()
    expect(result!.output_tokens).toBeUndefined()
    expect(result!.warnings).toContain(UsageWarningTag.UnknownUsageShape)
  })

  test('null usage → warning includes missing tag', () => {
    const r = normalizeProviderUsage(null, 'anthropicFirstParty')
    expect(r.sourceShape).toBe('unknown')
    expect(r.warnings).toContain(UsageWarningTag.Missing)
    expect(r.warnings).toContain(UsageWarningTag.FirstPartyMissingShape)
  })

  test('undefined usage → warning includes missing tag', () => {
    const r = normalizeProviderUsage(undefined, 'openrouter')
    expect(r.sourceShape).toBe('unknown')
    expect(r.warnings).toContain(UsageWarningTag.Missing)
  })

  test('non-object usage string → warning includes not-an-object tag', () => {
    const r = normalizeProviderUsage('totally-bogus', 'openrouter')
    expect(r.sourceShape).toBe('unknown')
    expect(r.warnings).toContain(UsageWarningTag.NotAnObject)
  })

  test('unknownThirdParty unknown → special warning fires', () => {
    const r = normalizeProviderUsage({}, 'unknownThirdParty')
    expect(r.warnings).toContain(UsageWarningTag.UnknownThirdPartyMissingShape)
  })
})

describe('normalizeProviderUsage — provider-specific warnings', () => {
  test('anthropicFirstParty missing shape → first-party warning fires', () => {
    const r = normalizeProviderUsage({}, 'anthropicFirstParty')
    expect(
      r.warnings.includes(UsageWarningTag.FirstPartyMissingShape),
    ).toBe(true)
  })

  test('anthropicStaging missing shape → first-party warning fires', () => {
    const r = normalizeProviderUsage(null, 'anthropicStaging')
    expect(
      r.warnings.includes(UsageWarningTag.FirstPartyMissingShape),
    ).toBe(true)
  })

  test('localhostProxy unknown shape → local-proxy warning fires', () => {
    const r = normalizeProviderUsage({}, 'localhostProxy')
    expect(r.warnings).toContain(UsageWarningTag.LocalhostProxyIncompatible)
  })

  test('MiniMax unknown shape → unknown_usage_shape warning fires', () => {
    const r = normalizeProviderUsage({}, 'minimax')
    expect(r.sourceShape).toBe('unknown')
    expect(r.warnings).toContain(UsageWarningTag.UnknownUsageShape)
    // MiniMax + unknown shape 不应自动给 first-party 或 third-party tag。
    expect(r.warnings).not.toContain(UsageWarningTag.UnknownThirdPartyMissingShape)
    expect(r.warnings).not.toContain(UsageWarningTag.FirstPartyMissingShape)
  })

  test('MiniMax + OpenAI shape maps successfully', () => {
    const r = normalizeProviderUsage(
      { prompt_tokens: 100, completion_tokens: 50 },
      'minimax',
    )
    expect(r.sourceShape).toBe('openai')
    expect(r.normalized).toBe(true)
    expect(r.input_tokens).toBe(100)
    expect(r.output_tokens).toBe(50)
  })

  test('OpenRouter + OpenAI shape maps successfully', () => {
    const r = normalizeProviderUsage(
      { prompt_tokens: 200, completion_tokens: 80 },
      'openrouter',
    )
    expect(r.sourceShape).toBe('openai')
    expect(r.normalized).toBe(true)
    expect(r.input_tokens).toBe(200)
    expect(r.output_tokens).toBe(80)
  })
})

describe('formatUsageNormalizationWarning', () => {
  test('undefined when result has no warnings', () => {
    const r = normalizeProviderUsage(
      { input_tokens: 1, output_tokens: 1 },
      'anthropicFirstParty',
    )
    expect(formatUsageNormalizationWarning(r)).toBeUndefined()
  })

  test('single-line string with shape + warnings otherwise', () => {
    const r = normalizeProviderUsage({}, 'localhostProxy')
    const text = formatUsageNormalizationWarning(r)
    expect(text).toBeDefined()
    expect(text).toContain('shape=unknown')
    expect(text).toContain('localhost_proxy_does_not_prove_usage_compatibility')
  })
})
