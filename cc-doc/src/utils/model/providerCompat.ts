/**
 * Anthropic-compatible API provider compatibility diagnostics.
 *
 * 本模块只做"诊断 / 静态兼容信息"：根据 `ANTHROPIC_BASE_URL` 的值，判断它
 * 指向的 provider，并返回一组已知兼容性 hint。不修改任何真实请求/解析
 * 逻辑——所有函数都是纯函数，方便测试与复用。
 *
 * This module is *diagnostic-only*. It classifies an `ANTHROPIC_BASE_URL`
 * into a known provider bucket and returns static compatibility hints for
 * that bucket. No fetch / parse / tool logic is touched. All exports are
 * pure functions, safe to call from logs, `--doctor`, or smoke tests.
 *
 * 现状摘要 (current state, see self-optimization-plan.md §3.4 / §5):
 *  - `src/utils/model/providers.ts` 的 `isFirstPartyAnthropicBaseUrl()`
 *    只通过 host 字符串比对识别 first-party (`api.anthropic.com` /
 *    `api-staging.anthropic.com`)，其它 URL 一律走 non-firstParty raw
 *    stream 分支，**不对 streaming / usage / tool_use 做协议验证**。
 *  - 因此我们引入一个独立的静态分类器，用于在不修改请求路径的前提下给出
 *    "已知的风险" 提示；不参与 streaming 决策。
 */

/**
 * Identifier of a classified provider.
 * 用于在日志 / 报告 / 测试中稳定引用某一类 provider。
 */
export type ProviderId =
  | 'anthropicFirstParty'
  | 'anthropicStaging'
  | 'minimax'
  | 'openrouter'
  | 'litellm'
  | 'localhostProxy'
  | 'unknownThirdParty'

/**
 * Capability signals for a classified provider.
 * All three may be `'known'` when the codebase has clear evidence the
 * upstream wire shape matches Anthropic, or `'unknown'` when evidence
 * is incomplete (which is the common case for non-first-party hosts).
 */
export type CapabilitySupport = 'known' | 'unknown'

/**
 * Shape of the `usage` block in the response. Anthropic uses
 * `input_tokens` / `output_tokens` / `cache_*_input_tokens`. Some proxies
 * remap these from OpenAI-style `prompt_tokens` / `completion_tokens`
 * (LiteLLM does this by default) or use a provider-specific shape.
 *
 * `'anthropic'`            — same field names as `services/api/emptyUsage.ts`
 * `'provider-specific'`    — caller must normalize before logging
 * `'unknown'`              — no static guarantee; trust at your own risk
 */
export type UsageTokenShape = 'anthropic' | 'provider-specific' | 'unknown'

/**
 * Optional behavior hint for `cache_control` blocks.
 * `'ignored'`    — vendor drops Anthropic-only fields silently
 * `'honored'`   — server actually applies cache breakpoints
 * `'unknown'`   — vendor behavior depends on underlying model
 */
export type CacheControlBehavior = 'ignored' | 'honored' | 'unknown'

/**
 * Optional behavior hint for `thinking` blocks.
 * Anthropic's extended thinking is a proprietary signature; most
 * non-Anthropic vendors ignore it. Some proxies (LiteLLM with
 * `drop_params: true`) drop it client-side.
 */
export type ThinkingBehavior = 'supported' | 'dropped' | 'unknown'

/**
 * Static compatibility record for one provider bucket.
 *
 * Every field is intentionally declarative: a maintainer can read this
 * object and decide whether the current code path is appropriate.
 */
export interface ProviderCompatibility {
  /** Stable identifier (used by logs / tests). */
  readonly id: ProviderId
  /** Human-readable name shown in `--doctor` / reports. */
  readonly displayName: string
  /** Pattern used to match this provider's base URL (string form, for docs). */
  readonly baseUrlMatchRule: string
  /** Whether the SSE / raw stream shape is known to be Anthropic-compatible. */
  readonly streamingSupport: CapabilitySupport
  /** Whether `tool_use` round-trips correctly through this provider. */
  readonly toolUseSupport: CapabilitySupport
  /** Shape the provider returns for `usage` blocks. */
  readonly usageTokenShape: UsageTokenShape
  /** Behavior for `cache_control` breakpoints. */
  readonly cacheControlBehavior: CacheControlBehavior
  /** Behavior for `thinking` (extended thinking) blocks. */
  readonly thinkingBehavior: ThinkingBehavior
  /** Known user-visible warnings, one short line each. */
  readonly knownWarnings: readonly string[]
}

/**
 * Internal discriminated union returned by `parseBaseUrl()`.
 *  - `'missing'`:   empty/undefined input → treat as default API.
 *  - `'malformed'`: non-empty input that `new URL` rejected.
 *  - `'parsed'`:    successfully parsed URL with `host` and `pathname`.
 */
type ParsedBaseUrl =
  | { kind: 'missing' }
  | { kind: 'malformed'; raw: string }
  | { kind: 'parsed'; host: string; pathname: string }

/**
 * Match rule description used to build `ProviderCompatibility` records.
 * 匹配规则描述：用于构造 ProviderCompatibility 的内部数据结构。
 */
interface ProviderRule {
  readonly id: ProviderId
  readonly displayName: string
  /** Test a ParsedBaseUrl; return true if this rule matches. */
  readonly match: (parsed: ParsedBaseUrl) => boolean
  /** Human-readable rule text for the `baseUrlMatchRule` field. */
  readonly matchRule: string
  readonly streamingSupport: CapabilitySupport
  readonly toolUseSupport: CapabilitySupport
  readonly usageTokenShape: UsageTokenShape
  readonly cacheControlBehavior: CacheControlBehavior
  readonly thinkingBehavior: ThinkingBehavior
  readonly knownWarnings: readonly string[]
}

/**
 * Parse a raw base URL string into a discriminated `ParsedBaseUrl`.
 *
 * Returns:
 *   - `{ kind: 'missing' }`   for empty / undefined input (mirrors
 *     `isFirstPartyAnthropicBaseUrl()` semantics, which treats unset as
 *     first-party).
 *   - `{ kind: 'malformed' }` for non-empty strings `new URL()` cannot
 *     parse; we classify these as `unknownThirdParty` rather than
 *     silently falling through to first-party.
 *   - `{ kind: 'parsed' }`    with lower-cased `host` / `pathname`.
 *
 * 解析 base URL；区分"未设置"和"设置了但非法 URL"。
 */
function parseBaseUrl(baseUrl: string | undefined): ParsedBaseUrl {
  if (!baseUrl) return { kind: 'missing' }
  try {
    const u = new URL(baseUrl)
    return {
      kind: 'parsed',
      host: u.hostname.toLowerCase(),
      pathname: u.pathname.toLowerCase(),
    }
  } catch {
    return { kind: 'malformed', raw: baseUrl }
  }
}

/**
 * Match a hostname against a list of suffixes (e.g. `.openrouter.ai`).
 * Returns true only for "true subdomain" matches — a suffix of `ai` would
 * not match `api.openrouter.ai` because we require a leading dot boundary.
 */
function hostEndsWith(host: string, suffix: string): boolean {
  if (!suffix.startsWith('.')) return host === suffix
  return host === suffix.slice(1) || host.endsWith(suffix)
}

/**
 * Provider classification rules, in priority order. The first rule whose
 * `match()` returns true wins.
 *
 * 注意匹配顺序：`localhostProxy` 必须在 `litellm` 之前（loopback host
 * 比 path-based hint 更具体），两者都必须在 `unknownThirdParty` 之前。
 */
const RULES: readonly ProviderRule[] = [
  {
    id: 'anthropicFirstParty',
    displayName: 'Anthropic First-Party API',
    // api.anthropic.com — what the SDK ships against by default.
    match: p => p.kind === 'parsed' && p.host === 'api.anthropic.com',
    matchRule: 'host === "api.anthropic.com" (or env unset)',
    streamingSupport: 'known',
    toolUseSupport: 'known',
    usageTokenShape: 'anthropic',
    cacheControlBehavior: 'honored',
    thinkingBehavior: 'supported',
    knownWarnings: [],
  },
  {
    id: 'anthropicStaging',
    displayName: 'Anthropic Staging (Ant users only)',
    // Only "ant" builds can talk to staging; the runtime still treats it
    // as first-party but with separate telemetry/credentials.
    match: p => p.kind === 'parsed' && p.host === 'api-staging.anthropic.com',
    matchRule: 'host === "api-staging.anthropic.com" (USER_TYPE=ant)',
    streamingSupport: 'known',
    toolUseSupport: 'known',
    usageTokenShape: 'anthropic',
    cacheControlBehavior: 'honored',
    thinkingBehavior: 'supported',
    knownWarnings: [
      'Staging environment may emit unstable schemas; do not rely on rate limits.',
    ],
  },
  {
    id: 'minimax',
    displayName: 'MiniMax (Anthropic-compatible)',
    // Pre-configured example in `.env.example` / `docs/third-party-models.md`.
    // The vendor exposes two public hosts: the legacy `.minimaxi.com` and
    // the newer `.minimax.io` (the canonical name). We match both so a
    // user landing on either one gets an honest "MiniMax" classification
    // rather than the catch-all `litellm` rule (which would match on the
    // `/anthropic` path prefix and silently mislabel the host).
    // 覆盖 `.minimax.io` 与 `.minimaxi.com` 两个 host 后缀，避免
    // `api.minimax.io/anthropic` 被误判为 litellm。
    match: p =>
      p.kind === 'parsed' &&
      (hostEndsWith(p.host, '.minimax.io') ||
        hostEndsWith(p.host, '.minimaxi.com')),
    matchRule:
      'host ends with ".minimax.io" or ".minimaxi.com" (e.g. api.minimax.io/anthropic, api.minimaxi.com/anthropic)',
    streamingSupport: 'unknown',
    toolUseSupport: 'unknown',
    usageTokenShape: 'provider-specific',
    cacheControlBehavior: 'unknown',
    thinkingBehavior: 'unknown',
    knownWarnings: [
      'usage token shape is provider-specific — cost histogram may be wrong.',
      'tool_use blocks may not round-trip; expect intermittent tool failures.',
    ],
  },
  {
    id: 'openrouter',
    displayName: 'OpenRouter',
    // openrouter.ai/api/v1 — the documented Anthropic-style endpoint.
    match: p =>
      p.kind === 'parsed' &&
      (hostEndsWith(p.host, '.openrouter.ai') ||
        hostEndsWith(p.host, 'openrouter.ai')),
    matchRule: 'host ends with "openrouter.ai"',
    streamingSupport: 'unknown',
    toolUseSupport: 'unknown',
    usageTokenShape: 'provider-specific',
    cacheControlBehavior: 'unknown',
    thinkingBehavior: 'unknown',
    knownWarnings: [
      'Some OpenRouter models ignore `cache_control`; cache reads may always be 0.',
      'Tool calling routed through OpenAI function-calling under the hood.',
    ],
  },
  {
    id: 'localhostProxy',
    displayName: 'Localhost Proxy (loopback host)',
    // Loopback hosts (localhost, 127.0.0.1, ::1, 0.0.0.0) — usually a
    // self-hosted LiteLLM / Ollama / a2o / etc. on the developer machine.
    // Distinguished from `litellm` so the report can flag "this is on your
    // machine" specifically.
    match: p =>
      p.kind === 'parsed' &&
      (p.host === 'localhost' ||
        p.host === '127.0.0.1' ||
        p.host === '0.0.0.0' ||
        p.host === '::1'),
    matchRule: 'host is loopback (localhost / 127.0.0.1 / 0.0.0.0 / ::1)',
    streamingSupport: 'unknown',
    toolUseSupport: 'unknown',
    usageTokenShape: 'provider-specific',
    cacheControlBehavior: 'unknown',
    thinkingBehavior: 'dropped',
    knownWarnings: [
      'Loopback endpoint — verify which proxy (LiteLLM / Ollama / a2o / custom) is listening.',
      'tool_use shape depends on the upstream model plugin — verify per model.',
    ],
  },
  {
    id: 'litellm',
    displayName: 'LiteLLM Proxy (remote / private host)',
    // Remote LiteLLM deploys (private hostnames) — match the well-known
    // `/litellm` and `/anthropic` path prefixes as a *hint*, not a
    // guarantee. Loopback hosts already classified as `localhostProxy`.
    match: p =>
      p.kind === 'parsed' &&
      !(
        p.host === 'localhost' ||
        p.host === '127.0.0.1' ||
        p.host === '0.0.0.0' ||
        p.host === '::1'
      ) &&
      (p.pathname.includes('/litellm') ||
        p.pathname.includes('/anthropic')),
    matchRule:
      'non-loopback host AND pathname contains "/litellm" or "/anthropic"',
    streamingSupport: 'unknown',
    toolUseSupport: 'unknown',
    usageTokenShape: 'provider-specific',
    cacheControlBehavior: 'unknown',
    thinkingBehavior: 'dropped',
    knownWarnings: [
      'Requires `litellm_settings.drop_params: true` to ignore thinking/cache_control.',
      'tool_use shape depends on the upstream model plugin — verify per model.',
    ],
  },
  {
    id: 'unknownThirdParty',
    displayName: 'Unknown Third-Party Endpoint',
    // Catch-all for any URL we do not recognize, including malformed
    // strings. Order is important: this must be the last rule in `RULES`.
    match: () => true,
    matchRule: 'falls through all known rules',
    streamingSupport: 'unknown',
    toolUseSupport: 'unknown',
    usageTokenShape: 'unknown',
    cacheControlBehavior: 'unknown',
    thinkingBehavior: 'unknown',
    knownWarnings: [
      'Compatibility is not verified for this host. Streaming / usage / tool_use must be smoke-tested end-to-end.',
    ],
  },
]

/**
 * Classify a base URL into a provider compatibility record.
 *
 * - `undefined` / `''` → returns the `anthropicFirstParty` record (env
 *   unset means SDK default, which points to api.anthropic.com). Matches
 *   existing `isFirstPartyAnthropicBaseUrl()` semantics in
 *   `src/utils/model/providers.ts`.
 * - Non-empty malformed URL → falls through to `unknownThirdParty` so we
 *   never silently treat a typo as first-party.
 * - Otherwise → the first rule in `RULES` whose `match()` returns true.
 *
 * Pure function — safe to call from log paths and tests.
 *
 * 纯函数：传入 baseUrl，返回 `ProviderCompatibility` 记录。
 */
export function classifyProvider(
  baseUrl: string | undefined,
): ProviderCompatibility {
  const parsed = parseBaseUrl(baseUrl)
  // Short-circuit: an unset / empty URL maps to the first-party record,
  // mirroring `isFirstPartyAnthropicBaseUrl()` in `providers.ts`.
  if (parsed.kind === 'missing') {
    return buildCompat(RULES[0]!, baseUrl)
  }
  for (const rule of RULES) {
    if (rule.match(parsed)) {
      return buildCompat(rule, baseUrl)
    }
  }
  // Unreachable: `unknownThirdParty.match` always returns true.
  /* istanbul ignore next */
  return buildCompat(RULES[RULES.length - 1]!, baseUrl)
}

/**
 * Convert a `ProviderRule` (internal) into a `ProviderCompatibility`
 * (exported). Kept separate so the rule definition does not need to
 * repeat `readonly` keywords.
 */
function buildCompat(
  rule: ProviderRule,
  _baseUrl: string | undefined,
): ProviderCompatibility {
  return {
    id: rule.id,
    displayName: rule.displayName,
    baseUrlMatchRule: rule.matchRule,
    streamingSupport: rule.streamingSupport,
    toolUseSupport: rule.toolUseSupport,
    usageTokenShape: rule.usageTokenShape,
    cacheControlBehavior: rule.cacheControlBehavior,
    thinkingBehavior: rule.thinkingBehavior,
    knownWarnings: rule.knownWarnings,
  }
}

/**
 * Look up the compatibility record for a known provider id.
 * Useful when callers already classified and want the rendered text.
 *
 * 如果传入未知 id，会安全降级到 `unknownThirdParty`，保证返回值合法。
 */
export function getProviderCompatibility(
  provider: ProviderId,
): ProviderCompatibility {
  const rule = RULES.find(r => r.id === provider)
  if (!rule) {
    // Defensive: an unknown id should fall through to the catch-all so
    // callers always get a populated record.
    return buildCompat(RULES[RULES.length - 1]!, undefined)
  }
  return buildCompat(rule, undefined)
}

/**
 * Render a multi-line human-readable compatibility report for an env-like
 * object. The argument shape is intentionally narrow:
 *   `{ ANTHROPIC_BASE_URL?: string, USER_TYPE?: string }`
 * so this module stays decoupled from the real env loader.
 *
 * Format is plain text with a leading header, suitable for `--doctor`
 * output, log dumps, or test golden files.
 *
 * 渲染人类可读的兼容性报告，不依赖真实 env loader。
 */
export function formatProviderCompatibilityReport(envLike: {
  ANTHROPIC_BASE_URL?: string
  USER_TYPE?: string
}): string {
  const compat = classifyProvider(envLike.ANTHROPIC_BASE_URL)
  const lines: string[] = []
  lines.push('Anthropic-compatible API compatibility report')
  lines.push('============================================')
  lines.push(`provider:           ${compat.id}`)
  lines.push(`displayName:        ${compat.displayName}`)
  lines.push(
    `baseUrl:            ${envLike.ANTHROPIC_BASE_URL ?? '<unset (default api.anthropic.com)>'}`,
  )
  lines.push(`USER_TYPE:          ${envLike.USER_TYPE ?? '<unset>'}`)
  lines.push(`baseUrlMatchRule:   ${compat.baseUrlMatchRule}`)
  lines.push(`streamingSupport:   ${compat.streamingSupport}`)
  lines.push(`toolUseSupport:     ${compat.toolUseSupport}`)
  lines.push(`usageTokenShape:    ${compat.usageTokenShape}`)
  lines.push(`cacheControl:       ${compat.cacheControlBehavior}`)
  lines.push(`thinking:           ${compat.thinkingBehavior}`)
  if (compat.knownWarnings.length === 0) {
    lines.push('warnings:           (none)')
  } else {
    lines.push('warnings:')
    for (const w of compat.knownWarnings) {
      lines.push(`  - ${w}`)
    }
  }
  return lines.join('\n')
}
