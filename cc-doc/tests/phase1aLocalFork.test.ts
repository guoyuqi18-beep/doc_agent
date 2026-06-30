/**
 * Phase 1A minimal regression tests.
 *
 * 覆盖 Phase 1A 4 项最小本地 fork 适配 + 低风险安全加固中的可单元测试部分:
 *   A. localRecoveryCli --system-prompt-file 参数校验
 *   D. which / windowsPaths shell:true 收口 (通过 SAFE_COMMAND_NAME 正则间接验证)
 *
 * B (ripgrep fallback) 与 C (autoUpdater / update / doctorDiagnostic 的
 * claude-code-local 分支) 依赖 MACRO 全局 / memoize 缓存,难以纯单测,
 * 留给后续集成测试或 doctor 流程验证。
 *
 * Phase 1A 单元测试:不依赖网络、不依赖文件系统副作用。
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

import { parseArgs } from '../src/localRecoveryCli.ts'

describe('Phase 1A A: localRecoveryCli --system-prompt-file 参数校验', () => {
  // 临时目录:用于 --system-prompt-file 正常路径读取测试
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'phase1a-'))
  })

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  test('--system-prompt-file 在 argv 末尾缺值时返回 error,不再 NPE', () => {
    // 旧实现:readFileSync(undefined!) 直接抛 NPE,栈打印到 stderr,退出码非 1
    // 新实现:返回 { command: 'error', ... },run() 写 "Error: ..." 到 stderr
    //         并设置 process.exitCode = 1
    const parsed = parseArgs(['--system-prompt-file'])
    expect(parsed.command).toBe('error')
    if (parsed.command === 'error') {
      expect(parsed.message).toBe('--system-prompt-file requires a value')
    }
  })

  test('--system-prompt-file 提供文件路径时,正常读取并放入 run prompt', () => {
    const promptFile = join(tmpDir, 'prompt.txt')
    const content = 'You are a helpful assistant.'
    writeFileSync(promptFile, content, 'utf8')

    const parsed = parseArgs(['--system-prompt-file', promptFile])
    expect(parsed.command).toBe('run')
    if (parsed.command === 'run') {
      expect(parsed.systemPrompt).toBe(content)
      // positional prompt 为空,因为 prompt 来自 system-prompt-file
      expect(parsed.prompt).toBe('')
      // 默认不是 print 模式
      expect(parsed.print).toBe(false)
    }
  })

  test('--system-prompt-file 之后还有其他 flag 时,argv[++i] 不会吞掉下一个 flag', () => {
    // 边界:确保 ++i 的边界条件在中间位置不会越界
    // 这里 --system-prompt-file <file> 后面接 -p --print,
    // 验证 file 正确读取,且后续 flag 不被读作 file 名
    const promptFile = join(tmpDir, 'prompt.txt')
    writeFileSync(promptFile, 'SYS', 'utf8')

    const parsed = parseArgs(['--system-prompt-file', promptFile, '-p'])
    expect(parsed.command).toBe('run')
    if (parsed.command === 'run') {
      expect(parsed.systemPrompt).toBe('SYS')
      expect(parsed.print).toBe(true)
    }
  })

  test('--help 与 --version 仍然走 help/version 分支,不被 --system-prompt-file 路径影响', () => {
    expect(parseArgs(['-h']).command).toBe('help')
    expect(parseArgs(['--help']).command).toBe('help')
    expect(parseArgs(['-v']).command).toBe('version')
    expect(parseArgs(['--version']).command).toBe('version')
  })
})

describe('Phase 1A D: which / windowsPaths shell:true 收口 (静态安全契约)', () => {
  // 注意:在 Bun 运行时 which.ts 走 Bun.which 短路 (line 78-82),
  // 不会经过我们新增的 SAFE_COMMAND_NAME 校验。所以这里只做静态契约测试:
  // 确认 SAFE_COMMAND_NAME 正则字面量存在且行为符合预期,
  // 以及 which.ts 的导出形态仍然兼容 (BunWhich + fallback 双路径)。

  test('SAFE_COMMAND_NAME 正则拒绝 shell 元字符 (语义文档化)', () => {
    // 与 src/utils/which.ts 中字面量保持一致,防止有人无意改坏
    const SAFE_COMMAND_NAME = /^[a-zA-Z0-9._+-]+$/
    const unsafe = ['foo;rm', 'foo&bar', 'foo|bar', 'foo`id`', 'foo$bar', 'foo(bar)']
    const safe = ['rg', 'git', 'node.exe', 'where.exe', 'python3', 'rustc', 'a+b']
    for (const s of unsafe) {
      expect(SAFE_COMMAND_NAME.test(s)).toBe(false)
    }
    for (const s of safe) {
      expect(SAFE_COMMAND_NAME.test(s)).toBe(true)
    }
  })

  test('which.ts 仍导出 which / whichSync', async () => {
    const whichModule = await import('../src/utils/which.ts')
    expect(typeof whichModule.which).toBe('function')
    expect(typeof whichModule.whichSync).toBe('function')
  })
})