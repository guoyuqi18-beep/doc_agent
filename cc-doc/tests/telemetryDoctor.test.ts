/**
 * Unit tests for `src/services/analytics/telemetryDoctor.ts` (P0-5).
 *
 * The inspector must be a pure / read-only helper. It should not require
 * any environment to be set up, and it must report the correct "disabled"
 * state when the relevant env vars are present. We save and restore the
 * env around each test to keep the global state stable.
 *
 * telemetryDoctor 只读、纯函数；不应当依赖任何运行时副作用。
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import {
  inspectTelemetry,
  type TelemetryReport,
} from '../src/services/analytics/telemetryDoctor.ts'

// Names of every env var telemetryDoctor reads. We snapshot the relevant
// subset of process.env around each test so the host shell's value never
// leaks into assertions.
const TELEMETRY_ENV_KEYS = [
  'DISABLE_TELEMETRY',
  'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
  'OTEL_EXPORTER_OTLP_ENDPOINT',
  'OTEL_METRICS_EXPORTER',
  'OTEL_LOGS_EXPORTER',
  'OTEL_TRACES_EXPORTER',
  'ANT_OTEL_EXPORTER_OTLP_ENDPOINT',
  'USER_TYPE',
  'CLAUDE_CODE_DATADOG_FLUSH_INTERVAL_MS',
  'ANT_CLAUDE_CODE_METRICS_ENDPOINT',
] as const

let snapshot: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const k of TELEMETRY_ENV_KEYS) {
    snapshot[k] = process.env[k]
    delete process.env[k]
  }
})

afterEach(() => {
  for (const k of TELEMETRY_ENV_KEYS) {
    if (snapshot[k] === undefined) {
      delete process.env[k]
    } else {
      process.env[k] = snapshot[k]
    }
  }
  snapshot = {}
})

describe('inspectTelemetry', () => {
  test('does not throw and returns a populated report', () => {
    let report: TelemetryReport | null = null
    expect(() => {
      report = inspectTelemetry()
    }).not.toThrow()
    expect(report).not.toBeNull()
    // Stable shape — every expected key must be present.
    expect(report!).toHaveProperty('privacyLevel')
    expect(report!).toHaveProperty('disableTelemetry')
    expect(report!).toHaveProperty('disableNonessentialTraffic')
    expect(report!).toHaveProperty('datadog')
    expect(report!).toHaveProperty('bigquery')
    expect(report!).toHaveProperty('otel')
    expect(report!).toHaveProperty('firstParty')
    expect(Array.isArray(report!.unknownEnvWarnings)).toBe(true)
  })

  test('DISABLE_TELEMETRY=1 disables every exporter', () => {
    process.env.DISABLE_TELEMETRY = '1'
    const r = inspectTelemetry()
    expect(r.privacyLevel.level).toBe('no-telemetry')
    expect(r.privacyLevel.envVar).toBe('DISABLE_TELEMETRY')
    // Per-exporter prediction: telemetry off → all disabled.
    expect(r.datadog.likelyEnabled).toBe(false)
    expect(r.bigquery.likelyEnabled).toBe(false)
    expect(r.otel.likelyEnabled).toBe(false)
    expect(r.firstParty.likelyEnabled).toBe(false)
    // Kill-switch record itself reports "global kill-switch is ON".
    expect(r.disableTelemetry.likelyEnabled).toBe(false)
    expect(r.disableTelemetry.reason).toMatch(/kill-switch is ON/)
  })

  test('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 also disables telemetry', () => {
    process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1'
    const r = inspectTelemetry()
    expect(r.privacyLevel.level).toBe('essential-traffic')
    expect(r.privacyLevel.envVar).toBe(
      'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
    )
    expect(r.datadog.likelyEnabled).toBe(false)
    expect(r.bigquery.likelyEnabled).toBe(false)
    expect(r.otel.likelyEnabled).toBe(false)
    expect(r.firstParty.likelyEnabled).toBe(false)
  })

  test('telemetry on + OTel exporter env set → OTel likely enabled', () => {
    // Telemetry default-on: no kill switches.
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'http://localhost:4318'
    const r = inspectTelemetry()
    expect(r.privacyLevel.level).toBe('default')
    expect(r.otel.likelyEnabled).toBe(true)
    // Datadog / BigQuery do not require an endpoint env var to be "on"
    // when telemetry is on; they are configured in code.
    expect(r.datadog.likelyEnabled).toBe(true)
    expect(r.bigquery.likelyEnabled).toBe(true)
    // first-party exporter is wired only for USER_TYPE=ant.
    expect(r.firstParty.likelyEnabled).toBe(false)
  })

  test('first-party exporter enabled when USER_TYPE=ant', () => {
    process.env.USER_TYPE = 'ant'
    const r = inspectTelemetry()
    expect(r.firstParty.likelyEnabled).toBe(true)
  })

  test('unknown telemetry env vars surface as warnings', () => {
    process.env.OTEL_FUTURE_RANDOM_SETTING = '1'
    process.env.DD_UNKNOWN_FLAG = '1'
    const r = inspectTelemetry()
    expect(r.unknownEnvWarnings).toContain('OTEL_FUTURE_RANDOM_SETTING')
    expect(r.unknownEnvWarnings).toContain('DD_UNKNOWN_FLAG')
  })

  test('non-truthy DISABLE_TELEMETRY is treated as opt-out', () => {
    process.env.DISABLE_TELEMETRY = '0'
    const r = inspectTelemetry()
    // `0` is not in the truthy set → kill-switch ON (still disabled).
    expect(r.disableTelemetry.likelyEnabled).toBe(false)
    expect(r.disableTelemetry.reason).toMatch(/treated as opt-out/)
  })
})