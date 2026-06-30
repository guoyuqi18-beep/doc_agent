/**
 * Unit tests for `src/utils/platform/capabilities.ts` (P0-4).
 *
 * The matrix is a read-only diagnostic and must never throw, regardless of
 * the host environment. These tests pin down the stable shape and the
 * non-throwing contract so a future refactor cannot silently regress it.
 *
 * capabilities.ts 模块本身是只读诊断模块；任何环境下都不应抛异常。
 */

import { describe, expect, test } from 'bun:test'

import {
  getPlatformCapabilities,
  type PlatformCapabilities,
} from '../src/utils/platform/capabilities.ts'

describe('getPlatformCapabilities', () => {
  test('does not throw on the current platform', async () => {
    // The module probes `whichSync`, `findExecutable`, the powershell
    // detector and the platform helper. Every probe is wrapped in try/catch
    // so a single broken environment cannot blow up the doctor.
    let caps: PlatformCapabilities | null = null
    expect(async () => {
      caps = await getPlatformCapabilities()
    }).not.toThrow()
    expect(caps).not.toBeNull()
  })

  test('returns a stable, populated shape', async () => {
    const caps = await getPlatformCapabilities()
    // platform / arch / nodeVersion — basic host identity
    expect(typeof caps.platform).toBe('string')
    expect(['macos', 'windows', 'wsl', 'linux', 'unknown']).toContain(
      caps.platform,
    )
    expect(typeof caps.arch).toBe('string')
    expect(caps.arch.length).toBeGreaterThan(0)
    expect(typeof caps.nodeVersion).toBe('string')

    // shell — boolean + (optional) resolved path
    expect(typeof caps.shell.available).toBe('boolean')
    expect(['string', 'object']).toContain(typeof caps.shell.resolved)

    // gitBash — boolean + (optional) resolved path
    expect(typeof caps.gitBash.available).toBe('boolean')

    // ripgrep / powershell — same shape
    expect(typeof caps.ripgrep.available).toBe('boolean')
    expect(typeof caps.powershell.available).toBe('boolean')
    if (caps.powershell.available) {
      expect(['core', 'desktop', null]).toContain(caps.powershell.edition)
    }

    // Native stub / platform-gated features
    expect(typeof caps.computerUse.available).toBe('boolean')
    expect(typeof caps.voice.available).toBe('boolean')
    expect(typeof caps.chromeMcp.available).toBe('boolean')
    expect(typeof caps.sandbox.available).toBe('boolean')
  })

  test('sandbox is unavailable on non-macOS / non-Linux / non-WSL hosts', async () => {
    const caps = await getPlatformCapabilities()
    if (caps.platform === 'macos' || caps.platform === 'linux' || caps.platform === 'wsl') {
      expect(caps.sandbox.available).toBe(true)
    } else {
      // windows / unknown — sandbox-runtime does not support native Windows
      expect(caps.sandbox.available).toBe(false)
    }
  })

  test('voice / computerUse are macOS-only in this build', async () => {
    const caps = await getPlatformCapabilities()
    if (caps.platform === 'macos') {
      expect(caps.voice.available).toBe(true)
      expect(caps.computerUse.available).toBe(true)
    } else {
      expect(caps.voice.available).toBe(false)
      expect(caps.computerUse.available).toBe(false)
    }
  })

  test('chromeMcp is always reported as unavailable (local stub)', async () => {
    // The codebase ships the local stub; doctor must not claim a real
    // Chrome MCP integration is wired up.
    const caps = await getPlatformCapabilities()
    expect(caps.chromeMcp.available).toBe(false)
  })
})