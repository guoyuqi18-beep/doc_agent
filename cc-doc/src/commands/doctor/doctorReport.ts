/**
 * Doctor report formatter (P0-4 + P0-5 + P2-4).
 *
 * Composes the plain-text doctor output from the platform capability matrix
 * and the telemetry inspection surface. Emits no Ink, no terminal control
 * sequences — safe to pipe. The Ink-based `/doctor` command is a separate
 * surface; this entry is for `bun run doctor` and the `start.ts doctor`
 * subcommand.
 *
 * Sections, in order:
 *   1. Startup entry     (where the user landed)
 *   2. Package scripts   (smoke check that npm scripts are wired)
 *   3. Provider          (classification of which Anthropic-compatible API we hit)
 *   4. Platform          (capability matrix)
 *   5. Telemetry         (exporter plan)
 *
 * Stable plain-text contract: consumers (humans, CI, scripts) can grep for
 * the section headers ("== Platform ==" etc.).
 */
import { readFileSync, existsSync } from 'fs'
import { join } from 'path'
import { fileURLToPath } from 'url'

import {
  getPlatformCapabilities,
  type PlatformCapabilities,
} from '../../utils/platform/capabilities.js'
import { isFirstPartyAnthropicBaseUrl } from '../../utils/model/providers.js'
import {
  inspectTelemetry,
  type TelemetryReport,
} from '../../services/analytics/telemetryDoctor.js'

// `import.meta.url` is the file:// URL of THIS module. We use it to find
// the project root (the parent of src/commands/doctor/) without relying
// on process.cwd(), so the report is correct even if the doctor is invoked
// from another working directory.
const __filename = fileURLToPath(import.meta.url)
const PROJECT_ROOT = join(__filename, '..', '..', '..', '..')

export type ProviderCompatInfo = {
  /** Stable string id of the matching vendor profile, e.g. 'minimax'. */
  id: string
  /** Human-readable display name, e.g. 'MiniMax (Anthropic-compatible)'. */
  displayName: string
  /** Known user-visible warnings; empty array if the bucket has none. */
  warnings: readonly string[]
}

/**
 * Optional `src/utils/model/providerCompat.ts` companion (P0-3). It may or
 * may not exist depending on the order of agent work; we attempt a dynamic
 * import and degrade gracefully if it is absent.
 *
 * The contract: providerCompat.ts should export a function
 * `classifyProvider(url: string | undefined): ProviderCompatInfo` (with
 * `vendor` and `note`) so we can re-use it here. We do not require Agent 2
 * to ship the exact symbol name; the import is opportunistic.
 */
async function loadProviderCompat(): Promise<
  ((url: string | undefined) => ProviderCompatInfo) | null
> {
  const candidates = [
    join(PROJECT_ROOT, 'src', 'utils', 'model', 'providerCompat.ts'),
    join(PROJECT_ROOT, 'src', 'utils', 'model', 'providerCompat.js'),
  ]
  if (!candidates.some(p => existsSync(p))) {
    return null
  }
  try {
    // Use a query-suffixed path so node's import cache does not reuse an
    // older resolution attempt.
    const mod = (await import(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      '../../utils/model/providerCompat.ts?doctor=' + Date.now() as any
    )) as Record<string, unknown>
    // Try common export names. We do not pin one to avoid colliding with
    // Agent 2's design.
    for (const name of [
      'classifyProvider',
      'getProviderCompat',
      'classifyBaseUrl',
    ]) {
      const fn = mod[name]
      if (typeof fn === 'function') {
        // providerCompat.ts exports a classifier that returns a
        // ProviderCompatibility record (id, displayName, knownWarnings, ...).
        // Map that into the smaller ProviderCompatInfo shape the doctor
        // renders, so Agent 2's surface stays untouched.
        return (url: string | undefined): ProviderCompatInfo => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const compat = (fn as any)(url) as {
            id?: string
            displayName?: string
            knownWarnings?: readonly string[]
          }
          return {
            id: compat?.id ?? 'unknown',
            displayName: compat?.displayName ?? 'Unknown',
            warnings: compat?.knownWarnings ?? [],
          }
        }
      }
    }
    return null
  } catch {
    return null
  }
}

/** Inline package.json reader. Keeps doctor fully self-contained. */
function readPackageScripts(): Record<string, string> {
  try {
    const pkgPath = join(PROJECT_ROOT, 'package.json')
    const raw = readFileSync(pkgPath, 'utf8')
    const parsed = JSON.parse(raw) as { scripts?: Record<string, string> }
    return parsed.scripts ?? {}
  } catch {
    return {}
  }
}

function pad(s: string, width: number): string {
  if (s.length >= width) return s
  return s + ' '.repeat(width - s.length)
}

function fmtBool(b: boolean): string {
  return b ? 'yes' : 'no'
}

/**
 * Derive the runtime request route that `src/utils/model/providers.ts` will
 * take for this base URL.
 *
 * The intent is to render the *actual* runtime path, not what the classifier
 * guesses:
 *   - env unset                      → "first-party SDK stream (default config)"
 *   - api.anthropic.com              → "first-party SDK stream"
 *   - api-staging.anthropic.com      → "first-party SDK stream" only when
 *                                       USER_TYPE=ant; otherwise the runtime
 *                                       in providers.ts treats it as
 *                                       non-first-party → raw stream path.
 *   - any other URL                  → "third-party raw stream"
 *
 * The decision mirrors `isFirstPartyAnthropicBaseUrl()` semantics (which is
 * what the request path branches on), plus an explicit note when the env
 * is unset so the user understands "first-party" by default config.
 */
function computeRouteMode(
  baseUrl: string | undefined,
  isFirstParty: boolean,
): string {
  if (!baseUrl) {
    return 'first-party SDK stream (default config)'
  }
  return isFirstParty ? 'first-party SDK stream' : 'third-party raw stream'
}

/**
 * Best-effort loopback port hint. The classifier already labels any
 * loopback host as `localhostProxy`, but that bucket is wide; the user
 * benefits from knowing which well-known ports usually run which proxy.
 *
 * Returns `null` if no hint applies (non-loopback URL, no recognizable
 * port, or no port at all). The hint is advisory only — it does NOT
 * change the compat id.
 */
function detectPortHint(baseUrl: string | undefined): string | null {
  if (!baseUrl) return null
  let host: string
  let port: string
  try {
    const u = new URL(baseUrl)
    host = u.hostname.toLowerCase()
    port = u.port
  } catch {
    return null
  }
  const isLoopback =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1'
  if (!isLoopback) return null
  // Recognized ports. Anything else → no hint.
  if (port === '4000') {
    return 'port 4000 on loopback is commonly LiteLLM (verify drop_params)'
  }
  if (port === '11434') {
    return 'port 11434 on loopback is commonly Ollama — not guaranteed Anthropic Messages API compatible'
  }
  return null
}

/**
 * Render a single capability row. We keep this minimal so the output is
 * machine-parseable: `name: value` (or `name: value (note)`).
 */
function renderCapability(
  name: string,
  status: { available: boolean; resolved?: string | null; note?: string },
): string[] {
  const lines: string[] = []
  const value = status.resolved
    ? `${fmtBool(status.available)} -> ${status.resolved}`
    : fmtBool(status.available)
  lines.push(`  ${pad(name, 18)} ${value}`)
  if (status.note) {
    lines.push(`  ${pad('', 18)} (${status.note})`)
  }
  return lines
}

function renderStartupEntry(): string[] {
  return [
    '== Startup entry ==',
    `  platform       ${process.platform} (${process.arch})`,
    `  node           ${process.version}`,
    `  bun            ${typeof Bun !== 'undefined' ? Bun.version : 'not detected'}`,
    `  entry          ${join(PROJECT_ROOT, 'src', 'entrypoints', 'start.ts')}`,
    `  project root   ${PROJECT_ROOT}`,
    '',
  ]
}

function renderPackageScripts(scripts: Record<string, string>): string[] {
  const expected = [
    'start',
    'claude-haha',
    'doctor',
    'test',
    'test:smoke',
  ]
  const lines = ['== Package scripts ==']
  for (const name of expected) {
    if (name in scripts) {
      lines.push(`  ${pad(name, 14)} ${scripts[name]}`)
    } else {
      lines.push(`  ${pad(name, 14)} MISSING`)
    }
  }
  lines.push('')
  return lines
}

function renderProvider(
  baseUrl: string | undefined,
  routeMode: string,
  isFirstParty: boolean,
  compat: ProviderCompatInfo | null,
  portHint: string | null,
): string[] {
  const lines = ['== Provider ==']
  lines.push(
    `  baseUrl         ${baseUrl ?? '(unset; defaults to api.anthropic.com)'}`,
  )
  lines.push(`  routeMode       ${routeMode}`)
  lines.push(`  firstPartyUrl   ${fmtBool(isFirstParty)}`)
  if (compat) {
    lines.push(`  compat id       ${compat.id}`)
    lines.push(`  compat name     ${compat.displayName}`)
    if (compat.warnings.length > 0) {
      lines.push('  compat warnings:')
      for (const w of compat.warnings) {
        lines.push(`    - ${w}`)
      }
    } else {
      lines.push('  compat warnings: (none)')
    }
  } else {
    lines.push(
      '  compat id       (providerCompat.ts not present; using default classifier only)',
    )
  }
  if (portHint) {
    lines.push(`  port hint       ${portHint}`)
  }
  lines.push('')
  return lines
}

function renderPlatform(caps: PlatformCapabilities): string[] {
  const lines: string[] = ['== Platform capability matrix ==']
  lines.push(`  ${pad('platform', 18)} ${caps.platform}`)
  lines.push(`  ${pad('arch', 18)} ${caps.arch}`)
  lines.push(`  ${pad('nodeVersion', 18)} ${caps.nodeVersion}`)
  lines.push('  ---')
  lines.push(...renderCapability('shell', caps.shell))
  lines.push(...renderCapability('gitBash', caps.gitBash))
  lines.push(...renderCapability('ripgrep', caps.ripgrep))
  lines.push(...renderCapability('powershell', caps.powershell))
  lines.push('  ---')
  lines.push(...renderCapability('computerUse', caps.computerUse))
  lines.push(...renderCapability('voice', caps.voice))
  lines.push(...renderCapability('chromeMcp', caps.chromeMcp))
  lines.push(...renderCapability('sandbox', caps.sandbox))
  lines.push('')
  return lines
}

function renderExporterStatus(
  name: string,
  status: { likelyEnabled: boolean; reason: string; envVars: string[] },
): string[] {
  const lines: string[] = []
  lines.push(
    `  ${pad(name, 28)} ${status.likelyEnabled ? 'enabled' : 'disabled'}`,
  )
  lines.push(`  ${pad('', 28)} reason: ${status.reason}`)
  if (status.envVars.length > 0) {
    lines.push(
      `  ${pad('', 28)} env:    ${status.envVars.join(', ')}`,
    )
  }
  return lines
}

function renderTelemetry(report: TelemetryReport): string[] {
  const lines: string[] = ['== Telemetry ==']
  lines.push(
    `  ${pad('privacy level', 28)} ${report.privacyLevel.level}` +
      (report.privacyLevel.envVar
        ? ` (via ${report.privacyLevel.envVar})`
        : ''),
  )
  lines.push('')
  lines.push(...renderExporterStatus('DISABLE_TELEMETRY', report.disableTelemetry))
  lines.push(
    ...renderExporterStatus(
      'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
      report.disableNonessentialTraffic,
    ),
  )
  lines.push('  ---')
  lines.push(...renderExporterStatus('Datadog', report.datadog))
  lines.push(...renderExporterStatus('BigQuery', report.bigquery))
  lines.push(...renderExporterStatus('OTel', report.otel))
  lines.push(...renderExporterStatus('first-party analytics', report.firstParty))
  if (report.unknownEnvWarnings.length > 0) {
    lines.push('')
    lines.push('  Unknown telemetry env (not on the recognized list):')
    for (const k of report.unknownEnvWarnings) {
      lines.push(`    - ${k}`)
    }
  } else {
    lines.push('')
    lines.push('  Unknown telemetry env: (none)')
  }
  lines.push('')
  return lines
}

/**
 * Build the doctor report. Returns the plain-text body. Never throws; every
 * subsection is wrapped in try/catch and degrades to a "not available"
 * marker so a partial failure never leaves the operator without output.
 */
export async function buildDoctorReport(): Promise<string> {
  const sections: string[][] = []

  sections.push(renderStartupEntry())

  try {
    sections.push(renderPackageScripts(readPackageScripts()))
  } catch (e) {
    sections.push([
      '== Package scripts ==',
      `  (failed to read package.json: ${(e as Error).message})`,
      '',
    ])
  }

  // Provider section. Compose providerCompat (if present) + base classifier.
  let compat: ProviderCompatInfo | null = null
  try {
    const classify = await loadProviderCompat()
    if (classify) {
      compat = classify(process.env.ANTHROPIC_BASE_URL)
    }
  } catch (e) {
    compat = {
      id: 'error',
      displayName: 'providerCompat loader error',
      warnings: [(e as Error).message],
    }
  }
  try {
    const baseUrl = process.env.ANTHROPIC_BASE_URL
    const isFirstParty = isFirstPartyAnthropicBaseUrl()
    sections.push(
      renderProvider(
        baseUrl,
        computeRouteMode(baseUrl, isFirstParty),
        isFirstParty,
        compat,
        detectPortHint(baseUrl),
      ),
    )
  } catch (e) {
    sections.push([
      '== Provider ==',
      `  (failed to classify provider: ${(e as Error).message})`,
      '',
    ])
  }

  // Platform capability matrix.
  try {
    const caps = await getPlatformCapabilities()
    sections.push(renderPlatform(caps))
  } catch (e) {
    sections.push([
      '== Platform capability matrix ==',
      `  (failed to build capability matrix: ${(e as Error).message})`,
      '',
    ])
  }

  // Telemetry inspection surface.
  try {
    sections.push(renderTelemetry(inspectTelemetry()))
  } catch (e) {
    sections.push([
      '== Telemetry ==',
      `  (failed to inspect telemetry: ${(e as Error).message})`,
      '',
    ])
  }

  return sections.map(s => s.join('\n')).join('\n')
}
