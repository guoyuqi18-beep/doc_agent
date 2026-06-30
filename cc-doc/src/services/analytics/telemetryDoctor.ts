/**
 * Telemetry inspection surface (P0-5).
 *
 * Read-only diagnostic. Inspects the process environment and produces a
 * structured report on what telemetry traffic *is likely* to be emitted.
 *
 * IMPORTANT: This module does not initialize, mutate, or shut down any
 * exporter. Calling `inspectTelemetry()` performs no network I/O and has
 * no side effects on the analytics sinks. See
 * docs/self-optimization-plan.md §4 P0-5.
 *
 * Resolution rules:
 *   - DISABLE_TELEMETRY                       -> first-party, datadog, bigquery, otel all disabled
 *   - CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC -> same as above (essential-traffic)
 *   - Datadog "likely enabled": telemetry is on AND the tengu_log_datadog_events
 *     gate is not explicitly killed. We do not consult GrowthBook at runtime
 *     (that would be a network call) — the gate state is reported as "unknown"
 *     when the dynamic config has not been loaded.
 *   - BigQuery "likely enabled": telemetry is on (no org-level opt-out check).
 *   - OTel "likely enabled": telemetry is on AND at least one of
 *     OTEL_EXPORTER_OTLP_ENDPOINT / OTEL_METRICS_EXPORTER / OTEL_LOGS_EXPORTER
 *     is set.
 *   - 1P "likely enabled": telemetry is on AND USER_TYPE is 'ant' (1P
 *     endpoint is only wired for ant builds in this codebase).
 *
 * Unknown env warnings: any env var starting with a known telemetry prefix
 * that is NOT on the recognized list surfaces as a warning so a maintainer
 * can audit the env.
 */
import {
  getPrivacyLevel,
  isTelemetryDisabled,
} from '../../utils/privacyLevel.js'

export type ExporterStatus = {
  /** Best-effort on/off prediction. */
  likelyEnabled: boolean
  /** Short human-readable reason. */
  reason: string
  /** Env vars that contributed to the decision. */
  envVars: string[]
}

export type PrivacyLevelReport = {
  level: 'default' | 'no-telemetry' | 'essential-traffic'
  envVar: string | null
}

export type TelemetryReport = {
  privacyLevel: PrivacyLevelReport
  disableTelemetry: ExporterStatus
  disableNonessentialTraffic: ExporterStatus
  datadog: ExporterStatus
  bigquery: ExporterStatus
  otel: ExporterStatus
  firstParty: ExporterStatus
  /** Env vars that look telemetry-related but were not recognized. */
  unknownEnvWarnings: string[]
}

/**
 * The set of env vars the doctor already knows about. Anything else in the
 * telemetry namespace is reported as "unknown" so a maintainer can audit.
 */
const RECOGNIZED_TELEMETRY_ENV: ReadonlySet<string> = new Set([
  // Kill switches
  'DISABLE_TELEMETRY',
  'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
  // Datadog
  'CLAUDE_CODE_DATADOG_FLUSH_INTERVAL_MS',
  'DD_API_KEY',
  'DD_SITE',
  'DD_ENV',
  'DD_SERVICE',
  'DD_VERSION',
  // OTel
  'OTEL_EXPORTER_OTLP_ENDPOINT',
  'OTEL_EXPORTER_OTLP_HEADERS',
  'OTEL_EXPORTER_OTLP_PROTOCOL',
  'OTEL_EXPORTER_OTLP_METRICS_ENDPOINT',
  'OTEL_EXPORTER_OTLP_METRICS_HEADERS',
  'OTEL_EXPORTER_OTLP_METRICS_PROTOCOL',
  'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT',
  'OTEL_EXPORTER_OTLP_LOGS_HEADERS',
  'OTEL_EXPORTER_OTLP_LOGS_PROTOCOL',
  'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT',
  'OTEL_EXPORTER_OTLP_TRACES_HEADERS',
  'OTEL_EXPORTER_OTLP_TRACES_PROTOCOL',
  'OTEL_METRICS_EXPORTER',
  'OTEL_LOGS_EXPORTER',
  'OTEL_TRACES_EXPORTER',
  'OTEL_METRIC_EXPORT_INTERVAL',
  'OTEL_LOGS_EXPORT_INTERVAL',
  'OTEL_RESOURCE_ATTRIBUTES',
  'OTEL_LOG_USER_PROMPTS',
  'OTEL_LOG_TOOL_DETAILS',
  'OTEL_METRICS_INCLUDE_ACCOUNT_UUID',
  'OTEL_METRICS_INCLUDE_SESSION_ID',
  'OTEL_METRICS_INCLUDE_VERSION',
  // Ant-internal OTel mirrors
  'ANT_OTEL_METRICS_EXPORTER',
  'ANT_OTEL_LOGS_EXPORTER',
  'ANT_OTEL_TRACES_EXPORTER',
  'ANT_OTEL_EXPORTER_OTLP_PROTOCOL',
  'ANT_OTEL_EXPORTER_OTLP_ENDPOINT',
  'ANT_OTEL_EXPORTER_OTLP_HEADERS',
  // BigQuery / 1P metrics endpoint
  'ANT_CLAUDE_CODE_METRICS_ENDPOINT',
  // OTel header helper debounce
  'CLAUDE_CODE_OTEL_HEADERS_HELPER_DEBOUNCE_MS',
  // GrowthBook sink kill switch — exported name is mangled, so we surface
  // it under a recognisable alias
  'GROWTHBOOK_DYNAMIC_CONFIG',
])

/** Prefixes we treat as telemetry-shaped. Anything matching but not
 *  in RECOGNIZED_TELEMETRY_ENV becomes an "unknown env" warning. */
const TELEMETRY_PREFIXES: ReadonlyArray<string> = [
  'OTEL_',
  'ANT_OTEL_',
  'OTLP_',
  'DD_',
  'DATADOG_',
  'CLAUDE_CODE_OTEL_',
  'CLAUDE_CODE_DATADOG_',
  'GROWTHBOOK_',
]

function envTruthy(name: string): boolean {
  const v = process.env[name]
  if (!v) return false
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase().trim())
}

function envSet(name: string): boolean {
  const v = process.env[name]
  return v !== undefined && v !== ''
}

/**
 * Build the privacy level sub-report. Reads the env directly (in addition
 * to calling getPrivacyLevel()) so a maintainer can see *which* env var
 * drove the decision.
 */
function buildPrivacyLevel(): PrivacyLevelReport {
  const level = getPrivacyLevel()
  if (level === 'essential-traffic') {
    return { level, envVar: 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC' }
  }
  if (level === 'no-telemetry') {
    return { level, envVar: 'DISABLE_TELEMETRY' }
  }
  return { level, envVar: null }
}

/**
 * Build an ExporterStatus from a boolean decision. Used for the simple
 * kill-switch view.
 */
function killSwitchReport(name: string): ExporterStatus {
  const set = envSet(name)
  if (!set) {
    return {
      likelyEnabled: false,
      reason: `${name} is not set; this exporter's global kill-switch is OFF`,
      envVars: [name],
    }
  }
  const truthy = envTruthy(name)
  return {
    likelyEnabled: false,
    reason: truthy
      ? `${name} is set to a truthy value; global kill-switch is ON`
      : `${name} is set to a non-truthy value; treated as opt-out`,
    envVars: [name],
  }
}

function buildDatadogReport(telemetryOn: boolean): ExporterStatus {
  const envVars = ['CLAUDE_CODE_DATADOG_FLUSH_INTERVAL_MS']
  if (!telemetryOn) {
    return {
      likelyEnabled: false,
      reason: 'telemetry is disabled (DISABLE_TELEMETRY or essential-traffic)',
      envVars,
    }
  }
  // The Datadog client token + endpoint are hardcoded in services/analytics/datadog.ts.
  // The only runtime gate we can inspect without a network call is
  // DISABLE_TELEMETRY + the per-sink kill switch (GrowthBook, requires init).
  return {
    likelyEnabled: true,
    reason:
      'telemetry is on; the per-sink kill switch is GrowthBook-controlled (state unknown without init)',
    envVars,
  }
}

function buildBigQueryReport(telemetryOn: boolean): ExporterStatus {
  const envVars = ['ANT_CLAUDE_CODE_METRICS_ENDPOINT']
  if (!telemetryOn) {
    return {
      likelyEnabled: false,
      reason: 'telemetry is disabled (DISABLE_TELEMETRY or essential-traffic)',
      envVars,
    }
  }
  // The metrics endpoint defaults to api.anthropic.com/api/claude_code/metrics
  // (see utils/telemetry/bigqueryExporter.ts). The ANT_* override is optional.
  return {
    likelyEnabled: true,
    reason:
      'telemetry is on; the BigQuery metrics exporter is constructed in setup() unless an org-level opt-out is in effect',
    envVars,
  }
}

function buildOtelReport(telemetryOn: boolean): ExporterStatus {
  const otelEndpoint = envSet('OTEL_EXPORTER_OTLP_ENDPOINT')
  const metricsExporter = envSet('OTEL_METRICS_EXPORTER')
  const logsExporter = envSet('OTEL_LOGS_EXPORTER')
  const tracesExporter = envSet('OTEL_TRACES_EXPORTER')
  const antOtelEndpoint = envSet('ANT_OTEL_EXPORTER_OTLP_ENDPOINT')
  const anyConfigured =
    otelEndpoint ||
    metricsExporter ||
    logsExporter ||
    tracesExporter ||
    antOtelEndpoint

  const envVars = [
    'OTEL_EXPORTER_OTLP_ENDPOINT',
    'OTEL_METRICS_EXPORTER',
    'OTEL_LOGS_EXPORTER',
    'OTEL_TRACES_EXPORTER',
    'ANT_OTEL_EXPORTER_OTLP_ENDPOINT',
  ]

  if (!telemetryOn) {
    return {
      likelyEnabled: false,
      reason: 'telemetry is disabled (DISABLE_TELEMETRY or essential-traffic)',
      envVars,
    }
  }
  if (!anyConfigured) {
    return {
      likelyEnabled: false,
      reason:
        'telemetry is on but no OTEL_EXPORTER_OTLP_ENDPOINT or *_EXPORTER is set; OTel exporters will not connect',
      envVars,
    }
  }
  return {
    likelyEnabled: true,
    reason:
      'telemetry is on and an OTel exporter / endpoint is configured (exporters are constructed lazily by setup())',
    envVars,
  }
}

function buildFirstPartyReport(telemetryOn: boolean): ExporterStatus {
  const isAnt = process.env.USER_TYPE === 'ant'
  const envVars: string[] = []
  if (!telemetryOn) {
    return {
      likelyEnabled: false,
      reason: 'telemetry is disabled (DISABLE_TELEMETRY or essential-traffic)',
      envVars,
    }
  }
  if (!isAnt) {
    return {
      likelyEnabled: false,
      reason:
        'first-party exporter is wired only for USER_TYPE=ant builds; external builds have no 1P sink',
      envVars,
    }
  }
  return {
    likelyEnabled: true,
    reason:
      'telemetry is on and USER_TYPE=ant; the 1P LoggerProvider is constructed in setup()',
    envVars,
  }
}

/**
 * Scan process.env for telemetry-shaped env vars that the doctor does not
 * explicitly recognize. This is a small hygiene check; the real "unknown"
 * determination is a maintainer judgement call.
 */
function findUnknownTelemetryEnv(): string[] {
  const matches: string[] = []
  for (const key of Object.keys(process.env)) {
    if (RECOGNIZED_TELEMETRY_ENV.has(key)) continue
    if (TELEMETRY_PREFIXES.some(prefix => key.startsWith(prefix))) {
      matches.push(key)
    }
  }
  matches.sort()
  return matches
}

/**
 * Build the full telemetry report. Pure / synchronous / no side effects.
 */
export function inspectTelemetry(): TelemetryReport {
  const telemetryOn = !isTelemetryDisabled()
  return {
    privacyLevel: buildPrivacyLevel(),
    disableTelemetry: killSwitchReport('DISABLE_TELEMETRY'),
    disableNonessentialTraffic: killSwitchReport(
      'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
    ),
    datadog: buildDatadogReport(telemetryOn),
    bigquery: buildBigQueryReport(telemetryOn),
    otel: buildOtelReport(telemetryOn),
    firstParty: buildFirstPartyReport(telemetryOn),
    unknownEnvWarnings: findUnknownTelemetryEnv(),
  }
}
