import { execa } from 'execa'
import { execSync_DEPRECATED } from './execSyncWrapper.js'

// Phase 1A D: 只允许安全的可执行命令名字符 (字母/数字/点/下划线/+/-)。
// 防止调用方传入含 shell 元字符 (如 ; & | ` $ ( )) 的 "command" 触发 shell 注入。
const SAFE_COMMAND_NAME = /^[a-zA-Z0-9._+-]+$/

function isSafeCommandName(command: string): boolean {
  return SAFE_COMMAND_NAME.test(command)
}

async function whichNodeAsync(command: string): Promise<string | null> {
  if (!isSafeCommandName(command)) {
    return null
  }
  if (process.platform === 'win32') {
    // On Windows, use where.exe and return the first result
    // Phase 1A D: 使用数组形式 + shell:false,避免命令名作为 shell token 解析
    const result = await execa('where.exe', [command], {
      shell: false,
      stderr: 'ignore',
      reject: false,
    })
    if (result.exitCode !== 0 || !result.stdout) {
      return null
    }
    // where.exe returns multiple paths separated by newlines, return the first
    return result.stdout.trim().split(/\r?\n/)[0] || null
  }

  // On POSIX systems (macOS, Linux, WSL), use which
  // Cross-platform safe: Windows is handled above
  // eslint-disable-next-line custom-rules/no-cross-platform-process-issues
  // Phase 1A D: 使用数组形式 + shell:false
  const result = await execa('which', [command], {
    shell: false,
    stderr: 'ignore',
    reject: false,
  })
  if (result.exitCode !== 0 || !result.stdout) {
    return null
  }
  return result.stdout.trim()
}

function whichNodeSync(command: string): string | null {
  if (!isSafeCommandName(command)) {
    return null
  }
  if (process.platform === 'win32') {
    try {
      // Phase 1A D: shell:false (execSync 默认 shell:true)
      const result = execSync_DEPRECATED(`where.exe ${command}`, {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
        shell: false,
      })
      const output = result.toString().trim()
      return output.split(/\r?\n/)[0] || null
    } catch {
      return null
    }
  }

  try {
    // Phase 1A D: shell:false
    const result = execSync_DEPRECATED(`which ${command}`, {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
    })
    return result.toString().trim() || null
  } catch {
    return null
  }
}

const bunWhich =
  typeof Bun !== 'undefined' && typeof Bun.which === 'function'
    ? Bun.which
    : null

/**
 * Finds the full path to a command executable.
 * Uses Bun.which when running in Bun (fast, no process spawn),
 * otherwise spawns the platform-appropriate command.
 *
 * @param command - The command name to look up
 * @returns The full path to the command, or null if not found
 */
export const which: (command: string) => Promise<string | null> = bunWhich
  ? async command => bunWhich(command)
  : whichNodeAsync

/**
 * Synchronous version of `which`.
 *
 * @param command - The command name to look up
 * @returns The full path to the command, or null if not found
 */
export const whichSync: (command: string) => string | null =
  bunWhich ?? whichNodeSync
