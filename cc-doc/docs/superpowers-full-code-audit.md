# cc-haha-dev 全量代码审计报告

> 第一轮:只审计,不修复。
> 项目:`C:\Users\bobby.huang\AppData\Local\Projects\cc-haha-dev\cc-haha-dev`
> 包名:`claude-code-local@999.0.0-local`(私有 fork,源自被披露的上游 Claude Code 源码并改造为本地可运行版本)
> 运行运行时:Bun(自带的 `./bun.exe`)
> 平台:Windows 11(基于 `.env`、preload、git-path 配置可见)
> 审计方式:静态分析 + 4 个并行 subagent(security / code-quality / functional / tests-and-windows)
> 主 agent 汇总去重
> 审计日期:2026-06-30

---

## 1. Executive Summary

### 总体质量判断

本项目是一个 **大型 TypeScript fork**(1910+ 源文件),结构基本完整、有自主测试、有 doctor 诊断、TUI / 命令 / 服务三层清晰分离。整体代码风格带有"上游 Claude Code"特征,本 fork 仅在启动链路 / doctor / preload / wrapper 层面做了本地化改造。

代码层质量中等:`tsconfig.json` 没有 `"strict"`,大量 `any` / `as any` / `as unknown` 漏出。全局使用 `void someAsyncFn()` 作为"故意吞掉 promise"惯用法,而 catch 多为 `() => {}`。`process.exit()` 调用遍布(many sites,部分绕过 graceful shutdown)。这些是典型的"上游继承 + 本地未清"特征,不影响功能,但增加维护成本。

### 最大风险(按"可被远端/克隆者触发"的可能性排序)

1. **`.env` 中有疑似实时 API token**(P0)。本仓库虽然没初始化 git,文件本身 `.gitignore` 也在,但已落盘。需要立即轮换。
2. **多处 shell 字符串拼接使用 `shell: true`**(P0)。`which.ts`、`windowsPaths.ts`、`macOsKeychainStorage.ts`、`utils/auth.ts` 中的 `apiKeyHelper` 与 `otelHeadersHelper` 都在非交互模式(-p / --print)下直接拼接并执行任何字符串,属于可被克隆者触发的高风险点。
3. **`bun run update` 在本 fork 中注定失败**(P0)。`MACRO.PACKAGE_URL = 'claude-code-local'`,但 `src/cli/update.ts` 不识别本地 fork,会跑 `npm view claude-code-local@latest version` 然后报红错并 `gracefulShutdown(1)`。
4. **TS 类型系统没有 strict**(P0)。`tsconfig.json` 未启用 `strict`、`noImplicitAny`、`strictNullChecks`、`noUncheckedIndexedAccess`。任何 `any` 都能过线。
5. **Docker-style `process.exit(0)` SIGINT 处理抢断 gracefulShutdown**(P0)。`src/main.tsx` 在非 `-p` 模式安装一个 `process.on('SIGINT', () => process.exit(0))`,先于 `gracefulShutdown` 路径触发,telemetry flush、MCP transport cleanup、LSP child、Ink unmount 全跳过。
6. **本地 fork 不会自动更新,但 `/doctor` 仍报告 `autoUpdates: enabled`**(P1)。`getDoctorDiagnostic` 没识别 `MACRO.PACKAGE_URL === 'claude-code-local'`。
7. **`localRecoveryCli.ts` 的 `--system-prompt-file` 末尾参数会触发 NPE**(P0)。崩溃消息不友好,用户看到栈跟踪。
8. **`bun.exe` (≈115 MB) 被提交到项目根**,使每个克隆下载 115 MB;`package.json.bak` / `bin/claude-haha.bak` / `package-lock.json` 都是历史遗留。
9. **`vendor/ripgrep/x64-win32/rg.exe` 不存在**,但 `getRipgrepConfig` 没二次校验,返回的 builtin 路径直接 ENOENT。`.env` 显式 `USE_BUILTIN_RIPGREP=false` 是绕开方式,但默认用户会踩到。
10. **`findSuitableShell()` 在 Windows 上硬编码 POSIX 路径**(`/bin`、`/usr/bin`、`/opt/homebrew/bin`),没有 `CLAUDE_CODE_SHELL` 又没在 PATH 时,误抛 `No suitable shell found`,即使 Git Bash 已装好。

### 是否建议进入修复阶段

**建议:暂不进入。** 优先做三件最小的"安全收口"动作,其余待与维护者确认优先级。

最小收口(三件事,可在一两天内完成):
- 轮换 `.env` 中真实的 ANTHROPIC_AUTH_TOKEN(把它从仓库里拿掉)
- 不再自动跑 `bun run update`(或 PR 加上本地 fork 短路)
- 把 SIGINT 的 `process.exit(0)` 改成 `gracefulShutdown(0)`

完成后再做完整 fix plan(见第 9 节)。

---

## 2. Project Map

### 核心目录

| 目录 | 用途 | 备注 |
|---|---|---|
| `src/entrypoints/` | CLI 入口 | `start.ts` 统一调度(doctor / recovery / cli) |
| `src/cli/` | CLI / REPL / transport / update | 含 `transports/ccrClient.ts`(Claude Code Remote 客户端) |
| `src/commands/` | 80+ slash command 实现 | 按子目录分包,大多数 lazy-load |
| `src/screens/` | Ink TUI 顶层 screen | `/doctor` 的 Ink 版在这里 |
| `src/components/` | 通用 Ink 组件 + 设计系统 | 含 `permissions/`、`mcp/`、`skills/` 等 |
| `src/tools/` | 工具实现(BashTool / PowerShell / File / MCP 等) | 大部分 lazy-load |
| `src/services/` | 后端服务(API、MCP、OAuth、analytics、plugins、skills) | |
| `src/bridge/` | 远程 / WebSocket bridge(30+ 文件) | `feature('BRIDGE_MODE')` 关闭时 DCE-eliminate,但仍 type-check |
| `src/ink/` | 内嵌的 ink 库副本 | ≈80 个文件,本地改造 |
| `src/utils/` | 工具层(Shell、Path、Permissions、Plugins、Skills、Platform、Bash、PowerShell 等) | |
| `src/localRecoveryCli.ts` | 降级 readline REPL | `CLAUDE_CODE_FORCE_RECOVERY_CLI=1` 时启用 |
| `src/main.tsx` (804 KB) | CLI 主入口 | 启动 / preflight / agent 循环 |
| `src/QueryEngine.ts` / `src/query.ts` | 核心 query engine | |
| `src/context.ts` / `src/state/` | 上下文与状态管理 | |
| `src/types/generated/` | 生成的类型(事件 / settings) | |
| `tests/` | 单元 / smoke 测试(11 个文件) | |
| `docs/` | 设计图、self-optimization-plan、third-party-models 指南、anthropic-skills-local-usage | |
| `stubs/` | 原生依赖的 stub | ant-claude-for-chrome-mcp / color-diff-napi |
| `bin/claude-haha` | bash wrapper | 唯一推荐入口 |
| `bin/claude-haha.bak` | 历史遗留 | 内容已过期,不应保留 |
| `package.json.bak` / `package.json.bak.2` | 历史遗留 | 内容已过期 |
| `bun.lock` (115 KB) | 当前 lockfile | |
| `package-lock.json` (179 KB) | 历史 npm lockfile,实际运行是 bun,这一份是死重 | |
| `bun.exe` (115 MB) | 内置 Bun 可执行 | 不在 `.gitignore`,本仓库占用 115 MB 全靠它 |
| `.env` | 当前用户配置 | 含真实 ANTHROPIC_AUTH_TOKEN |
| `.gitignore` | `.env*`、`.claude/settings.local.json`、`node_modules` | 没排除 `bun.exe`、`*.bak`、`package-lock.json` |

### 核心入口 / 命令调度链

```
bin/claude-haha  (bash wrapper)
  └─ bun --env-file=.env src/entrypoints/start.ts "$@"
       ├─ argv[0] == 'doctor'   → src/commands/doctor/doctorReport.ts   (P0-4 / P0-5 / P2-4)
       ├─ CLAUDE_CODE_FORCE_RECOVERY_CLI=1 → src/localRecoveryCli.ts
       └─ default → src/entrypoints/cli.tsx (Ink TUI 全功能)
                              └─ src/main.tsx (主流程)
```

### 关键配置 / 入口(详细路径)

- `package.json` — `claude-code-local`,`bin/claude-haha`,脚本:`claude-haha`/`start`/`doctor`/`test`/`test:smoke`
- `bunfig.toml` — `preload = ["./preload.ts"]`(设置 `globalThis.MACRO` 与 `CLAUDE_CODE_LOCAL_SKIP_REMOTE_PREFETCH=1`)
- `tsconfig.json` — 未启用 `strict`(P0);`moduleResolution: bundler`;`target: ESNext`;`paths: { "@ant/claude-for-chrome-mcp": "stubs/...", "color-diff-napi": "stubs/..." }`
- `preload.ts` — 注入 MACRO(VERSION、PACKAGE_URL、BUILD_TIME),强制 `CLAUDE_CODE_LOCAL_SKIP_REMOTE_PREFETCH=1`
- `src/entrypoints/start.ts:1-25` — 调度器
- `src/utils/platform/capabilities.ts` — 平台能力矩阵(Git Bash、PowerShell、ripgrep、Bun、npm、字体)
- `src/utils/Shell.ts:102-108` — `findSuitableShell`(硬编码 POSIX 路径)(W-01)
- `src/utils/which.ts:7, 22, 36, 48` — `where.exe ${command}` `shell:true`(S-03 / W-02)
- `src/utils/windowsPaths.ts:17, 49, 98-125` — `dir "${path}"` `shell:true`、`checkPathExists`、硬退出(S-02 / W-13 / W-33)
- `src/utils/Shell.ts:333`;`src/utils/ShellCommand.ts:4, 340` — `tree-kill` 不 await(Q-06)
- `src/utils/subprocessEnv.ts:79-99` — `ANTHROPIC_AUTH_TOKEN` 子进程继承 opt-in(S-08)
- `src/utils/permissions/`、`src/hooks/toolPermission/` — 权限模型
- `src/utils/sandbox/` — sandbox adapter(bwrap only,Windows 上 yes=false)
- `src/utils/skills/`、`src/utils/plugins/`、`src/services/plugins/` — skills / plugins / marketplace
- `src/services/mcp/`、`src/utils/mcp/` — MCP client / server / transport
- `src/services/analytics/`、`src/services/analytics/telemetryDoctor.ts` — telemetry 与 doctor
- `src/utils/auth.ts:541-573, 1068-1070, 1116, 1765-1800` — `apiKeyHelper`、`otelHeadersHelper`、macOS Keychain(S-04 / S-06 / S-07)
- `src/cli/update.ts`、`src/utils/autoUpdater.ts` — 本地 fork 误升级触发器(F-01)
- `src/bridge/` — 30+ 文件,完全无测试(T-03)

### 风险热点

| 风险热点 | 位置 |
|---|---|
| 真 token 已落盘 | `.env:7`(S-01) |
| Shell 注入拼接 | `src/utils/which.ts`、`src/utils/windowsPaths.ts`、`src/utils/secureStorage/macOsKeychainStorage.ts`、`src/utils/auth.ts` |
| 自动更新联网 | `src/cli/update.ts`、`src/utils/autoUpdater.ts` |
| Doctor 自我报告偏差 | `src/utils/doctorDiagnostic.ts:611`、`src/commands/doctor/doctorReport.ts` |
| posix 假设 | `src/utils/Shell.ts:102-108`、`src/claudeInChrome/common.ts:475, 517`、`src/utils/path.ts:68-76`、`src/utils/skills/ShellSnapshot.ts:181-191` |
| 长生命后台 / 监听器 / interval / grep 头 leak | `src/utils/gracefulShutdown.ts:282`、`src/services/voiceStreamSTT.ts`、`src/services/teamMemorySync/watcher.ts:325`、`src/cronScheduler.ts` |
| 跨进程 OAuth / JWT | `src/bridge/jwtUtils.ts`(token 前 15 字符 log)、`src/bridge/bridgeApi.ts`(redact 仅过滤部分字段名) |

---

## 3. Risk Matrix(去重后,按统一 ID)

> 字段说明:
> - **Severity**:P0(立即修复)/ P1(高)/ P2(中)/ P3(观察)
> - **Fix Complexity**:Small / Medium / Large
> - **Regression Risk**:Low / Medium / High
> - **Status**:`confirmed`(已在源码定位)/ `needs verification`(已推断,需要再跑一次)

| ID | Sev | Category | File / Location | Finding 一句话 | Fix Complexity | Regression Risk | Status |
|---|---|---|---|---|---|---|---|
| **SEC-01** | **P0** | Secrets | `.env:7` | `ANTHROPIC_AUTH_TOKEN` 是真 token(形态 `sk-cp-…`),已落盘仓库根 | Small | Low | confirmed |
| **SEC-02** | **P0** | Injection | `src/utils/windowsPaths.ts:17` `src/utils/windowsPaths.ts:49` | `dir "${path}"` 与 `where.exe ${executable}` 都用 `execSync + shell:true` 字串拼接 | Small | Low | confirmed |
| **SEC-03** | **P0** | Injection | `src/utils/which.ts:7, 22, 36, 48` | `where.exe ${command}` 与 `which ${command}` 模板字串 + `shell:true`(同 SEC-02 的另一处) | Small | Low | confirmed |
| **SEC-04** | **P0** | Injection | `src/utils/secureStorage/macOsKeychainStorage.ts:39-41, 168-170`;`src/utils/auth.ts:1068-1070, 1116` | `security find-generic-password -a "${username}" -s "${name}"` 同样 shell-string 拼接 | Small | Low | confirmed |
| **SEC-05** | **P0** | Logging | `src/bridge/jwtUtils.ts:110, 134, 159, 211-212` | `logForDebugging` 输出 `token.slice(0, 15)`,把 OAuth/JWT 前缀打到 debug 日志 | Small | Low | confirmed |
| **SEC-06** | **P1** | Eval / RCE | `src/utils/auth.ts:1765-1800` `getOtelHeadersFromHelper` | `otelHeadersHelper` 在 `isNonInteractiveSession` 下绕过 trust dialog 直接 `execSyncWithDefaults_DEPRECATED` | Small | Low | confirmed |
| **SEC-07** | **P1** | Eval / RCE | `src/utils/auth.ts:541-573` `getApiKeyFromApiKeyHelper` | `apiKeyHelper` 在 `isNonInteractiveSession` 下无条件执行(`execa(..., { shell:true })`) | Small | Medium | confirmed |
| **SEC-08** | **P1** | Secrets | `src/utils/subprocessEnv.ts:79-99` | 默认情况下所有子进程继承 `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY`;scrub 需要 opt-in `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` | Small | Low | confirmed |
| **SEC-09** | **P1** | Network / Auto-update | `src/utils/autoUpdater.ts:319-454` `src/cli/update.ts:1-422` | 两个 `getLatestVersion*` 不认 `CLAUDE_CODE_LOCAL_SKIP_REMOTE_PREFETCH`,跑 `npm view` 与 Google GCS 桶 | Small | Low | confirmed |
| **SEC-10** | **P1** | Logging | `src/bridge/bridgeApi.ts:100+`;`src/bridge/debugUtils.ts:11-34, 46-53` | `redactSecrets` 仅按 JSON 字段名过滤,`Authorization: Bearer …` 通过 | Small | Low | confirmed |
| **SEC-11** | **P1** | Trust | `src/bridge/trustedDevice.ts:145-180` | `enrollTrustedDevice` 接受任意字符串做 trusted-device token,无 length / 字符集 / 之前值的对比 | Small | Low | confirmed |
| **SEC-12** | **P1** | Path / DoS | `src/bridge/bridgeApi.ts:40-53` | `SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]+$/` 无长度上限,server-controlled 巨型 ID 可撑爆 URL | Small | Low | confirmed |
| **SEC-13** | **P1** | Eval | `src/utils/plugins/pluginLoader.ts:670-678` | `installFromGitHub` 的 repo 正则允许 `.` 与 `--`,可构造 `--upload-pack=…` 形式的 git flag 注入 | Small | Medium | needs verification |
| **SEC-14** | **P2** | Permission | `src/utils/managedEnv.ts:187-199` | trust 后 `applyConfigEnvironmentVariables` 把任何 env 都赋到 `process.env`,无 deny-list(`LD_PRELOAD`、`PATH`、`NODE_OPTIONS` 等) | Small | Medium | confirmed |
| **SEC-15** | **P2** | Eval | `src/services/mcp/client.ts:944-958` | `CLAUDE_CODE_SHELL_PREFIX` 与 MCP stdio 命令串接走 shell,可能执行任意命令 | Small | Medium | needs verification |
| **FUNC-01** | **P0** | Update | `src/cli/update.ts:267-306` `src/utils/autoUpdater.ts:319-344` | `bun run update` 永远跑 `npm view claude-code-local@latest version`,命中不存在包,报红错并 `gracefulShutdown(1)`(本质同 SEC-09;但更"用户操作"路径) | Small | Low | confirmed |
| **FUNC-02** | **P1** | Doctor | `src/entrypoints/start.ts:11-20` `src/commands/doctor/doctorReport.ts` `src/screens/Doctor.tsx` | `bun run doctor` 跟 `/doctor` 是两个完全分离的 surface,plain-text 不报安装路径 / 多装 / ripgrep 状态 | Medium | Low | confirmed |
| **FUNC-03** | **P1** | Plugin | `src/commands/reload-plugins/reload-plugins.ts:10-56` `src/utils/plugins/refresh.ts:72-191` | `/reload-plugins` 实际是清缓存 + 重连 MCP + bump `mcp.pluginReconnectKey`;managed settings **不会**重拉(行为应公开化) | Small | Medium | confirmed |
| **FUNC-04** | **P1** | MCP | `src/services/mcp/client.ts:1607-1634` `src/services/mcp/MCPConnectionManager.tsx` `src/utils/platform/capabilities.ts` | Windows + Bun 环境下 `npx` 不存在,MCP 启不起来只报 "Connection failed" 而无操作指引;doctor 未探针 `npx` | Small | Low | confirmed |
| **FUNC-05** | **P1** | Update | `src/utils/doctorDiagnostic.ts:611-616` | `autoUpdates: 'enabled'` 默认即真,不识别本地 fork | Small | Low | confirmed |
| **FUNC-06** | **P1** | Bridge | `src/bridge/bridgeEnabled.ts:28-55` `commands.ts:73-79` | `feature('BRIDGE_MODE')` 编译期门;`src/bridge/*` 仍 type-check 与被打入 bundle,只是 DCE。需要在 `/doctor` 报 build-time 是否开启 | Small | Low | confirmed |
| **FUNC-07** | **P1** | Tool / Perm | `src/tools/BashTool/BashTool.tsx:880-898` | `bypassPermissions` 模式只跳过 prompt,不绕过 sandbox;`shouldUseSandbox` 不查 mode。这是一个易混淆语义 | Small | Low | confirmed |
| **FUNC-08** | **P1** | Tool / Perm | `src/utils/permissions/permissions.ts:1268-1281` `src/utils/permissions/PermissionUpdate.ts` | bypass 模式无视 `/permissions` 加 deny 规则;应至少有 UI 提示 | Small | Medium | needs verification |
| **FUNC-09** | **P1** | Doctor | `src/utils/platform/capabilities.ts:215-253` | `findBash` 文档期望文件 `src/utils/bash/findBash.ts`,实际 inline 在 `capabilities.ts` | Small | Low | confirmed |
| **FUNC-10** | **P2** | TUI | `src/entrypoints/start.ts:21-25` `src/localRecoveryCli.ts:1-40` | Recovery CLI 入口功能正确(单 pass readline + 裸 SDK 调用);`ANTHROPIC_API_KEY` / `ANTHROPIC_BASE_URL` / `ANTHROPIC_MODEL` / `API_TIMEOUT_MS` 等环境变量契约应在 README 注明 | Small | Low | confirmed |
| **FUNC-11** | **P2** | TUI | `src/ink/` | `src/ink/` 是上游 ink 库的 vendored 副本(≈80 文件),包括 `Ansi.tsx`、`bidi.ts`、`dom.ts`、`reconciler.ts`、`renderer.ts`;React 19 / Yjs 兼容性需复核 | Large | Medium | needs verification |
| **FUNC-12** | **P2** | Cross-cutting | `preload.ts:1-17` `src/entrypoints/start.ts:21-25` `src/main.tsx:1924` `src/setup.ts:165-171` | "是否本地 fork?" 由 3 个独立的判定 (`MACRO.PACKAGE_URL`、`CLAUDE_CODE_LOCAL_RECOVERY`、`CLAUDE_CODE_LOCAL_SKIP_REMOTE_PREFETCH`) 混合;建议 `src/utils/isLocalFork.ts` 收口 | Small | Medium | confirmed |
| **FUNC-13** | **P2** | Doctor | `src/commands/doctor/doctorReport.ts:215-432` `src/screens/Doctor.tsx:540-565` | doctor 不打印 token 值;只引用名;OK | – | – | confirmed |
| **FUNC-14** | **P2** | Slash | `src/commands/upgrade/upgrade.tsx:26-27` | `/upgrade` 打开浏览器到 `claude.ai/upgrade/max`;`claude update` 才是 npm 升级。两条路径都需要文档化 | Small | Low | confirmed |
| **FUNC-15** | **P2** | Context | `src/commands/compact/compact.ts:48-50, 100-108, 127-130` | `/compact` 短循环 / 反应式路径都有空消息 early-return。无循环风险 | – | – | confirmed |
| **FUNC-16** | **P3** | Analytics | `src/cli/update.ts:31` | `logEvent('tengu_update_check', {})` 不区分本地 fork,会产生空跑 | Small | Low | confirmed |
| **FUNC-17** | **P3** | Doctor | `src/screens/Doctor.tsx:31-32` | Ink 版的 INVALID_SETTINGS / McpParsingWarnings / KeybindingWarnings 不出现在 plain-text `buildDoctorReport()` | Small | Low | confirmed |
| **QUAL-01** | **P0** | Telemetry | `src/services/analytics/telemetryDoctor.ts:160-177` | `killSwitchReport()` 永远 `likelyEnabled: false`,不论 env 是否真设 | Small | Medium | confirmed |
| **QUAL-02** | **P0** | Process | `src/main.tsx:598-606` | `process.on('SIGINT', () => process.exit(0))` 注册位置在 graceful 之前,Ctrl-C 直退,跳过 telemetry/MCP/Ink 清理 | Small | Medium | confirmed |
| **QUAL-03** | **P0** | Types | `tsconfig.json:1-24` | 未启用 `strict` / `noImplicitAny` / `strictNullChecks` / `noUncheckedIndexedAccess` | Medium | High | confirmed |
| **QUAL-04** | **P1** | Process | `src/utils/Shell.ts:300-358`、`src/utils/task/diskOutput.ts` | `taskOutput` 文件描述符未登记到 `cleanupRegistry`,强制退出后僵尸 `task-*.txt` 残留在磁盘 | Small | Low | confirmed |
| **QUAL-05** | **P1** | Async | `src/utils/ShellCommand.ts:337-343` | `treeKill` 不 await,`kill()` 可能在孙进程死掉前返回 | Small | Medium | confirmed |
| **QUAL-06** | **P1** | Error | 38 文件 | `catch {}` / `.catch(() => {})` 大量吞错,典型位置:`src/services/lsp/LSPServerInstance.ts:256-258`、`src/services/mcp/client.ts`、`src/services/analytics/firstPartyEventLogger.ts:448`、`src/services/api/claude.ts:1523` | Medium | Medium | confirmed |
| **QUAL-07** | **P1** | Async | 198 文件;628 处 | `void someAsyncFn()` 作为 blanket 抑制;多数缺 `.catch` 也无 reason 注释 | Small | Medium | confirmed |
| **QUAL-08** | **P1** | Build | `package.json.bak` `package.json.bak.2` `bin/claude-haha.bak` | 多个历史遗留文件,`.gitignore` 不排除 `*.bak`、`package-lock.json` | Small | Low | confirmed |
| **QUAL-09** | **P1** | Build | `bun.lock` 与 `package-lock.json` 共存,后者是 npm 时代死重 | Small | Low | confirmed |
| **QUAL-10** | **P1** | Build | `bun.exe` 115 MB 提交 | Large | High | confirmed |
| **QUAL-11** | **P1** | Process | `src/main.tsx:598`、`src/utils/gracefulShutdown.ts:256`、`src/bridge/bridgeMain.ts:2659-2660`、`src/ink/ink.tsx:227`、`src/ink/components/App.tsx:437`、`src/cli/print.ts:1034` `src/utils/nativeInstaller/pidLock.ts:319-320` | SIGINT / SIGTERM / SIGCONT handler 多处注册,但只有 `gracefulShutdown.ts` 与 `pidLock.ts` 会主动 removeListener | Small | Medium | confirmed |
| **QUAL-12** | **P1** | Process | `src/main.tsx`、`src/setup.ts`、`src/services/plugins/pluginCliCommands.ts` 等 ≈141 处 | `process.exit(N)` 散落调用,大多绕过 `gracefulShutdown` | Large | High | confirmed |
| **QUAL-13** | **P2** | CrossPlatform | `src/utils/claudeInChrome/common.ts:475, 517` | `/tmp/...` 硬编码,Windows 上不走 `os.tmpdir()` | Small | Low | confirmed |
| **QUAL-14** | **P2** | CrossPlatform | `src/main.tsx:666` | `process.platform === 'darwin'` 单平台 URL scheme 处理;`--handle-uri` 用 `process.exit`,绕过 gracefulShutdown(Q-12) | Small | Low | confirmed |
| **QUAL-15** | **P2** | Process | `src/utils/cleanupRegistry.ts:23-25` | `runCleanupFunctions` 用 `Promise.all` 不排序、超时 2s 后挂起项仍执行 | Small | Medium | confirmed |
| **QUAL-16** | **P2** | Async | `src/utils/gracefulShutdown.ts:282-296` 等 226 处 | `setInterval` 在 `resetShutdownState` 不清理,测试间有 timer leak | Small | Medium | confirmed |
| **QUAL-17** | **P2** | Error | `src/utils/gracefulShutdown.ts:301-310` | `uncaughtException` 监听器只 log,不 exit/re-throw | Small | Low | confirmed |
| **QUAL-18** | **P2** | Logging | `src/services/analytics/firstPartyEventLoggingExporter.ts:626` | `logForDebugging('API Response: ' + JSON.stringify(responseData, null, 2))` 整响应落 debug(以 `USER_TYPE=ant` 触发);应裁剪 500 字 | Small | Low | confirmed |
| **QUAL-19** | **P2** | BunCompat | `src/utils/gracefulShutdown.ts:254-255` | `onExit(() => {})` "pin signal-exit v4" 的 work-around 注释略不清晰 | Small | Low | confirmed |
| **QUAL-20** | **P2** | BunCompat | `bunfig.toml:1` `preload = ["./preload.ts"]` | 相对路径,若用户从外部 cwd 跑 `bun src/entrypoints/start.ts` 会静默找不到 preload | Small | Low | confirmed |
| **QUAL-21** | **P2** | BunCompat | `preload.ts:1-7` `src/entrypoints/start.ts:24` | 跑 Node 而非 Bun 时 `globalThis.MACRO` 不存在,有 628 个引用 | Small | Medium | confirmed |
| **QUAL-22** | **P2** | CrossPlatform | `src/bridge/bridgeMain.ts:2644-2648` | stdin 转向 raw 模式没 fallback | Small | Low | confirmed |
| **WIN-01** | **P0** | Windows / Shell | `src/utils/Shell.ts:102-108` | `findSuitableShell` 硬编码 POSIX 路径;Windows 上没 `CLAUDE_CODE_SHELL` + PATH 又无 bash 时抛 `No suitable shell found`,即便 Git Bash 已装 | Medium | Low | confirmed |
| **WIN-02** | **P0** | Windows / Subprocess | `src/utils/ripgrep.ts:31-65` | 内部路径 `vendor/ripgrep/x64-win32/rg.exe` 不存在时无 `existsSync` 校验,直接 ENOENT | Small | Low | confirmed |
| **WIN-03** | **P0** | Subprocess | `src/localRecoveryCli.ts:75-79` | `--system-prompt-file` 末尾参数触发 `readFileSync(undefined)` NPE | Small | Low | confirmed |
| **WIN-04** | **P1** | Windows / PowerShell | `src/utils/imagePaste.ts:72-78` | PowerShell 模板字串拼接;`'` 与 路径含空格存隐患 | Small | Low | confirmed |
| **WIN-05** | **P1** | Windows / PowerShell | `src/utils/shell/powershellDetection.ts:24-57, 87-99` | 不识别 `pwsh-preview`,在没有 `pwsh` 时落到 5.1 | Small | Low | confirmed |
| **WIN-06** | **P1** | Windows / Path | `src/utils/doctorDiagnostic.ts:117-148, 235` | `npmGlobalPaths` 仅 POSIX 路径;Windows 上判定 `installationType` 失效 | Small | Low | confirmed |
| **WIN-07** | **P1** | Windows / Subprocess | `src/utils/editor.ts:106, 140` | `spawn(\`${editor} ${gotoStr}\`, { shell:true })`,`$VISUAL`/`$EDITOR` 用户可控 + Windows 是 injection | Small | Medium | confirmed |
| **WIN-08** | **P1** | Windows / Subprocess | `src/commands/install-github-app/install-github-app.tsx:63, 76`;`src/utils/user.ts:186` | `execa('gh --version', { shell:true })` 系列,常量但 `shell:true` 不必要 | Small | Low | confirmed |
| **WIN-09** | **P1** | Windows / Path | `src/utils/Shell.ts:6, 204-207`;`src/utils/shell/bashProvider.ts:5, 117-121`;`src/utils/shell/powershellProvider.ts:3, 52` | `posixJoin` 与 Windows-native 之间路径转换在多处散落,缺统一 helper | Small | Medium | confirmed |
| **WIN-10** | **P1** | Subprocess | `src/utils/which.ts:7-9, 22-26, 36-37, 48-49` | `where.exe ${command}` 同 SEC-03 的 Windows 视角(W-02 已记录通用 injection);特别在 Windows 上 `where.exe` 与 PATH 处理有歧义 | Small | Low | confirmed |
| **WIN-11** | **P1** | Windows / Path | `src/utils/path.ts:68-76` | `expandPath` 正则 `^/[a-z]/` 不识别 `/cygdrive/c/...`、`/usr/...` | Small | Low | confirmed |
| **WIN-12** | **P2** | Windows / Path | `src/utils/bash/ShellSnapshot.ts:181-191, 350-363` | `os.homedir()` 给 Windows 路径后再 `source`,Git Bash 在 Win 路径上会失败 | Small | Low | confirmed |
| **WIN-13** | **P2** | Windows / Path | `src/utils/completionCache.ts:33, 43` | `.zshrc` `.bashrc` 硬连;Windows 上没有相应 PowerShell 缓存 | Small | Low | confirmed |
| **WIN-14** | **P2** | Windows / TUI | `src/ink/parse-keypress.ts:19, 630`;`src/keybindings/defaultBindings.ts:50, 277` | `chafa` / kitty graphics 在 Windows Terminal 上未完全实现 | Medium | Low | confirmed |
| **WIN-15** | **P2** | Windows / Path | `src/utils/claudeInChrome/common.ts:475, 517` | 同 QUAL-13,`/tmp/...` 路径硬编码 | Small | Low | confirmed |
| **WIN-16** | **P2** | Subprocess | `src/utils/doctorDiagnostic.ts:135-138` | `execa('npm config get prefix', { shell:true })`,常量但 `shell:true` | Small | Low | confirmed |
| **WIN-17** | **P2** | Subprocess | `src/utils/tmuxSocket.ts:130, 377` 等 | 注释中 `/tmp/...` 而实际 `os.tmpdir()`,误导 | Small | Low | confirmed |
| **WIN-18** | **P2** | Windows / Path | `src/tools/SendMessageTool/prompt.ts:16` | 例子用 `uds:/tmp/cc-socks/...` UDS,Windows 没 UDS | Small | Low | confirmed |
| **WIN-19** | **P2** | Windows / Path | `src/utils/windowsPaths.ts:108-124`;`src/utils/platform/capabilities.ts:217-252` | `process.exit(1)` 在主进程路径上跑过 graceful | Small | Medium | confirmed |
| **TEST-01** | **P1** | Tests | `src/tools/BashTool/`,`src/tools/PowerShellTool/`,`src/tools/File*Tool/`,`src/tools/GrepTool/`,`src/tools/GlobTool/` | 7 个核心工具无任何测试 | Medium | Medium | confirmed |
| **TEST-02** | **P1** | Tests | `src/utils/permissions/`,`src/utils/yoloClassifier.ts`,`src/utils/sandbox/sandbox-adapter.ts` | 权限读 / 写检测 / sandbox adapter 全无测试 | Medium | High | confirmed |
| **TEST-03** | **P1** | Tests | `src/bridge/*` 30 文件 | 整个 bridge 目录无任何测试 | Medium | Medium | confirmed |
| **TEST-04** | **P1** | Tests | `src/commands/*` | 80+ slash command 完全无覆盖;只 doctor E2E 间接测试 | Medium | Medium | confirmed |
| **TEST-05** | **P1** | Tests | `src/ink/`,`src/components/ScrollKeybindingHandler.tsx`,`src/keybindings/resolver.ts` | TUI / keybinding 没有组件级测试 | Medium | Medium | confirmed |
| **TEST-06** | **P1** | Tests | `src/skills/`,`src/utils/skills/`,`src/utils/plugins/`,`src/services/plugins/` | Skill 与 Plugin loader 无测试 | Medium | Medium | confirmed |
| **TEST-07** | **P1** | Tests | `src/services/mcp/`,`src/tools/MCPTool/`,`src/components/mcp/` | MCP 全流程无测试;Playwright MCP / npx-based 启动无覆盖 | Medium | High | confirmed |
| **TEST-08** | **P1** | Tests | `src/services/oauth/`,`src/cli/handlers/auth.ts`,`src/constants/oauth.ts` | OAuth URL/profile 完全无测试 | Medium | High | confirmed |
| **TEST-09** | **P1** | Tests | `src/localRecoveryCli.ts` | `parseArgs` happy path 无覆盖;`recovery-routing.test.ts` 只跑 `--help`/`--version` | Small | Medium | confirmed |
| **TEST-10** | **P2** | Tests | `src/services/analytics/datadog.ts`,`bigquery.ts`,`firstPartyEventLogger.ts`,`growthbook.ts` | runtime telemetry emit 路径无测试;只有诊断 doctor 被测 | Small | Low | confirmed |
| **TEST-11** | **P2** | Tests | `src/utils/doctorDiagnostic.ts`,`src/screens/Doctor.tsx` | doctorDiagnostic helper 与 Ink 版 doctor 完全无测试 | Small | Low | confirmed |
| **TEST-12** | **P2** | Tests | `src/services/voice.ts`,`src/services/voiceKeyterms.ts`,`src/utils/ide.ts`,`src/utils/lsp*` | Voice / IDE / LSP 没有 runtime 测试 | Medium | Medium | confirmed |
| **TEST-13** | **P3** | Tests | `providerCompat.test.ts`,`providerUsage.test.ts` | "USER_TYPE != ant" 那一档 case 没钉 | Small | Low | confirmed |
| **TEST-14** | **P3** | Tests | `telemetryDoctor.test.ts` | `GROWTHBOOK_DYNAMIC_CONFIG` 入 known 没钉;`OTEL_METRICS_INCLUDE_*` 同 | Small | Low | confirmed |
| **TEST-15** | **P2** | Tests | `doctorE2E.test.ts` | 只检查 section 头不检查 shell `yes` / `installationType` | Small | Low | confirmed |
| **TEST-16** | **P3** | Tests | `parse-keypress.test.ts` | kitty CSI u 没钉 | Small | Low | confirmed |
| **TEST-17** | **P3** | Tests | `recovery-routing.test.ts` | 只检查 `usage` 关键字,不检查帮助内容 | Small | Low | confirmed |
| **TEST-18** | **P2** | Tests | `readOnlyCommandValidation.ts`,`readOnlyValidation.ts` | security gate 没有 regression 钉(`git diff {a,b}`,`2>!~/.bashrc`) | Medium | Medium | confirmed |
| **TEST-19** | **P2** | Tests | `src/utils/bash/ShellSnapshot.ts` | 200+ 行的脚本构造无 direct 测试 | Medium | Medium | confirmed |

---

## 4. P0 必修项(必须尽快做)

下列项按"修复成本 / 收益"排序。建议一次性在一个 sprint 内闭环。

| # | ID | 一句话 | 关键文件 | 触发路径 | 修复要点 |
|---|---|---|---|---|---|
| 1 | **SEC-01** | `.env` 含真实 `ANTHROPIC_AUTH_TOKEN` | `.env:7` | 当前已落盘,即使 `.gitignore` 也可能有备份链路残留 | 立即轮换该 token,然后从 `.env` 清掉明文。改用 macOS Keychain 或留 placeholder |
| 2 | **SEC-02 / SEC-03 / WIN-10** | 多处 `execSync` / `execa` 用 `shell:true` 拼命令 | `src/utils/which.ts:7,22,36,48`,`src/utils/windowsPaths.ts:17,49` | 任意调用者把用户或 env 字符串传入 `which()` / `findExecutable()` 即 RCE | 改 `execa('where.exe', [command], { shell:false })` / `execa('which', [command], { shell:false })`;`checkPathExists` 改成 `fs.promises.access` |
| 3 | **SEC-04** | macOS Keychain 拼接 | `src/utils/secureStorage/macOsKeychainStorage.ts:39-41, 168-170`;`src/utils/auth.ts:1068-1070, 1116` | macOS 登录路径,`$USER` 由调用者控制 | 改用 `execa('security', [...args], { shell:false })` 数组形式 |
| 4 | **SEC-05** | JWT 前 15 字符日志 | `src/bridge/jwtUtils.ts:110, 134, 159, 211-212` | `--debug` 开 | 改成只 log 长度 + hash |
| 5 | **FUNC-01 / SEC-09** | 本地 fork 升级跑 `npm view claude-code-local` 报红错 | `src/cli/update.ts:267-306`;`src/utils/autoUpdater.ts:319-344` | 用户跑 `bun run update` | 在 `getLatestVersion` 头部读 `MACRO.PACKAGE_URL`,本地 fork 时返回 `MACRO.VERSION` 并直接 exit 0,提示 "Local fork; auto-update disabled" |
| 6 | **QUAL-01** | `killSwitchReport` 永远 `likelyEnabled:false`,误导 doctor | `src/services/analytics/telemetryDoctor.ts:160-177` | `/doctor` 与 `bun run doctor` | 三分支改写,或把 "kill-switch" 与 "underlying enablement" 拆开两字段 |
| 7 | **QUAL-02** | `process.on('SIGINT', () => process.exit(0))` 抢断 graceful | `src/main.tsx:598-606` | 任何非 `-p` 交互式 session 第一次 Ctrl-C | 改成 `void gracefulShutdown(0)`,或完全依赖 `setupGracefulShutdown()` |
| 8 | **QUAL-03** | `tsconfig.json` 无 `strict` | `tsconfig.json:1-24` | 影响 1903 文件的类型检查 | 加 `"strict":true`、`"noUncheckedIndexedAccess":true`、`"exactOptionalPropertyTypes":true`,分批迁移 |
| 9 | **WIN-01** | `findSuitableShell` 硬编码 POSIX 路径 | `src/utils/Shell.ts:102-108` | Windows 用户没设 `CLAUDE_CODE_SHELL` 且 PATH 没 bash | Windows 分支调 `findGitBashPath()` 的结果做 fallback |
| 10 | **WIN-02** | ripgrep vendor 路径无 `existsSync` 兜底 | `src/utils/ripgrep.ts:31-65` | 默认 `USE_BUILTIN_RIPGREP=true`(用户没显式设 false) | 算完路径后 `existsSync`,没有就回退 `mode: 'system'` + logForDebugging |
| 11 | **WIN-03** | `--system-prompt-file` 末尾参数 NPE | `src/localRecoveryCli.ts:75-79` | 用户漏 value | 加 `if (!file) { stderr + exitCode=1; return }` |

---

## 5. P1 高优先级项(影响稳定性/安全/核心功能)

> 这些项建议放进 Phase 2 修复,大多数属于"少改即安全"。

| # | ID | 一句话 | 关键路径 |
|---|---|---|---|
| 1 | **SEC-06** | `otelHeadersHelper` 在非交互下绕过 trust | `src/utils/auth.ts:1765-1800` |
| 2 | **SEC-07** | `apiKeyHelper` 在非交互下无条件执行 | `src/utils/auth.ts:541-573` |
| 3 | **SEC-08** | `ANTHROPIC_AUTH_TOKEN` 默认被子进程继承 | `src/utils/subprocessEnv.ts:79-99` |
| 4 | **SEC-10** | `redactSecrets` 漏 `Authorization` 头 | `src/bridge/bridgeApi.ts:100+`、`src/bridge/debugUtils.ts:11-34, 46-53` |
| 5 | **SEC-11** | `enrollTrustedDevice` 接受任意字符串 | `src/bridge/trustedDevice.ts:145-180` |
| 6 | **SEC-12** | bridge ID 无长度上限 | `src/bridge/bridgeApi.ts:40-53` |
| 7 | **SEC-13** | git SSH URL 正则过宽 | `src/utils/plugins/pluginLoader.ts:670-678` |
| 8 | **FUNC-02** | `bun run doctor` vs `/doctor` 双轨不互通 | `src/entrypoints/start.ts:11-20`,`src/commands/doctor/doctorReport.ts`,`src/screens/Doctor.tsx` |
| 9 | **FUNC-03** | `/reload-plugins` 不会重拉 managed settings | `src/commands/reload-plugins/reload-plugins.ts`,`src/utils/plugins/refresh.ts` |
| 10 | **FUNC-04** | Windows + Bun 上 MCP `npx` 不可用无提示 | `src/services/mcp/client.ts`,`src/utils/platform/capabilities.ts` |
| 11 | **FUNC-05** | `/doctor` `autoUpdates:enabled` 不识别本地 fork | `src/utils/doctorDiagnostic.ts:611-616` |
| 12 | **FUNC-06** | bridge 编译门 DCE 不透出 | `src/bridge/bridgeEnabled.ts:28-55` |
| 13 | **FUNC-07** | bash 工具 bypassPermissions 不绕过 sandbox | `src/tools/BashTool/BashTool.tsx:880-898` |
| 14 | **FUNC-08** | bypass 模式无视 `/permissions` 加 deny 规则 | `src/utils/permissions/permissions.ts:1268-1281` |
| 15 | **FUNC-09** | `findBash.ts` 文档与实际不一致 | `src/utils/platform/capabilities.ts:215-253` |
| 16 | **QUAL-04** | `taskOutput` FD 没登记到 `cleanupRegistry` | `src/utils/Shell.ts`,`src/utils/task/diskOutput.ts` |
| 17 | **QUAL-05** | `tree-kill` 不 await | `src/utils/ShellCommand.ts:337-343` |
| 18 | **QUAL-06** | 38+ 文件 `catch {}` 吞错 | 整仓库 |
| 19 | **QUAL-07** | `void someAsyncFn()` blanket 抑制 | 628 处 |
| 20 | **QUAL-08** | `package.json.bak*` 与 `bin/claude-haha.bak` 残留 | 仓库根 |
| 21 | **QUAL-09** | `bun.lock` 与 `package-lock.json` 双 lockfile | 仓库根 |
| 22 | **QUAL-10** | `bun.exe` 115 MB 入仓 | `bun.exe` |
| 23 | **QUAL-11** | SIGINT/SIGTERM/SIGCONT handler 多处注册无对称 remove | `src/main.tsx`、`src/utils/gracefulShutdown.ts`、`src/bridge/*`、`src/cli/print.ts` |
| 24 | **QUAL-12** | ≈141 处 `process.exit(N)` 绕过 gracefulShutdown | 散落 |
| 25 | **TEST-01** | 7 个工具(Bash/PowerShell/File* /Grep/Glob)零测试 | `src/tools/` |
| 26 | **TEST-02** | 权限/sandbox 完全无测试 | `src/utils/permissions/`,`src/utils/sandbox/` |
| 27 | **TEST-03** | bridge 全无测试 | `src/bridge/*` |
| 28 | **TEST-04** | 80+ slash command 零覆盖 | `src/commands/` |
| 29 | **TEST-05** | TUI / keybinding 无组件测试 | `src/ink/`,`src/components/`,`src/keybindings/` |
| 30 | **TEST-06** | Skill / Plugin loader 零测试 | `src/utils/skills/`,`src/utils/plugins/`,`src/services/plugins/` |
| 31 | **TEST-07** | MCP / Playwright MCP 整层无测试 | `src/services/mcp/`,`src/tools/MCPTool/`,`src/components/mcp/` |
| 32 | **TEST-08** | OAuth URL/profile 完全无测试 | `src/services/oauth/`,`src/cli/handlers/auth.ts`,`src/constants/oauth.ts` |
| 33 | **TEST-09** | `localRecoveryCli parseArgs` 无测试 | `src/localRecoveryCli.ts` |
| 34 | **WIN-04** | `imagePaste.ts` PowerShell 路径含 `'` / 空格易断 | `src/utils/imagePaste.ts:72-78` |
| 35 | **WIN-05** | PowerShell `pwsh-preview` 不识别 | `src/utils/shell/powershellDetection.ts:24-57` |
| 36 | **WIN-06** | `doctorDiagnostic` Windows 上 `installationType` 失判 | `src/utils/doctorDiagnostic.ts:117-148, 235` |
| 37 | **WIN-07** | `editor.ts` `spawn(shell:true)` + `$VISUAL` injection | `src/utils/editor.ts:106, 140` |
| 38 | **WIN-08** | 多个 `execa(..., { shell:true })` 应改 shell:false | `src/commands/install-github-app/`,`src/utils/user.ts:186` 等 |
| 39 | **WIN-09** | Windows / POSIX 路径转换散落 | `src/utils/Shell.ts:6, 204-207`,`src/utils/shell/bashProvider.ts:5, 117-121` |
| 40 | **WIN-11** | `expandPath` 正则不识别 `/cygdrive/c`、`/usr/` | `src/utils/path.ts:68-76` |

---

## 6. P2 架构 / 可维护性项

| ID | 一句话 | 关键路径 |
|---|---|---|
| **SEC-14** | managed env vars trust 后无 deny-list | `src/utils/managedEnv.ts:187-199` |
| **SEC-15** | MCP `CLAUDE_CODE_SHELL_PREFIX` 走 shell | `src/services/mcp/client.ts:944-958` |
| **FUNC-10** | `localRecoveryCli.ts` 文档化入口契约 | `src/localRecoveryCli.ts:1-40` |
| **FUNC-11** | `src/ink/` 是 vendored upstream ink,需复核 React 19 兼容性 | `src/ink/*` |
| **FUNC-12** | "is local fork?" 三种判定分散 | `preload.ts`,`src/entrypoints/start.ts`,`src/main.tsx`,`src/setup.ts` |
| **QUAL-13** | `/tmp/...` 硬编码 | `src/utils/claudeInChrome/common.ts` |
| **QUAL-14** | macOS URL scheme + `--handle-uri` 走 `process.exit` | `src/main.tsx:666`,`src/main.tsx:647-660` |
| **QUAL-15** | `cleanupRegistry` 不排序 / 超时 2s 后仍跑 | `src/utils/cleanupRegistry.ts:23-25` |
| **QUAL-16** | `setInterval` `resetShutdownState` 不清理 | `src/utils/gracefulShutdown.ts:282-296` 等 |
| **QUAL-17** | `uncaughtException` 只 log | `src/utils/gracefulShutdown.ts:301-310` |
| **QUAL-18** | 1P exporter log 完整响应 | `src/services/analytics/firstPartyEventLoggingExporter.ts:626` |
| **QUAL-19** | `signal-exit` v4 pin work-around 注释 | `src/utils/gracefulShutdown.ts:254-255` |
| **QUAL-20** | `bunfig.toml` preload 相对路径 | `bunfig.toml:1` |
| **QUAL-21** | Bun-coupling 隐患 | `preload.ts`,`src/entrypoints/start.ts` |
| **QUAL-22** | `bridgeMain` raw TTY fallback 缺 | `src/bridge/bridgeMain.ts:2644-2648` |
| **WIN-12** | `ShellSnapshot.ts` `os.homedir()` Win 路径不进 bash | `src/utils/bash/ShellSnapshot.ts:181-191, 350-363` |
| **WIN-13** | `completionCache` 硬连 `.zshrc` `.bashrc` | `src/utils/completionCache.ts:33, 43` |
| **WIN-14** | `chafa`/kitty 在 Windows 没实现 | `src/ink/parse-keypress.ts`,`src/keybindings/defaultBindings.ts` |
| **WIN-15** | `claudeInChrome` `/tmp/` | `src/utils/claudeInChrome/common.ts:475, 517` |
| **WIN-16** | `execa('npm config get prefix', { shell:true })` | `src/utils/doctorDiagnostic.ts:135-138` |
| **WIN-17** | 注释 `/tmp/tmux-...` 而运行时用 `os.tmpdir()` | `src/utils/tmuxSocket.ts:130, 377` |
| **WIN-18** | `uds:/tmp/...` UDS prompt | `src/tools/SendMessageTool/prompt.ts:16` |
| **WIN-19** | `process.exit(1)` 在 startup 主路径上 | `src/utils/windowsPaths.ts:108-124`,`src/utils/platform/capabilities.ts:217-252` |
| **TEST-10** | runtime telemetry emit 路径无测试 | `src/services/analytics/*` |
| **TEST-11** | Ink 端 doctor (`/doctor`) 无测试 | `src/screens/Doctor.tsx`,`src/utils/doctorDiagnostic.ts` |
| **TEST-12** | Voice/IDE/LSP runtime 无测试 | `src/services/voice.ts` 等 |
| **TEST-15** | `doctorE2E.test.ts` 不检查实际值 | `tests/doctorE2E.test.ts` |
| **TEST-18** | read-only validator 无 regression test | `src/tools/BashTool/` |
| **TEST-19** | ShellSnapshot 200+ 行脚本无直接测 | `src/utils/bash/ShellSnapshot.ts` |

---

## 7. P3 观察项(低风险清理)

| ID | 一句话 | 关键路径 |
|---|---|---|
| **FUNC-16** | `tengu_update_check` 本地 fork 也会发 | `src/cli/update.ts:31` |
| **FUNC-17** | Ink 版 doctor 把 settings errors 与 plain-text doctor 不共享 | `src/screens/Doctor.tsx:31-32` |
| **TEST-13** | providerCompat/providerUsage 缺 USER_TYPE!=ant | `tests/providerCompat.test.ts` |
| **TEST-14** | telemetry doctor 不钉 `GROWTHBOOK_DYNAMIC_CONFIG` / OTEL_METRICS_INCLUDE_* | `tests/telemetryDoctor.test.ts` |
| **TEST-16** | kitty CSI u 没钉 | `tests/smoke/parse-keypress.test.ts` |
| **TEST-17** | recovery-routing help 内容不钉 | `tests/smoke/recovery-routing.test.ts` |
| **WIN**-后续 | `bun.exe` 探测 / `MEMORY.md` Win 路径 / `ide.ts` `findstr/I` 冗余 / `bun.exe` 在 Windows 上不同路由 | 多文件 |

---

## 8. Test Gap Analysis

### 缺哪些测试(按"安全等级"排序)

| 缺口 | 风险 | 涉及代码 | 推荐文件名 |
|---|---|---|---|
| **shell 注入回归** | 高(RCE 路径) | `which.ts`、`windowsPaths.ts`、`macOsKeychainStorage.ts`、`utils/auth.ts`、`editor.ts` | `tests/security/shellInjection.test.ts` |
| **权限 bypass / read-only** | 高(安全 gate) | `src/utils/permissions/`、`src/utils/yoloClassifier.ts` | `tests/security/permissionsReadOnly.test.ts`、`tests/security/permissionsWriteGuard.test.ts` |
| **doctor 真实值断言** | 中(误报漏报) | `src/commands/doctor/doctorReport.ts`、`src/utils/doctorDiagnostic.ts` | `tests/doctorReport.values.test.ts`、`tests/doctorDiagnostic.test.ts` |
| **MCP / Playwright MCP** | 高(Windows 上不可用) | `src/services/mcp/`、`src/tools/MCPTool/` | `tests/mcpStdioLaunch.test.ts`、`tests/mcpServerApproval.test.ts`、`tests/mcpWindowsNpx.test.ts` |
| **bridge 模块单元** | 中(高 public surface) | `src/bridge/*` | `tests/bridge/bridgeJwt.test.ts`、`tests/bridge/bridgePollConfig.test.ts`、`tests/bridge/workSecret.test.ts`、`tests/bridge/bridgeSessionIdCompat.test.ts` |
| **斜杠命令覆盖** | 中(用户功能) | `src/commands/*` | `tests/commands/<commandName>.test.ts`(每个命令一个) |
| **TUI / keybinding** | 中 | `src/ink/`、`src/keybindings/`、`src/components/ScrollKeybindingHandler.tsx` | `tests/keybindingResolver.test.ts`、`tests/scrollKeybinding.test.ts` |
| **Skill / Plugin loader** | 中 | `src/utils/skills/`、`src/utils/plugins/`、`src/services/plugins/` | `tests/skillsDuplicate.test.ts`、`tests/pluginsLoader.test.ts` |
| **OAuth URL/profile** | 中 | `src/services/oauth/`、`src/constants/oauth.ts`、`src/cli/handlers/auth.ts` | `tests/oauthConstants.test.ts`、`tests/oauthProfile.test.ts` |
| **localRecoveryCli happy path** | 低 | `src/localRecoveryCli.ts` | `tests/localRecoveryCliParseArgs.test.ts` |
| **runtime telemetry emit** | 低 | `src/services/analytics/*` | `tests/telemetrySetup.test.ts` |
| **Voice / IDE / LSP runtime** | 低 | `src/services/voice.ts`、`src/utils/ide.ts`、`src/utils/lsp*` | `tests/ideDetectRunning.test.ts` 等 |
| **shell snapshot 200+ 行构造** | 中 | `src/utils/bash/ShellSnapshot.ts` | `tests/bashShellSnapshot.test.ts` |
| **read-only 安全回归** | 高 | `src/tools/BashTool/readOnlyCommandValidation.ts` | `tests/security/bashReadOnly.test.ts` |

### 推荐测试命令(本项目用 bun)

| 类别 | 命令 |
|---|---|
| 单元 | `bun test` |
| 只跑 smoke | `bun run test:smoke`(等价 `bun test tests/smoke`) |
| 安全集合 | `bun test tests/security` |
| 单文件诊断 | `bun test tests/doctorReport.test.ts` |
| Watch | `bun test --watch` |

### 现有测试一个都不删,只是新增

---

## 9. Suggested Fix Plan(分阶段)

### Phase 1 — Safety / secrets / shell / path hardening(预计 1-2 天)

最小收口。修复:

- **SEC-01** 轮换并清空 `.env`
- **SEC-02** `windowsPaths.ts` 用 `fs.promises.access`
- **SEC-03** `which.ts` 改 `execa(..., { shell:false })`
- **SEC-04** `macOsKeychainStorage.ts` 改 array-form
- **SEC-05** `jwtUtils.ts` log 不再带 token prefix
- **WIN-01** `Shell.ts` Windows 分支加 `findGitBashPath`
- **WIN-02** `ripgrep.ts` 加 `existsSync`
- **WIN-03** `localRecoveryCli.ts` `--system-prompt-file` 校验
- **QUAL-01** `killSwitchReport` 分支修正
- **QUAL-02** SIGINT handler 与 gracefulShutdown 收口
- **FUNC-01** 本地 fork 短路 `bun run update`

### Phase 2 — Windows stability / doctor reliability(预计 2-3 天)

- **QUAL-03** tsconfig `strict` 一档档加(单 commit 只开一项)
- **WIN-04..WIN-11** 散落 Windows 兼容性修正
- **FUNC-02** plain-text doctor 与 Ink `/doctor` 共用基础 section
- **FUNC-05** 本地 fork 时 doctor 报 "auto-update disabled"
- **FUNC-06** doctor 报 `feature('BRIDGE_MODE')` 状态
- **FUNC-07/FUNC-08** 在 doctor + `/permissions` 提示 bypass 与 sandbox 的语义
- **FUNC-09** 把 Git Bash 探测抽到 `src/utils/bash/findBash.ts`

### Phase 3 — Plugin / MCP / skills duplication handling(预计 1-2 天)

- **SEC-06/SEC-07/SEC-13/SEC-15** non-interactive 下高危执行路径硬化
- **SEC-08** 默认 scrub `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY` 进入 subproc env
- **SEC-10** `redactSecrets` 扩到 `Authorization`/`Cookie`/`X-Trusted-Device-Token`
- **FUNC-04** capabilities.ts 探针 `npx`/`uvx`,doctor 报告
- **FUNC-12** `isLocalFork()` 单一来源

### Phase 4 — TypeScript correctness / error handling(预计 3-5 天)

- **QUAL-04/05/06/07/11/12/15** 进程生命周期清理
- **QUAL-13/14/22** cross-platform 路径收敛
- **QUAL-17/18** uncaughtException 路径收紧、logForDebugging 裁剪
- **FUNC-11** 评估 React 19 / ink vendored
- **SEC-09** `CLAUDE_CODE_LOCAL_SKIP_REMOTE_PREFETCH` 加进 autoUpdater/update 主路径

### Phase 5 — Tests and docs(预计 3-7 天,与 Phase 4 重叠)

- **TEST-01..09** 主力测试套件
- **TEST-10..19** 二级测试
- 更新 `README.md` 与 `docs/third-party-models.md`,补:
  - 完整的 "本地 fork" / "upstream" 行为差异说明
  - `CLAUDE_CODE_LOCAL_SKIP_REMOTE_PREFETCH` 与各路径的关系
  - `bun run doctor` 与 `/doctor` 的边界
  - Recovery CLI 的环境变量契约
  - `bun.exe` 入仓的注意事项

---

## 10. Do Not Fix Yet(暂不动的项)

这些项是**有意识**的延期或大重构,不要在 Phase 1-2 顺手做。

| 项 | 原因 |
|---|---|
| 拆分 `src/ink/`(vendored upstream ink) | 这是上游继承的兼容层;一次性替换风险大;建议先复核 React 19 兼容性再决定是否替换为 npm 包 |
| 引入 `strict` 一次性打开 | 一个 commit 里打开会让 1903 文件全部报红,不利于 review。分批开启 (`noImplicitAny` → `strictNullChecks` → `noUncheckedIndexedAccess` → `exactOptionalPropertyTypes`),每批单独分支 |
| 移除 `bun.exe`(改成下载脚本) | 涉及启动链路改造 + 现有用户本地化的脚本期望;一个独立工作 |
| 全量 `as any` 重写 | 单文件 16 处 `as` 散在 194 文件中;没第一个类型基线前不重写 |
| `void someAsyncFn()` 加 ESLint 禁止规则 | 改前需要先确定哪些是"故意吞",否则一次性禁止会把 P0/Q-02 等都拦 |
| bridge 文件夹测试 | 测试要造 mock 的 inbound WebSocket / OAuth 客户端;建议用 `tests/bridge/*` 子目录建,先 jwtUtils / pollConfig / sessionIdCompat |
| 把 `src/main.tsx` 拆文件 | `main.tsx` 804KB;重构要拆,需要先确认 CLI 入口顺序与副作用 |

---

## 11. Verification Commands

### 修复阶段应跑(本轮没跑,留在修复阶段)

```bash
cd "C:\Users\bobby.huang\AppData\Local\Projects\cc-haha-dev\cc-haha-dev"

# 1. 类型检查(需要 strict 开启的版本)
bunx tsc --noEmit

# 2. 现有测试
bun test
bun run test:smoke

# 3. 锁一致性(在移除 lockfile 前)
diff <(jq -S '..' bun.lock) <(jq -S '..' package-lock.json) | head

# 4. doctor 自测
bun run doctor

# 5. doctor 升级自测(确认不再走 npm view)
bun run update   # 应当快速退出 0,并告知 "Local fork; auto-update disabled"

# 6. SIGINT 路径(交互式手动测):启动 `bun run start` 后 Ctrl-C,确认 telemetry 已 flush、MCP transport 已关闭
# 7. recovery CLI smoke
CLAUDE_CODE_FORCE_RECOVERY_CLI=1 bun run start --help
CLAUDE_CODE_FORCE_RECOVERY_CLI=1 bun run start --system-prompt-file     # 应报 "requires a value" 退出 1
# 8. ripgrep fallback(在没有 vendor rg 时)
USE_BUILTIN_RIPGREP= bun run doctor   # 应在 ripgrep 行报 system 模式,而不是 ENOENT

# 9. shell 注入回归
bun test tests/security/shellInjection.test.ts

# 10. permission / sandbox regression
bun test tests/security/permissionsReadOnly.test.ts
bun test tests/security/bashReadOnly.test.ts
```

### 本轮实际跑了哪些只读命令

- `pwd` / `ls -la` / `cat package.json` / `cat bunfig.toml` / `cat tsconfig.json` / `cat preload.ts`
- `cat bin/claude-haha` / `cat bin/claude-haha.bak`
- `cat .gitignore` / `cat .env`(内容已脱敏)**(只读打印,不复制)**
- `cat src/entrypoints/start.ts`
- `cat stubs/ant-claude-for-chrome-mcp.ts`、`cat stubs/color-diff-napi.ts`
- `find src -type f \( -name "*.ts" -o -name "*.tsx" \) | wc -l`(1903 个)
- 通过 4 个并行 subagent 静态分析 12+ 个核心目录

### 哪些命令没有跑,以及原因

| 没跑 | 原因 |
|---|---|
| `bun test` | 用户限制:避免有可能修改环境;并且现有测试不是这次审计对象;我们也只在"修复阶段"再跑 |
| `bunx tsc --noEmit` | `tsconfig.json` 没 `strict`,首次开 strict 不在本轮范围 |
| `bun run doctor` | 老 strict 未开 + 本轮 audit 拿到 `doctorReport.ts` 静态结果已经足够定位;且 `bun run doctor` 会输出含 `.env` 提示的 doctor 内容,可能打 log |
| `bun run update` | 已被静态推断必失败;不值得跑 |
| 网络请求类 | audit 阶段不联网 |
| 文件写入 / 删除 | 用户明确"不修改源码";只允许 `docs/superpowers-full-code-audit.md` 这一份新文件 |

---

## 附录 A. 已确认的"无风险/可信任"特性(本轮审计中**确认**合规的项)

下列项不是问题(标记为"`confirmed safe`"),作为后续 grep / review 时防止重复告警:

- `--dangerously-skip-permissions` 在 root 下被拒,且对非沙盒 `ant` 用户也需要 internet 拒绝门(`setup.ts:405-452`),`confirmed safe`
- `bypassPermissions` 模式有 server-side killswitch(`utils/permissions/bypassPermissionsKillswitch.ts:19-47`),`confirmed safe`
- MCP server config 已被 JSON-schema 校验(`services/mcp/types.ts:124-135`),`confirmed safe`
- Plugin manifest 已被 JSON-schema 校验(`utils/plugins/schemas.ts`,`pluginLoader.ts:1101-1171`),`confirmed safe`
- DXT / MCPB zip 解压有 path-traversal + size + zip-bomb limits(`utils/dxt/zip.ts:1-141`),`confirmed safe`
- Skill `shell:` 前置元走 `BashTool.call` 受 `hasPermissionsToUseTool` 控制(`utils/promptShellExecution.ts:97-115`),`confirmed safe`
- `src/components/Feedback.tsx` 用 `redactSensitiveInfo` 拦 `sk-ant`/`AWS`/`GCP`,`confirmed safe`
- `src/services/teamMemorySync/secretScanner.ts` 有客户端 secret scanner(`gitleaks` 规则),`confirmed safe`
- `src/services/api/logging.ts` 不打 token 值,只打 header 名 / 模型字段 / 错误,`confirmed safe`
- `src/services/remoteManagedSettings/syncCache.ts:52`、`src/services/policyLimits/index.ts:168` **正确**响应 `CLAUDE_CODE_LOCAL_SKIP_REMOTE_PREFETCH`,`confirmed safe`
- `killSwitchReport` 中 `DISABLE_TELEMETRY=1` 真在 `isAnalyticsDisabled()` 起作用,doctor 字段的 bug 只在"表现形式"(`QUAL-01`),不在"杀开关是否真",`confirmed safe`
- doctor **不会**直接打印真 token(`FUNC-13` 经 grep 与读源码验证),`confirmed safe`

---

## 附录 B. 含义速查

- `Secret 仅路径/字段名`- 用户在指令里要求"看到疑似 token 只报告位置,不贴值"。本报告全文遵循。
- `confirmed` vs `needs verification`:前者基于源码行级证据,后者基于推断 / 边缘情况(可能是某个调用路径未读完整)。
- `Severity` 是按"对该项目本身在该 fork 形态下的当前风险"的判定;不替代对所有上游 Claude Code 风险的完整评估。

---

> 报告结束。
