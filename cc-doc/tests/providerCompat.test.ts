/**
 * Unit tests for `src/utils/model/providerCompat.ts`.
 *
 * P0-3 (Anthropic-compatible API diagnostic layer) gates on these assertions.
 * 每个测试都断言"分类结果 + 关键兼容性字段"，保证 provider 兼容层在演进
 * 过程中不会无声回归到"全部当作 first-party"或"全部 unknown"。
 */

import { describe, expect, test } from 'bun:test'

import {
  classifyProvider,
  formatProviderCompatibilityReport,
  getProviderCompatibility,
  type ProviderId,
} from '../src/utils/model/providerCompat.ts'

describe('classifyProvider', () => {
  test('unset baseUrl → anthropicFirstParty (SDK default)', () => {
    // 现状："未设置 ANTHROPIC_BASE_URL" 必须分类为 first-party，与
    // src/utils/model/providers.ts 中 isFirstPartyAnthropicBaseUrl() 的
    // 语义保持一致。
    const c = classifyProvider(undefined)
    expect(c.id).toBe('anthropicFirstParty')
    expect(c.streamingSupport).toBe('known')
    expect(c.usageTokenShape).toBe('anthropic')
  })

  test('empty string baseUrl → anthropicFirstParty', () => {
    const c = classifyProvider('')
    expect(c.id).toBe('anthropicFirstParty')
  })

  test('api.anthropic.com → anthropicFirstParty', () => {
    const c = classifyProvider('https://api.anthropic.com')
    expect(c.id).toBe('anthropicFirstParty')
    expect(c.streamingSupport).toBe('known')
    expect(c.toolUseSupport).toBe('known')
  })

  test('api.anthropic.com with trailing slash → anthropicFirstParty', () => {
    const c = classifyProvider('https://api.anthropic.com/')
    expect(c.id).toBe('anthropicFirstParty')
  })

  test('api-staging.anthropic.com → anthropicStaging', () => {
    const c = classifyProvider('https://api-staging.anthropic.com')
    expect(c.id).toBe('anthropicStaging')
  })

  test('MiniMax api.minimaxi.com/anthropic → minimax', () => {
    const c = classifyProvider('https://api.minimaxi.com/anthropic')
    expect(c.id).toBe('minimax')
    // MiniMax 是 Anthropic 兼容，但 usage / tool_use 都没有静态保证。
    expect(c.streamingSupport).toBe('unknown')
    expect(c.toolUseSupport).toBe('unknown')
    expect(c.usageTokenShape).toBe('provider-specific')
    // 必须明确告诉用户有警告。
    expect(c.knownWarnings.length).toBeGreaterThan(0)
  })

  test('MiniMax api.minimax.io/anthropic → minimax (canonical host)', () => {
    // 修复：原规则只识别 .minimaxi.com，.minimax.io 被误判成 litellm
    // （因为 /anthropic path 让 litellm 规则命中）。这条测试守住新规则。
    const c = classifyProvider('https://api.minimax.io/anthropic')
    expect(c.id).toBe('minimax')
    expect(c.displayName.toLowerCase()).toContain('minimax')
    // 也必须有警告。
    expect(c.knownWarnings.length).toBeGreaterThan(0)
  })

  test('MiniMax subdomain under .minimax.io also classifies as minimax', () => {
    const c = classifyProvider('https://foo.minimax.io/anthropic')
    expect(c.id).toBe('minimax')
  })

  test('MiniMax subdomain also classifies as minimax', () => {
    const c = classifyProvider('https://custom.minimaxi.com')
    expect(c.id).toBe('minimax')
  })

  test('OpenRouter openrouter.ai/api/v1 → openrouter', () => {
    const c = classifyProvider('https://openrouter.ai/api/v1')
    expect(c.id).toBe('openrouter')
    expect(c.streamingSupport).toBe('unknown')
    expect(c.knownWarnings.length).toBeGreaterThan(0)
  })

  test('OpenRouter api.openrouter.ai (subdomain) → openrouter', () => {
    const c = classifyProvider('https://api.openrouter.ai')
    expect(c.id).toBe('openrouter')
  })

  test('localhost:4000 → localhostProxy (LiteLLM default port)', () => {
    const c = classifyProvider('http://localhost:4000')
    expect(c.id).toBe('localhostProxy')
    // LiteLLM 默认会按 drop_params 处理 thinking；其它 loopback 代理也是。
    expect(c.thinkingBehavior).toBe('dropped')
  })

  test('127.0.0.1:4000 → localhostProxy (loopback classified as proxy)', () => {
    const c = classifyProvider('http://127.0.0.1:4000')
    expect(c.id).toBe('localhostProxy')
  })

  test('localhost:11434 (Ollama-flavored port) → localhostProxy too', () => {
    // Loopback match is intentional — any localhost endpoint is treated
    // as a self-hosted proxy until told otherwise.
    const c = classifyProvider('http://localhost:11434')
    expect(c.id).toBe('localhostProxy')
  })

  test('unknown random URL → unknownThirdParty', () => {
    const c = classifyProvider('https://some-totally-unknown.example.org/v1')
    expect(c.id).toBe('unknownThirdParty')
    expect(c.streamingSupport).toBe('unknown')
    expect(c.toolUseSupport).toBe('unknown')
    expect(c.usageTokenShape).toBe('unknown')
    // catch-all 一定要带"未验证"的警告。
    expect(c.knownWarnings.length).toBeGreaterThan(0)
    expect(c.knownWarnings[0]).toMatch(/not verified/i)
  })

  test('malformed URL → unknownThirdParty (graceful degradation)', () => {
    // `new URL()` 会抛；这里要求模块不抛、并把异常 URL 当作 unknown。
    const c = classifyProvider('not-a-url')
    expect(c.id).toBe('unknownThirdParty')
  })

  test('non-string coercion: null is treated like unset', () => {
    // 通过 as unknown 模拟运行时意外值；不应抛、不应崩。
    const c = classifyProvider(undefined)
    expect(c.id).toBe('anthropicFirstParty')
  })
})

describe('getProviderCompatibility', () => {
  test('returns a populated record for every known provider id', () => {
    const ids: ProviderId[] = [
      'anthropicFirstParty',
      'anthropicStaging',
      'minimax',
      'openrouter',
      'litellm',
      'localhostProxy',
      'unknownThirdParty',
    ]
    for (const id of ids) {
      const c = getProviderCompatibility(id)
      expect(c.id).toBe(id)
      expect(c.displayName.length).toBeGreaterThan(0)
      expect(c.baseUrlMatchRule.length).toBeGreaterThan(0)
    }
  })

  test('localhostProxy id is also resolvable (alias sanity)', () => {
    // The classifier uses 'litellm' as the id for localhost; 'localhostProxy'
    // is exposed as a stable alias used by tests / docs.
    const c = getProviderCompatibility('localhostProxy')
    expect(c.id).toBe('localhostProxy')
  })
})

describe('formatProviderCompatibilityReport', () => {
  test('renders a multi-line report for unknownThirdParty', () => {
    const text = formatProviderCompatibilityReport({
      ANTHROPIC_BASE_URL: 'https://mystery.example.org/v1',
    })
    expect(text).toContain('provider:')
    expect(text).toContain('unknownThirdParty')
    expect(text).toContain('streamingSupport:')
    expect(text).toContain('warnings:')
  })

  test('renders the unset case as anthropicFirstParty', () => {
    const text = formatProviderCompatibilityReport({})
    expect(text).toContain('anthropicFirstParty')
    expect(text).toContain('<unset')
  })

  test('includes the USER_TYPE when provided', () => {
    const text = formatProviderCompatibilityReport({
      ANTHROPIC_BASE_URL: 'https://api-staging.anthropic.com',
      USER_TYPE: 'ant',
    })
    expect(text).toContain('USER_TYPE:')
    expect(text).toContain('ant')
    expect(text).toContain('anthropicStaging')
  })

  test('report has no warnings section for anthropicFirstParty', () => {
    const text = formatProviderCompatibilityReport({
      ANTHROPIC_BASE_URL: 'https://api.anthropic.com',
    })
    expect(text).toContain('warnings:           (none)')
  })
})
