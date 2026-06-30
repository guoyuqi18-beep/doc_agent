/**
 * Provider usage normalization.
 *
 * 本模块（来自 `self-optimization-plan.md` P2-3 的最小版本）只解决
 * "不同 provider 返回的 `usage` 字段形状不一致" 的问题，**不重写 stream
 * parser，不改变真实请求**。
 *
 * 第三方 provider（LiteLLM / MiniMax / OpenRouter / 各类 local proxy）
 * 经常把 Anthropic 的 `input_tokens` / `output_tokens` /
 * `cache_*_input_tokens` 改成 OpenAI 风格的 `prompt_tokens` /
 * `completion_tokens`，甚至完全送回一个 unknown shape。本模块把这些
 * 输入统一映射成一个安全的 `NormalizedUsage`，**不会**把 missing
 * 字段猜成 0 —— 缺失就标 `unknown_usage_shape`，把原始对象保留在
 * `raw` 里供后续诊断。
 *
 * 纯函数：所有导出都没有副作用，方便测试与复用。调用方
 * （`services/api/logging.ts` / `bun run doctor`）按需接入。
 */

import type { ProviderId } from './providerCompat.js'

/**
 * Recognized usage token shapes.
 * `'anthropic'` — 字段名直接对齐 Anthropic SDK；logEvent 不需要再翻译。
 * `'openai'`    — 来自 LiteLLM / 部分 MiniMax / OpenRouter / 一些
 *                 local proxy 的 OpenAI 风格。
 * `'unknown'`   — 既不是 Anthropic 也不是已知 OpenAI 形状；不猜 0。
 */
export type UsageShape = 'anthropic' | 'openai' | 'unknown'

/**
 * Safe, minimal token view returned by `normalizeProviderUsage`.
 *
 * - 每个 token 字段是 *optional* 的：当上游缺失时**不会**被猜成 0。
 * - `sourceShape` 记录检测到的形状，便于日志 / doctor 报告使用。
 * - `normalized === true` 表示至少一个 token 字段有有效数字，
 *   `false` 表示只是 raw 透传（多用于 unknown shape 诊断）。
 * - `warnings` 是人类可读的字符串列表，可直接拼接到日志或 `--doctor`
 *   输出中（见 `formatUsageNormalizationWarning`）。
 * - `raw` 保留原始对象引用，便于后续做更深的诊断（只读，不修改）。
 */
export interface NormalizedUsage {
  readonly input_tokens?: number
  readonly output_tokens?: number
  readonly cache_creation_input_tokens?: number
  readonly cache_read_input_tokens?: number
  readonly sourceShape: UsageShape
  readonly normalized: boolean
  readonly warnings: readonly string[]
  readonly raw?: unknown
}

/** Known stable warning tags used in `NormalizedUsage.warnings`. */
export const UsageWarningTag = {
  /** Usage 字段既不是 Anthropic 也不是已知 OpenAI 形状。 */
  UnknownUsageShape: 'unknown_usage_shape',
  /** OpenAI 形状但 `prompt_tokens` / `completion_tokens` 缺失。 */
  OpenAIMissingFields: 'openai_usage_missing_fields',
  /** OpenAI 形状本身就不暴露 cache_* fields —— 仅作提示,不视为错误。 */
  OpenAINoCacheFields: 'openai_usage_shape_no_cache_fields',
  /** First-Party provider 返回的不是 Anthropic 形状 —— 上游异常。 */
  FirstPartyNonAnthropic: 'first_party_returned_non_anthropic_shape',
  /** First-Party provider 应当返回 Anthropic 形状但完全缺失。 */
  FirstPartyMissingShape: 'first_party_missing_usage_shape',
  /** `unknownThirdParty` 时同时缺失形状 —— 必然需要人工介入。 */
  UnknownThirdPartyMissingShape: 'unknown_third_party_missing_usage_shape',
  /** Localhost proxy 的 usage 不保证可用 —— 用 loopback 不能等同于
   *  Anthropic 兼容。 */
  LocalhostProxyIncompatible: 'localhost_proxy_does_not_prove_usage_compatibility',
  /** 给了一个完全 non-object 的 usage（例如 string / number）。 */
  NotAnObject: 'usage_payload_not_an_object',
  /** Usage 字段是 `null` 或 `undefined`。 */
  Missing: 'usage_payload_missing',
} as const

export type UsageWarningTag =
  (typeof UsageWarningTag)[keyof typeof UsageWarningTag]

/**
 * Read a finite number from `unknown`. Returns `undefined` for non-finite
 * values (NaN / Infinity) and non-number values. We deliberately do NOT
 * coerce `null` / `undefined` strings into 0; we want unknown-shape
 * detection to be reliable.
 */
function readNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined
}

/**
 * Detect the wire shape of a `usage`-like object. Used by
 * `normalizeProviderUsage` and exposed for tests + debugging.
 *
 * Detection rules (first match wins):
 *   1. Top-level `input_tokens` or `output_tokens`         → `anthropic`
 *   2. Top-level `prompt_tokens` or `completion_tokens`    → `openai`
 *   3. Nested `usage` containing any of the above          → same rule recursively
 *   4. Otherwise                                            → `unknown`
 *
 * Note: when both Anthropic and OpenAI fields are present (e.g., a proxy
 * that pastes both), we prefer Anthropic — that matches what the
 * downstream Statsig log payload expects.
 */
export function detectUsageShape(raw: unknown): UsageShape {
  if (raw === undefined || raw === null) return 'unknown'
  if (typeof raw !== 'object') return 'unknown'
  const obj = raw as Record<string, unknown>
  // 1. Anthropic at top-level.
  if (hasAnthropicTokens(obj)) return 'anthropic'
  // 2. OpenAI at top-level.
  if (hasOpenAITokens(obj)) return 'openai'
  // 3. Nested under `.usage`.
  const inner = obj.usage
  if (inner && typeof inner === 'object') {
    const innerObj = inner as Record<string, unknown>
    if (hasAnthropicTokens(innerObj)) return 'anthropic'
    if (hasOpenAITokens(innerObj)) return 'openai'
  }
  // 4. Anything else — empty object, garbage shape, etc.
  return 'unknown'
}

function hasAnthropicTokens(obj: Record<string, unknown>): boolean {
  return (
    'input_tokens' in obj ||
    'output_tokens' in obj ||
    'cache_creation_input_tokens' in obj ||
    'cache_read_input_tokens' in obj
  )
}

function hasOpenAITokens(obj: Record<string, unknown>): boolean {
  return 'prompt_tokens' in obj || 'completion_tokens' in obj
}

/**
 * Extract the inner Anthropic-shaped token block from either top-level
 * or `usage`-nested. Returns `undefined` if neither side has it.
 */
function pickAnthropicBlock(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  if (hasAnthropicTokens(obj)) return obj
  const inner = obj.usage
  if (inner && typeof inner === 'object' && hasAnthropicTokens(inner as Record<string, unknown>)) {
    return inner as Record<string, unknown>
  }
  return undefined
}

/**
 * Extract the inner OpenAI-shaped token block (top-level or `usage`-nested).
 */
function pickOpenAIBlock(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  if (hasOpenAITokens(obj)) return obj
  const inner = obj.usage
  if (inner && typeof inner === 'object' && hasOpenAITokens(inner as Record<string, unknown>)) {
    return inner as Record<string, unknown>
  }
  return undefined
}

/**
 * Build an `unknown`-shape `NormalizedUsage` with the given warnings list.
 * Centralizes the unknown-shape result so every call site emits the same
 * record shape.
 */
function unknownUsage(
  raw: unknown,
  warnings: readonly string[],
): NormalizedUsage {
  return {
    sourceShape: 'unknown',
    normalized: false,
    warnings: [...warnings],
    raw,
  }
}

/**
 * Convert an Anthropic-shaped block into a `NormalizedUsage`.
 * Missing fields stay `undefined`; never coerced to 0.
 */
function fromAnthropicBlock(
  block: Record<string, unknown>,
  raw: unknown,
): NormalizedUsage {
  const result: {
    -readonly [K in keyof NormalizedUsage]?: NormalizedUsage[K]
  } = {
    sourceShape: 'anthropic',
    normalized: false,
    warnings: [],
    raw,
  }
  const input = readNumber(block.input_tokens)
  const output = readNumber(block.output_tokens)
  const cacheRead = readNumber(block.cache_read_input_tokens)
  const cacheCreate = readNumber(block.cache_creation_input_tokens)
  if (input !== undefined) result.input_tokens = input
  if (output !== undefined) result.output_tokens = output
  if (cacheRead !== undefined) result.cache_read_input_tokens = cacheRead
  if (cacheCreate !== undefined)
    result.cache_creation_input_tokens = cacheCreate
  // "normalized" means at least one recognizable token count was present.
  result.normalized =
    input !== undefined ||
    output !== undefined ||
    cacheRead !== undefined ||
    cacheCreate !== undefined
  return result
}

/**
 * Convert an OpenAI-shaped block (`prompt_tokens` / `completion_tokens`)
 * into a `NormalizedUsage`. Cache fields stay `undefined` because OpenAI
 * does not surface them; record a warning to make the gap visible.
 */
function fromOpenAIBlock(
  block: Record<string, unknown>,
  raw: unknown,
  providerId: ProviderId,
): NormalizedUsage {
  const warnings: string[] = ['openai_usage_shape_no_cache_fields']
  const input = readNumber(block.prompt_tokens)
  const output = readNumber(block.completion_tokens)
  if (input === undefined || output === undefined) {
    // OpenAI 形状但不完整：不要猜 0,回到 unknown。
    warnings.push(UsageWarningTag.OpenAIMissingFields)
    if (providerId === 'anthropicFirstParty' || providerId === 'anthropicStaging') {
      warnings.push(UsageWarningTag.FirstPartyNonAnthropic)
    }
    return {
      sourceShape: 'openai',
      normalized: false,
      warnings,
      raw,
    }
  }
  // First-party + openai shape 在生产环境几乎一定是异常（上游被劫持或
  // SDK 中混入 mock），挂一个 first-party-tag 警告方便复现。
  if (providerId === 'anthropicFirstParty' || providerId === 'anthropicStaging') {
    warnings.push(UsageWarningTag.FirstPartyNonAnthropic)
  }
  return {
    input_tokens: input,
    output_tokens: output,
    sourceShape: 'openai',
    normalized: true,
    warnings,
    raw,
  }
}

/**
 * Normalize a raw `usage` payload from any Anthropic-compatible provider
 * into a safe `NormalizedUsage`. **Pure function**: no I/O, no logging,
 * no exceptions for malformed input. The caller (logging / `--doctor`)
 * decides what to do with warnings.
 *
 * Notes:
 * - We intentionally never coerce missing token fields to 0; missing
 *   values stay `undefined` so downstream code can distinguish "vendor
 *   did not report this token" from "this turn really used 0 tokens".
 * - `raw` keeps a reference to the original object (read-only contract)
 *   so deeper diagnostics can inspect what the wire actually said.
 */
export function normalizeProviderUsage(
  rawUsage: unknown,
  providerId: ProviderId,
): NormalizedUsage {
  // Edge: completely absent or wrong-type usage.
  if (rawUsage === undefined || rawUsage === null) {
    const warnings = [UsageWarningTag.Missing]
    if (providerId === 'anthropicFirstParty' || providerId === 'anthropicStaging') {
      warnings.push(UsageWarningTag.FirstPartyMissingShape)
    } else if (providerId === 'unknownThirdParty') {
      warnings.push(UsageWarningTag.UnknownThirdPartyMissingShape)
    }
    if (providerId === 'localhostProxy') {
      warnings.push(UsageWarningTag.LocalhostProxyIncompatible)
    }
    return unknownUsage(rawUsage, warnings)
  }
  if (typeof rawUsage !== 'object') {
    return unknownUsage(rawUsage, [
      UsageWarningTag.NotAnObject,
      ...providerShapeWarnings(providerId, 'unknown'),
    ])
  }

  // Detect shape and dispatch.
  const shape = detectUsageShape(rawUsage)
  let result: NormalizedUsage
  if (shape === 'anthropic') {
    const block = pickAnthropicBlock(rawUsage) ?? {}
    result = fromAnthropicBlock(block, rawUsage)
  } else if (shape === 'openai') {
    const block = pickOpenAIBlock(rawUsage) ?? {}
    result = fromOpenAIBlock(block, rawUsage, providerId)
  } else {
    // Truly unknown shape.
    const warnings = [UsageWarningTag.UnknownUsageShape]
    for (const w of providerShapeWarnings(providerId, 'unknown')) {
      warnings.push(w)
    }
    result = unknownUsage(rawUsage, warnings)
  }

  // Provider-specific warnings for the *already-detected* shape (e.g.,
  // localhostProxy without a usable usage gets an extra tag even when
  // its shape is technically recognized).
  if (providerId === 'localhostProxy' && !result.normalized) {
    result = {
      ...result,
      warnings: [...result.warnings, UsageWarningTag.LocalhostProxyIncompatible],
    }
  }

  return result
}

/**
 * Build the list of provider-specific warnings for a given shape.
 * Pure helper — used both inline and by the tests.
 */
function providerShapeWarnings(
  providerId: ProviderId,
  shape: UsageShape,
): string[] {
  const out: string[] = []
  if (shape === 'unknown') {
    if (providerId === 'anthropicFirstParty' || providerId === 'anthropicStaging') {
      out.push(UsageWarningTag.FirstPartyMissingShape)
    } else if (providerId === 'unknownThirdParty') {
      out.push(UsageWarningTag.UnknownThirdPartyMissingShape)
    }
  }
  // Anthropic-shaped or openai-shaped reply from a non-first-party host is
  // *not* automatically a warning — many proxies faithfully translate
  // to Anthropic shape and that is fine. So we do not tag those cases.
  return out
}

/**
 * Convert a `NormalizedUsage` into a single-line human-readable warning
 * suitable for `--doctor` or `--debug` startup output.
 *
 * Returns `undefined` when the result has no warnings (i.e. the upstream
 * shape was Anthropic and all expected fields were present), so the
 * caller can use `result && formatUsageNormalizationWarning(result)` as
 * a "should I print anything?" check.
 */
export function formatUsageNormalizationWarning(
  result: NormalizedUsage,
): string | undefined {
  if (result.warnings.length === 0) return undefined
  return `usage normalization: shape=${result.sourceShape} normalized=${result.normalized} warnings=[${result.warnings.join(', ')}]`
}
