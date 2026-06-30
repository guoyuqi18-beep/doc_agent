/**
 * Platform capability matrix (P0-4).
 *
 * Read-only diagnostic. Produces a typed record of what is usable on the
 * current platform. Safe to call from any code path; never throws and never
 * performs network I/O. See docs/self-optimization-plan.md §4 P0-4.
 *
 * Resolution strategy:
 *   - platform/arch:  process.platform / process.arch (single source of truth)
 *   - shell:          env override > whichSync('bash') / whichSync('pwsh')
 *   - gitBash:        CLAUDE_CODE_GIT_BASH_PATH > whichSync('bash') (Windows only)
 *   - ripgrep:        existing `findExecutable` path-resolution (uses Bun.which)
 *   - computerUse / voice / chromeMCP / sandbox:
 *                    narrow to "likely supported" without invoking the live
 *                    gate (no GrowthBook fetch, no feature-flag imports).
 *
 * Consumers: src/commands/doctor/doctorReport.ts.
 */
import { existsSync } from 'fs'
import { findExecutable } from '../findExecutable.js'
import { getPlatform, type Platform } from '../platform.js'
import { getCachedPowerShellPath } from '../shell/powershellDetection.js'
import { isPowerShellToolEnabled } from '../shell/shellToolUtils.js'
import { whichSync } from '../which.js'

/**
 * Per-capability status. `available` is the boolean result; `note` is an
 * optional human-readable hint (e.g. why a feature is unavailable).
 */
export type CapabilityStatus = {
  available: boolean
  note?: string
}

/**
 * Single source of truth for "what works on this host". Stable shape; safe
 * to serialize.
 */
export type PlatformCapabilities = {
  platform: Platform
  arch: string
  nodeVersion: string
  shell: CapabilityStatus & { resolved?: string | null }
  gitBash: CapabilityStatus & { resolved?: string | null }
  ripgrep: CapabilityStatus & { resolved?: string | null }
  powershell: CapabilityStatus & { resolved?: string | null; edition?: string | null }
  computerUse: CapabilityStatus
  voice: CapabilityStatus
  chromeMcp: CapabilityStatus
  sandbox: CapabilityStatus
}

/**
 * Resolve a CLI tool via Bun.which / where.exe / which.
 * Returns `{ resolved, available }`. Never throws.
 */
function probeTool(command: string): { resolved: string | null; available: boolean } {
  try {
    // Bun.which throws on bad input in some versions; guard it.
    const path = whichSync(command)
    if (path && path !== command) {
      return { resolved: path, available: true }
    }
    return { resolved: null, available: false }
  } catch {
    return { resolved: null, available: false }
  }
}

/**
 * Read CLAUDE_CODE_GIT_BASH_PATH. Strip a single pair of matching quotes
 * because Windows .env values often arrive wrapped in `"..."`.
 */
function readGitBashPath(): string | null {
  const raw = process.env.CLAUDE_CODE_GIT_BASH_PATH
  if (!raw) return null
  const trimmed = raw.trim()
  if (
    trimmed.length >= 2 &&
    trimmed.startsWith('"') &&
    trimmed.endsWith('"')
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

/**
 * Probe PowerShell: prefer `pwsh`, fall back to `powershell` (handled inside
 * powershellDetection). We only await if not already cached.
 */
async function probePowerShell(): Promise<{
  resolved: string | null
  edition: 'core' | 'desktop' | null
  available: boolean
}> {
  try {
    const resolved = await getCachedPowerShellPath()
    if (!resolved) {
      return { resolved: null, edition: null, available: false }
    }
    // Edition inference mirrors shell/powershellDetection.ts#getPowerShellEdition.
    const base = resolved
      .split(/[/\\]/)
      .pop()!
      .toLowerCase()
      .replace(/\.exe$/, '')
    const edition: 'core' | 'desktop' | null =
      base === 'pwsh' ? 'core' : 'desktop'
    return { resolved, edition, available: true }
  } catch {
    return { resolved: null, edition: null, available: false }
  }
}

/**
 * Probe ripgrep using the same path-resolution as the rest of the codebase.
 * `findExecutable` returns `{ cmd }` where `cmd` is the resolved absolute
 * path or the original name if not found. We treat the latter as "not
 * available" so the matrix is honest.
 */
function probeRipgrep(): { resolved: string | null; available: boolean } {
  try {
    const { cmd } = findExecutable('rg', [])
    if (cmd && cmd !== 'rg') {
      return { resolved: cmd, available: true }
    }
    return { resolved: null, available: false }
  } catch {
    return { resolved: null, available: false }
  }
}

/**
 * Computer Use (`@ant/computer-use-mcp`) is macOS-first in this build. The
 * package is not present in node_modules (no `node_modules/@ant/`). Report
 * based on platform only; the live gate is consulted separately at runtime.
 */
function probeComputerUse(platform: Platform): CapabilityStatus {
  if (platform === 'macos') {
    return { available: true, note: 'macOS host' }
  }
  return {
    available: false,
    note: 'macOS-only in this build (Computer Use MCP is not deployed for this platform)',
  }
}

/**
 * Voice mode is macOS-only (`voice/voiceModeEnabled.ts` consults
 * `feature('VOICE_MODE')` and OAuth). We report platform-eligibility only —
 * do not import the live gate to keep this module side-effect-free.
 */
function probeVoice(platform: Platform): CapabilityStatus {
  if (platform === 'macos') {
    return { available: true, note: 'macOS host; auth + GrowthBook still required at runtime' }
  }
  return {
    available: false,
    note: 'voice mode is macOS-only (uses macOS voice_stream endpoint)',
  }
}

/**
 * Chrome MCP: this build uses the local stub
 * (`stubs/ant-claude-for-chrome-mcp.ts`). The stub's `BROWSER_TOOLS` is
 * always empty. We surface that as "not available — local stub" so the
 * doctor output never claims a feature that is actually a no-op.
 */
function probeChromeMcp(): CapabilityStatus {
  return {
    available: false,
    note: 'running with local stub; real native host is not present in this build',
  }
}

/**
 * Sandbox: supported on macOS / Linux / WSL2+. Native Windows is not
 * supported by `@anthropic-ai/sandbox-runtime`. We do not invoke the
 * runtime here — we just report platform eligibility.
 */
function probeSandbox(platform: Platform): CapabilityStatus {
  if (platform === 'macos' || platform === 'linux' || platform === 'wsl') {
    return { available: true, note: 'platform supports sandbox runtime' }
  }
  return {
    available: false,
    note: 'native Windows is not supported by @anthropic-ai/sandbox-runtime',
  }
}

/**
 * Build the platform capability matrix. Async only because PowerShell
 * detection is async. Never throws: every probe is wrapped in try/catch
 * and degrades to a `false` / "not detected" result.
 */
export async function getPlatformCapabilities(): Promise<PlatformCapabilities> {
  const platform: Platform = (() => {
    try {
      return getPlatform()
    } catch {
      return 'unknown'
    }
  })()

  // Default shell: respect CLAUDE_CODE_SHELL first (mirrors Shell.ts),
  // then fall back to the platform-default. Read-only probe.
  const explicitShell = process.env.CLAUDE_CODE_SHELL?.trim() || null
  const shellResolved = explicitShell
    ? existsSync(explicitShell)
      ? explicitShell
      : null
    : probeTool('bash').resolved

  const gitBashEnv = readGitBashPath()
  const gitBashExists = gitBashEnv ? existsSync(gitBashEnv) : false
  // On Windows we also probe for `bash` on PATH (e.g. C:\Program Files\Git\bin\bash.exe).
  const bashOnPath = platform === 'win32' ? probeTool('bash') : null

  const ripgrep = probeRipgrep()
  const powershell = await probePowerShell()
  const computerUse = probeComputerUse(platform)
  const voice = probeVoice(platform)
  const chromeMcp = probeChromeMcp()
  const sandbox = probeSandbox(platform)

  const shell: PlatformCapabilities['shell'] = {
    available: shellResolved !== null,
    resolved: shellResolved,
  }
  if (!shellResolved) {
    shell.note = 'no shell resolved; set CLAUDE_CODE_SHELL or install bash/pwsh'
  }

  const gitBash: PlatformCapabilities['gitBash'] = platform === 'win32'
    ? ({
        available:
          (gitBashEnv !== null && gitBashExists) ||
          (bashOnPath?.available ?? false),
        resolved:
          gitBashEnv && gitBashExists
            ? gitBashEnv
            : (bashOnPath?.resolved ?? null),
      } as PlatformCapabilities['gitBash'])
    : ({
        available: true,
        resolved: shellResolved ?? 'bash (non-Windows host)',
        note: 'Git Bash only relevant on Windows',
      } as PlatformCapabilities['gitBash'])
  if (platform === 'win32' && !gitBash.available) {
    gitBash.note =
      'set CLAUDE_CODE_GIT_BASH_PATH (e.g. "C:\\Program Files\\Git\\bin\\bash.exe") or add bash.exe to PATH'
  }

  const powershellStatus: PlatformCapabilities['powershell'] = {
    available: powershell.available,
    resolved: powershell.resolved,
    edition: powershell.edition,
  }
  // Mirror the runtime gate (`shell/shellToolUtils.ts#isPowerShellToolEnabled`).
  // The tool is only callable on Windows; on other platforms the probe is
  // informational.
  if (platform !== 'win32') {
    powershellStatus.note = `PowerShell tool is Windows-only (host: ${platform}); pwsh detection still runs for diagnostics`
  } else if (!isPowerShellToolEnabled()) {
    powershellStatus.note =
      'PowerShell is detected but the tool is not enabled in this build'
  }

  return {
    platform,
    arch: process.arch,
    nodeVersion: process.version,
    shell,
    gitBash,
    ripgrep: {
      available: ripgrep.available,
      resolved: ripgrep.resolved,
    },
    powershell: powershellStatus,
    computerUse,
    voice,
    chromeMcp,
    sandbox,
  }
}
