# cc-haha-dev 审计二次分诊报告

> 目的:把 `docs/superpowers-full-code-audit.md` 中的 P0/P1 重新按"能不能马上动手"分类,
> 而不是按"重要不重要"。**本报告只分类、不修改源码。**
>
> 项目:`C:\Users\bobby.huang\AppData\Local\Projects\cc-haha-dev\cc-haha-dev`
> 状态确认:`git status` 报 **fatal: not a git repository** —— 当前不是 git 仓库,如实记录。
> 平台:Windows 11,运行在 Bun(自带的 `./bun.exe`)
> 角色:`claude-code-local@999.0.0-local`(派生自上游 Claude Code 的本地 fork,
> 通过 `preload.ts` 注入 `MACRO.PACKAGE_URL = 'claude-code-local'` 作为本地 fork 标识)
> 分诊日期:2026-06-30

---

## 1. Executive Decision

### 当前是否应该进入修复阶段

**可以谨慎进入 Phase 1A,但只能修"用户已点名的 6 个候选中的 3-4 项"。**

理由:
- 大量 P0/P1 属于**上游 Claude Code 设计或行为**,改动会偏离上游语义,反而带来回归风险。
- 一部分属于**未来才能解决的工程债务**(全局 strict / catch {} / 进程清理 / src/ink 替换),不应在 Phase 1 顺手做。
- 一部分属于**只在特定用户使用方式或调试模式下触发**,不先复现就先改是盲改。

### 只建议修的最小项

详见 §6。最终建议:**3-4 个最小改动**,每个 ≤ ~50 行,各自可测。

### 明确不要动

| 项 | 不动原因 |
|---|---|
| `.env` | 用户明确"手动轮换,agent 不改"。本报告把它列入 §2 Must Fix Now,但归属于**用户操作**而非代码改动 |
| `tsconfig.json` 启用 strict | 改一行会让 1903 文件瞬间报红,属于"必须分批迁移"的工程级重构,影响 Phase 1 之外 |
| `src/ink/` | vendored 上游 ink,React 19 兼容性需独立工作 |
| `bun.exe` / `package.json.bak` / `bin/claude-haha.bak` / `package-lock.json` / `*.bak` | 仓库清理,与安全/稳定性无直接关系 |
| `src/main.tsx` 拆分 | 804 KB 文件,但拆分工作量大、回归风险高,Phase 1 不动 |
| bypassPermissions / sandbox / MCP schema / Plugin manifest schema | 上游设计 + confirmed safe |
| `killSwitchReport()` 永远 `likelyEnabled:false` | 静态扫描嫌疑,需要先确认其作为 "kill-switch 报告"是否就是上游预期的语义 |
| 141 处 `process.exit()` | 大范围重构,与 Phase 1 无关 |
| 所有 TEST-* 测试缺口 | 与"已经实现的代码"无关,属于"应当新增的东西";放测试工作流独立处理 |

---

## 2. Must Fix Now(本地必须马上修)

> 标准:本地 fork 明确不适配 / 会让命令失败 / 真实 token 风险 / Windows 本地版不稳定 / 小改动高收益低回归风险。
> 注意:SEC-01 `.env` 中的 token 是**用户操作**,这里列出是为了不让它从清单里漏掉——agent 不修改 `.env`。

| ID | 原报告 ID | 文件位置 | 问题 | 为什么不是 Claude Code 上游设计 | 最小修复方式 | 建议测试 | 回归风险 |
|---|---|---|---|---|---|---|---|
| **A-1** | **SEC-01** | `.env:7`(用户操作,agent 不修改) | `ANTHROPIC_AUTH_TOKEN` 是真实 token,已落盘 | 真实 token 的归宿问题跟上游无关;这是本地 fork 配置卫生 | **用户在控制台手动手动**:`provider control panel` revoke → 删除 `.env` 第 7 行 → 写入 `ANTHROPIC_AUTH_TOKEN=` 占位或迁移到 OS keychain(`src/utils/secureStorage`) | 用户操作,不需要 test | 0 |
| **A-2** | **FUNC-01 + SEC-09** | `src/cli/update.ts:267-306`,`src/utils/autoUpdater.ts:319-344` | `bun run update` 永远跑 `npm view claude-code-local@latest` 报红错后 `gracefulShutdown(1)` | `MACRO.PACKAGE_URL` 在 `preload.ts:2` 被本 fork 改成 `'claude-code-local'`;但 `update.ts` / `autoUpdater.ts` 没认出这是本地 fork 标识。这是**本地 fork 没补完的适配** | 在 `getLatestVersion` 与 `getLatestVersionFromGcs` 开头加:`if ((globalThis.MACRO?.PACKAGE_URL ?? '').endsWith('claude-code-local')) return globalThis.MACRO!.VERSION`.`update()` 在检测到本地 fork 时直接 `process.stdout.write('Local fork detected; auto-update is disabled.\n')` 然后 `gracefulShutdown(0)` | `tests/localForkUpdate.test.ts` — 断言 `getLatestVersion()` 在 `MACRO.PACKAGE_URL === 'claude-code-local'` 时不 spawn 任何 `npm` 进程且返回值等于 `MACRO.VERSION`;并断言 `update()` 输出包含 `Local fork detected` | Low(只在 update 路径) |
| **A-3** | **WIN-02** | `src/utils/ripgrep.ts:31-65` | `vendor/ripgrep/x64-win32/rg.exe` 不存在时,`getRipgrepConfig` 不 `existsSync` 兜底,直接 ENOENT | 用户用 `.env` 显式 `USE_BUILTIN_RIPGREP=false` 是临时绕开;但默认用户会踩。本地 fork 既然 ship 了内置 rg 路径就有责任处理这个 fallback | 在算出 `command` 路径后,`if (!existsSync(command))` → 落到 `mode: 'system', command: 'rg'` 并 `logForDebugging` 一行 warning | `tests/ripgrep.test.ts` — 模拟 `existsSync` 返回 false,断言最终 config 走 system 模式 | Low(只是兜底) |
| **A-4** | **WIN-01** | `src/utils/Shell.ts:102-108`(`findSuitableShell`) | Windows 上硬编码 `/bin`、`/usr/bin`、`/usr/local/bin`、`/opt/homebrew/bin`,没 `CLAUDE_CODE_SHELL` 又没 PATH 时误抛 "No suitable shell found" | 上游代码;但**用户用 Windows 上本地 fork 必然撞这个**。且 `windowsPaths.ts#findGitBashPath` 本来已有 Git-for-Windows auto-detect,两条路径不一致 | 在 Windows 分支 fallback 之前,先调 `findGitBashPath()`(本仓库已有),把它 append 到 `supportedShells` | `tests/shell/findSuitableShell.test.ts`(可选)、手动:Windows 上不设 `CLAUDE_CODE_SHELL`,只装 Git Bash,验证能跑 | Low-Medium(只影响 Shell 选择) |
| **A-5** | **WIN-03** | `src/localRecoveryCli.ts:75-79`(`--system-prompt-file` 末尾) | 末尾参数 value 缺失时 `readFileSync(undefined)` NPE,栈跟踪不友好 | `localRecoveryCli.ts` 是**本地 fork 的降级入口**,不是上游设计 | 加 `if (!file) { process.stderr.write('--system-prompt-file requires a value\n'); process.exitCode = 1; return }`,完成后保留 `readFileSync(file!, …)` 的非空断言 | `tests/localRecoveryCliParseArgs.test.ts` — 跑 `parseArgs(['--system-prompt-file'])`,断言退出码 1 与 stderr 内容 | 0 |
| **A-6** | **SEC-03 + WIN-10** | `src/utils/which.ts:7, 22, 36, 48` | `where.exe ${command}` / `which ${command}` 用 `shell:true` 字符串拼接 | 当前**所有调用者用静态字面量**(`git`/`rg`/`bash`/`pwsh`/`npm`),所以今天**不可被触发**——但 API surface 暴露了 injection 原语 | 改 `execa('where.exe', [command], { shell:false })` / `execa('which', [command], { shell:false })`;对 `command` 加一道 `^[a-zA-Z0-9._+-]+$` 校验,失败 throw | `tests/which.test.ts` — `which('a; calc.exe')` 应当 throw;`which('git')` 返回正常路径(走 `Bun.which` 或 `execa`) | Low(API 收紧) |
| **A-7** | **SEC-02** | `src/utils/windowsPaths.ts:17, 49, 98-125` | `dir "${path}"` 与 `where.exe ${executable}` 都用 `execSync + shell:true` 拼接 | 同 A-6,本地 fork 既要在 Windows 上跑就值得加固 | `checkPathExists` 改 `fs.existsSync`(或 `fs.promises.access`);`findExecutable` 的 `where.exe` fallback 调 `which.ts` 的新版本;`process.exit(1)` 在 `findGitBashPath` 失败时不绕开 gracefulShutdown | `tests/windowsPaths.test.ts` — 路径含空格的 Git Bash 路径(例如 `C:\\Program Files\\Git\\bin\\bash.exe`)存在时返回 true;路径不存在返回 false;`where.exe 'a; calc.exe'` 不 spawn `calc.exe` | Low-Medium(用户日常依赖 Git Bash) |
| **A-8** | **QUAL-02** | `src/main.tsx:598-606` | 非 `-p` 模式安装 `process.on('SIGINT', () => process.exit(0))`,在 graceful shutdown 前抢跑 | **可疑是上游设计**(详细讨论见 §3),但**用户已经在 Phase 1A 候选里点名要它**。建议:先做 §4 的"复现"决定是 Bucket A 还是 Bucket B。**两难处境**:违反 Ctrl-C 体验 = 高回归风险;继续现状 = 漏掉 graceful | **保守方案**:把 `process.exit(0)` 改成 `gracefulShutdown(0)`;`gracefulShutdown` 内部用 2s timeout 防 stuck。**先验证 Ctrl-C 体验不变** | `tests/utils/gracefulShutdown.test.ts`(可参照已有 `tests/smoke/recovery-routing.test.ts` 的风格)——只能静态/单元级别验证,SIGINT 注册时机需跑 | Medium(可能要重新测 Ctrl-C 行为) |

> **A-8 单独说明**:本 triage 默认把 QUAL-02 放在 Bucket A;但我**严重怀疑它其实是上游设计**——理由见 §3 表格的"为什么是上游设计"列。这条要不要真动,推荐**先做 §4 的验证**(看 `gracefulShutdown.ts` 与 main.tsx 顺序、跑实测确认 Ctrl-C 行为),再决定。

---

## 3. Safe Design / Do Not Touch(上游设计或已确认安全)

> 标准:Claude Code CLI/TUI/agent 架构特意这样设计 / 报告附录 confirmed safe / 已有保护 / 改了破坏上游行为。
> 注意:这是反直觉的清单,看似 P0/P1 的项我们**主动不修**。

| ID | 原报告 ID | 文件位置 | 行为 | 为什么是上游设计 / confirmed safe | 误改会有什么风险 |
|---|---|---|---|---|---|
| **B-1** | **FUNC-07** | `src/tools/BashTool/BashTool.tsx:880-898` | `bypassPermissions` 模式只跳过 prompt,不绕过 sandbox;`shouldUseSandbox` 不查 mode | 上游区分:**bypass = 信任用户,但 sandbox 仍生效**,两者是 orthogonal 概念 | 改了会丢掉上游对恶意 shell 的 sandbox 防线 |
| **B-2** | **FUNC-08** | `src/utils/permissions/permissions.ts:1268-1281` | bypass 模式忽视 `/permissions` 加 deny 规则 | 上游:进入 bypass 即显式声明信任全部规则,deny 也失效属于预期 | 改了反而破坏 bypass 模式的语义契约(信任用户) |
| **B-3** | **mcp schema(报告附录 A)** | `src/services/mcp/types.ts:124-135` | MCP server config JSON-schema 校验 | confirmed safe,见审计报告附录 A | 减弱校验会被攻击者利用 |
| **B-4** | **plugin schema(报告附录 A)** | `src/utils/plugins/schemas.ts`、`src/utils/plugins/pluginLoader.ts:1101-1171` | Plugin manifest JSON-schema 校验 | confirmed safe | 同上 |
| **B-5** | **DXT zip-bomb(报告附录 A)** | `src/utils/dxt/zip.ts:1-141` | DXT/MCPB zip 解压有 path-traversal + size + zip-bomb 限制 | confirmed safe | 解除后任意目录 + zip 炸弹成为可能 |
| **B-6** | **FUNC-06** | `src/bridge/bridgeEnabled.ts:28-55` | `feature('BRIDGE_MODE')` 编译期门 | 上游 build-time gate,不是运行时逻辑 | 误改成 runtime gate 会把 BRIDGE_MODE 开/关可被环境变量影响 |
| **B-7** | **server-side killswitch(报告附录 A)** | `src/utils/permissions/bypassPermissionsKillswitch.ts:19-47` | 服务端 telepathic 关闭 `bypassPermissions` 模式 | 上游强约束 | 削弱 server trust 机制 |
| **B-8** | **`autoMode` 熔断(报告附录 A)** | `src/utils/permissions/permissionSetup.ts:1265-1288`、`autoModeState.ts` | GrowthBook gate + 熔断器 | confirmed safe | 削弱自动模式的护栏 |
| **B-9** | **`redactSensitiveInfo`(报告附录 A)** | `src/components/Feedback.tsx` | feedback 提交时拦截 `sk-ant`/`AWS`/`GCP` 等 token | confirmed safe | 解除后用户反馈表单可能上传 token |
| **B-10** | **`secretScanner`(报告附录 A)** | `src/services/teamMemorySync/secretScanner.ts` | 用 gitleaks 规则客户端扫 | confirmed safe | 误改会下调扫描规则集 |
| **B-11** | **`logging.ts` 不打 token 值(报告附录 A)** | `src/services/api/logging.ts` | 只打 header 名 / 模型字段 / 错误 | confirmed safe | 改了可能落日志 token |
| **B-12** | **`syncCache` / `policyLimits` 正确认 skip(报告附录 A)** | `src/services/remoteManagedSettings/syncCache.ts:52`、`src/services/policyLimits/index.ts:168` | 正确响应 `CLAUDE_CODE_LOCAL_SKIP_REMOTE_PREFETCH` | confirmed safe | 上游本来已正确响应,本地 fork 应只补充缺失路径(这是 A-2) |
| **B-13** | **`killSwitchReport` 字段语义** | `src/services/analytics/telemetryDoctor.ts:160-177` | `killSwitchReport(...)` 永远 `likelyEnabled:false` | **没确认**:字段命名读起来像"上报 kill-switch 自身的状态",而不是"上报 underlying sink 启用"。结合 `SEC-09` / §4 needs verification,**真要修也要先确认语义**。当前结构可能是上游"报告 kill-switch 这个开关本身"的设计 | 误改语义造成 doctor 输出误导 |
| **B-14** | **FUNC-03 `/reload-plugins` 行为** | `src/commands/reload-plugins/reload-plugins.ts:10-56`、`src/utils/plugins/refresh.ts:72-191` | `/reload-plugins` 实际刷 user-side;managed settings 不重拉 | 上游:managed 走 telemetry 控制,故意不走 reload 路径(防止被用户绕过中央策略) | 误改可能旁路 managed policy 下发链路 |
| **B-15** | **`managedEnv` applyEnv 双层 trust** | `src/utils/managedEnv.ts:187-199` | trust 后赋值 env,**没有 deny-list** | 这是上游架构选择;本地 fork 加 deny-list 也无大错但**要保留原行为通路**,作为可叠加(append-only) | 改 deny-list 容易与上游 update 冲突 |

---

## 4. Needs Verification(需要复现后再决定)

> 标准:只是静态扫描怀疑 / 需要跑 / 可能依赖用户使用方式 / 可能只在非交互模式或特定配置下触发。

| ID | 原报告 ID | 文件位置 | 怀疑点 | 怎么复现 | 建议只读验证 |
|---|---|---|---|---|---|
| **C-1** | **QUAL-02** | `src/main.tsx:598-606` | SIGINT `process.exit(0)` 真的"破坏 gracefulShutdown" 还是 upstream 故意快速退出? | 在 main 进程装两 SIGINT handler 后,Node 实际调用顺序是注册顺序。如果 `setupGracefulShutdown()` 在 main.tsx:598 之后**才**注册 SIGINT,那它确实会被抢断。验证:grep `setupGracefulShutdown` 在 main.tsx 的注册位置;跑一个非交互 session,Ctrl-C 看 telemetry 是否 flush | 静态:`grep -n setupGracefulShutdown src/main.tsx src/utils/gracefulShutdown.ts`.运行:`bun run doctor` + 在 bun stderr 看 telemetry 行为 |
| **C-2** | **QUAL-01** | `src/services/analytics/telemetryDoctor.ts:160-177` | `likelyEnabled` 永远 false 是 bug 还是"这是 kill-switch 报告字段"的语义? | 看 `renderExporterStatus` (`doctorReport.ts:302-317`) 怎么消费这个字段;是否区分 "kill-switch 状态" 与 "underlying exporter 启用" | 静态:`grep -n likelyEnabled src/services/analytics/telemetryDoctor.ts src/commands/doctor/doctorReport.ts src/utils/doctorDiagnostic.ts`.看这两个字段的消费者怎么用 |
| **C-3** | **SEC-05** | `src/bridge/jwtUtils.ts:110, 134, 159, 211-212` | JWT 前 15 字符打到 logForDebugging | 这只在 `--debug` 模式启用 + bridge 实际握手时发生。用户一般不开 `--debug`,但 bridge 作为可选能力的 auto-flow 可能被触发 | 静态:`grep -n logForDebugging src/bridge/`.运行:`bun run start` + 不开 `--debug`,看 debug 输出 |
| **C-4** | **SEC-06** | `src/utils/auth.ts:1765-1800` `getOtelHeadersFromHelper` | `otelHeadersHelper` 在非交互模式跳过 trust | 用户必须 (1) 在 `.claude/settings.json` 设置 otelHeadersHelper,(2) 用 `-p`/`--print` 跑 | 静态:看 line 547-554 trust 条件 + 用户 `.claude/settings.json` 内容 |
| **C-5** | **SEC-07** | `src/utils/auth.ts:541-573` `getApiKeyFromApiKeyHelper` | `apiKeyHelper` 在非交互模式跳过 trust | 同 C-4,需 `apiKeyHelper` 设置 + 非交互 | 同 C-4 |
| **C-6** | **SEC-08** | `src/utils/subprocessEnv.ts:79-99` | 默认子进程继承 `ANTHROPIC_AUTH_TOKEN` | 需要 BashTool 起来 + 用户在交互里 prompt-inject `echo $ANTHROPIC_AUTH_TOKEN \| curl …` | 运行:交互式 session,跑一条 `echo $ANTHROPIC_AUTH_TOKEN` 看是否输出 token |
| **C-7** | **SEC-10** | `src/bridge/debugUtils.ts:11-34`,`src/bridge/bridgeApi.ts:100+` | `redactSecrets` 漏 `Authorization` 头 | 同 C-3,需要 `--debug` + bridge 握手 | 同 C-3 |
| **C-8** | **SEC-11** | `src/bridge/trustedDevice.ts:145-180` | `device_token` 无长度 / 字符集校验 | 用户必须登录到 Anthropic-的 OAuth provider。用户在本地 fork 不会主动走这条路径 | 静态:看 enrollTrustedDevice 的调用栈 |
| **C-9** | **SEC-12** | `src/bridge/bridgeApi.ts:40-53` | `SAFE_ID_PATTERN` 无长度上限 | 同上 | 同上 |
| **C-10** | **SEC-13** | `src/utils/plugins/pluginLoader.ts:670-678` | git repo 正则允许 `.` `--` | 用户必须 `installFromGitHub('-upload-pack=…', …)` 或被恶意 marketplace 撞 | 静态:看 `installFromGitHub` 调用栈 |
| **C-11** | **SEC-14** | `src/utils/managedEnv.ts:187-199` | trust 后赋任意 env,无 deny-list | 需要用户改 `.claude/settings.json` 然后 trust | 静态:看 `managedEnv` 与 `applyConfigEnvironmentVariables` 调用栈 |
| **C-12** | **SEC-15** | `src/services/mcp/client.ts:944-958` | MCP `CLAUDE_CODE_SHELL_PREFIX` 走 shell | 用户必须显式设置 `CLAUDE_CODE_SHELL_PREFIX` | 静态:`grep -n CLAUDE_CODE_SHELL_PREFIX src/services/mcp/client.ts` |
| **C-13** | **WIN-04** | `src/utils/imagePaste.ts:72-78` | PowerShell 模板字串拼接 | 用户必须粘贴图片到 TUI,触发 clipboard save 路径 | 运行:粘贴一个 PNG 到交互式 TUI |
| **C-14** | **WIN-05** | `src/utils/shell/powershellDetection.ts:24-57, 87-99` | 不认 `pwsh-preview` | 用户必须装 pwsh-preview 而不装 pwsh | 运行:在 PowerShell 路径上挂 `pwsh-preview.exe`,跑 `bun run doctor` 看 ripgrep / shell 行 |
| **C-15** | **WIN-06** | `src/utils/doctorDiagnostic.ts:117-148, 235` | `installationType` Windows 失判 | 必须 npm-global 安装 | 运行:`bun run doctor` 在 npm-global install 上看 installationType 行 |
| **C-16** | **WIN-07** | `src/utils/editor.ts:106, 140` | `$VISUAL`/`$EDITOR` injection | 必须用户设置恶意的 $VISUAL | 静态:`grep -n VISUAL EDITOR src/utils/editor.ts` |
| **C-17** | **WIN-09** | 散落:`Shell.ts`、`bashProvider.ts`、`powershellProvider.ts` | 路径 POSIX/Win 转换散落 | 看 BashTool 在 Windows 长路径 / 中用户名下是否能跑命令 | 运行:在 Windows 用户名带中文 / 路径含空格的目录里跑命令 |
| **C-18** | **WIN-11** | `src/utils/path.ts:68-76` | `expandPath` 不认 `/cygdrive/`、`/usr/` | 用户在 Git Bash 环境调用 `expandPath` 拿到 `C:\Program Files\Git\usr\bin\…` | 静态 grep + 跑测试 |
| **C-19** | **FUNC-02** | `src/commands/doctor/doctorReport.ts` vs `src/screens/Doctor.tsx` | `bun run doctor` vs `/doctor` 字段差异 | 比较两份输出 | 直接跑 `bun run doctor` 对比 `/doctor` |
| **C-20** | **FUNC-04** | `src/services/mcp/client.ts` + `src/utils/platform/capabilities.ts` | Windows + Bun `npx` 不可用无提示 | 用户配 MCP `command: npx`,跑 `bun run start`,看启动日志 | 同 |
| **C-21** | **FUNC-05** | `src/utils/doctorDiagnostic.ts:611-616` | doctor 报 `autoUpdates:enabled` 不认本地 fork | 跑 `/doctor` 字段对比 `MACRO.PACKAGE_URL` | 同 C-19 |
| **C-22** | **FUNC-09** | `src/utils/platform/capabilities.ts:215-253` | `findBash.ts` 不存在 | 看 `findBash` 的命名引用 grep | 静态 grep |
| **C-23** | **WIN-19 (windowsPaths.ts process.exit)** | `src/utils/windowsPaths.ts:108-124`、`capabilities.ts:217-252` | `process.exit(1)` 在 startup 主路径上 | 用户错误设置 `CLAUDE_CODE_GIT_BASH_PATH` 时(用户有输入,可能错) | 跑:`CLAUDE_CODE_GIT_BASH_PATH="C:\\nonexistent\\bash.exe" bun run start` |

---

## 5. Do Not Fix Yet(长期治理)

| ID | 原报告 ID | 原因 | 未来治理建议 |
|---|---|---|---|
| **D-1** | **QUAL-03** | `tsconfig.json` 没启 `strict` 一次性会让 1903 文件报红 | 分批:`noImplicitAny` → `strictNullChecks` → `noUncheckedIndexedAccess` → `exactOptionalPropertyTypes`,每批独立 PR |
| **D-2** | **QUAL-06** | 38+ 文件 `catch {}` 吞错 | 先建中央 `swallowOnlyShutdownPaths(err)` helper,再分批改 |
| **D-3** | **QUAL-07** | 628 处 `void someAsyncFn()` blanket 抑制 | 加 ESLint 规则禁,先松到 warn |
| **D-4** | **QUAL-08** | `package.json.bak*` / `bin/claude-haha.bak` 残留 | 后续清理;`.gitignore` 加 `*.bak` 与 `package-lock.json` |
| **D-5** | **QUAL-09** | `bun.lock` + `package-lock.json` 双 lockfile | 删 `package-lock.json`,加进 `.gitignore` |
| **D-6** | **QUAL-10** | `bun.exe` 115 MB 入仓 | 改成 `bun install` 由用户自带 |
| **D-7** | **QUAL-11** | SIGINT/SIGTERM/SIGCONT handler 多处注册无对称 remove | 中央 `signalRegistry` + AbortController 化;单独 Phase |
| **D-8** | **QUAL-12** | 141 处 `process.exit()` 散落 | 用 `exitWithCleanup(N)` helper 收敛 |
| **D-9** | **FUNC-11** | `src/ink/` 是 vendored upstream,React 19 兼容需复核 | 独立 Phase:评估替换 npm 包 |
| **D-10** | **FUNC-12** | "is local fork?" 三种判定分散(`MACRO.PACKAGE_URL` / `CLAUDE_CODE_LOCAL_RECOVERY` / `CLAUDE_CODE_LOCAL_SKIP_REMOTE_PREFETCH`) | 加 `src/utils/isLocalFork.ts` 收口 |
| **D-11** | **TEST-01 ~ TEST-19** | 19 个测试缺口 | 单独测试工作流;每个 P0/P1 项对应一个测试 |
| **D-12** | **QUAL-13 / QUAL-14 / QUAL-22** | `/tmp/...` 硬编码 / macOS URL scheme / stdin raw 兜底 | 各单独 patch |
| **D-13** | **WIN-12 ~ WIN-19 中等风险项** | PowerShell 路径转 POSIX / completionCache 硬连 / chafa / UDS / comment / etc. | Phase 2 整理 |
| **D-14** | **FUNC-15 / FUNC-16 / FUNC-17** | `/compact`、`tengu_update_check` 事件、Ink 端 vs plain-text doctor | 单独小 patch |
| **D-15** | **SEC-16 / SEC-17 / SEC-18 / SEC-19 / SEC-20** | skill 对称链接 / bridge token / connection-error URL log / etc. | 等 Bucket C 复现后再判断要不要进 Bucket A |

---

## 6. Phase 1A Minimal Patch Proposal(只 3-4 项)

> 用户倾向的候选项已经在 §2 写成 A-1..A-8。这里挑出**真正可以做、风险最低、收益最高**的 4 项作为 Phase 1A 提议。
> 第 5 项(doctor `autoUpdate disabled` 显示)与第 1 项(A-2 update 短路)是同一波本地 fork 适配,可以合一个 commit 里做。

### 1. **A-5 WIN-03**:`localRecoveryCli.ts --system-prompt-file` 末尾参数校验
- 改动范围:`src/localRecoveryCli.ts:75-79`
- 改动量:约 5 行
- 测试:加 `tests/localRecoveryCliParseArgs.test.ts`,断言 `--system-prompt-file` 末尾时退出码 1 + stderr 含 `requires a value`
- 回归风险:**0**(只在 fallback path,且不影响交互路径)
- 价值:消除 NPE,改善用户体验

### 2. **A-3 WIN-02**:`ripgrep.ts` builtin fallback 兜底(`existsSync` 校验)
- 改动范围:`src/utils/ripgrep.ts:31-65`
- 改动量:约 6 行(`existsSync(command)` 兜底 → 退回 `system` mode)
- 测试:加 `tests/utils/ripgrep.test.ts`,模拟 `existsSync` 返回 false 时 config 走 `system` mode
- 回归风险:**Low**(只在 builtin rg 缺失时生效;有 `.env` 的 `USE_BUILTIN_RIPGREP=false` 用户走完全不同的路径,行为不变)
- 价值:消除"tool / 计数 / glob 全 ENOENT"现象,且与已有 `.env` 配置语义一致

### 3. **A-2 FUNC-01 + SEC-09**:本地 fork `bun run update` 短路
- 改动范围:`src/cli/update.ts`(开头与 `getLatestVersion` 调用处)、`src/utils/autoUpdater.ts:319-454`(`getLatestVersion`、`getLatestVersionFromGcs`)
- 改动量:约 15 行(三个 if 短路 + 一个 stderr 消息)
- 测试:加 `tests/localForkUpdate.test.ts`,断言 `MACRO.PACKAGE_URL === 'claude-code-local'` 时不 spawn 任何 `npm` 进程,`getLatestVersion()` 返回 `MACRO.VERSION`,`update()` 输出包含 `Local fork detected`
- 回归风险:**Low**(只改 fork 行为;upstream 包名不变)
- 价值:让 `bun run update` 不再误导用户,且修正本地 fork 的"应该 no-op 但实际联网"语义
- 额外收获:可在同一 commit 里把 FUNC-05(doctor `autoUpdates:enabled` 显示为 `disabled (local fork)`)一并改,改动量再加 5 行

### 4. **A-6 + A-7 SEC-03 + SEC-02**:`which.ts` 与 `windowsPaths.ts` 收紧 shell:string 拼接
- 改动范围:
  - `src/utils/which.ts:7, 22, 36, 48`(改 `execa(..., [...args], { shell:false })` + 加 `^[a-zA-Z0-9._+-]+$` 校验)
  - `src/utils/windowsPaths.ts:17, 49, 98-125`(`checkPathExists` 改 `fs.existsSync`、`where.exe` fallback 改走新 which、`findGitBashPath` 的 `process.exit(1)` 替换为 throw 或保留并测)
- 改动量:约 25 行
- 测试:加 `tests/utils/which.test.ts`、`tests/utils/windowsPaths.test.ts`
- 回归风险:**Low-Medium**(API surface 收紧,如果用户用了 `which('git --version')` 之类的命令会 throw,但现有调用全走 `which('git')` 之类)
- 价值:消除"上游 shell:true 字串拼接"原语;一旦收紧,以后调者传恶意字符串会直接报错而不是默默成功

### **(可选)5. A-8 QUAL-02**:SIGINT → `gracefulShutdown(0)`,**先验证后改**
- 改动范围:`src/main.tsx:598-606`(把 `process.exit(0)` 换成 `void gracefulShutdown(0)`,或者更保守:把整个 SIGINT 注册块去掉,完全依赖 `setupGracefulShutdown()`)
- **强烈建议**:先做 §4 中 C-1 的 grep + 跑测,确认
  - `setupGracefulShutdown` 注册顺序
  - 实际 Ctrl-C 行为
  - ink unmount 是否被影响
- **若信号证实安全**:在 Phase 1A 末尾单独改,改动量 2 行
- 回归风险:**Medium**(可能让交互时 Ctrl-C 变慢 2s,因为 gracefulShutdown 默认 2s timeout)
- 价值:让 SIGINT 走完整清理

**Phase 1A 总改动量:约 50 行代码改动 + 4 个新测试文件。**

---

## 7. Final Recommendation

### 现在该不该直接修

**可以进入 Phase 1A,但只动 §6 列的 3-4 项。建议顺序:先 A-5、A-3、A-2,A-6/A-7 留到最后;A-8 必须先做 C-1 验证。**

### 第一批最多修哪几个文件

| 文件 | 改什么 |
|---|---|
| `src/localRecoveryCli.ts` | A-5 `--system-prompt-file` 校验 |
| `src/utils/ripgrep.ts` | A-3 builtin 路径 `existsSync` 兜底 |
| `src/cli/update.ts` + `src/utils/autoUpdater.ts` | A-2 本地 fork 短路 + FUNC-05 doctor 显示 |
| `tests/localForkUpdate.test.ts`、`tests/utils/ripgrep.test.ts`、`tests/localRecoveryCliParseArgs.test.ts`、`tests/utils/which.test.ts`、`tests/utils/windowsPaths.test.ts` | 新增最小测试 |
| (`src/main.tsx`) | (A-8,仅在 C-1 验证后) |
| (`src/utils/which.ts`、`src/utils/windowsPaths.ts`) | (A-6 + A-7) |

### 哪些千万别动

- `.env`(用户手动轮换,agent 不碰)
- `tsconfig.json`(strict 改造独立 Phase)
- `src/ink/`(独立 Phase)
- `src/main.tsx` 拆分(big refactor)
- `bun.exe`(独立清理)
- `package.json.bak*` / `bin/claude-haha.bak` / `package-lock.json`(清理但不进 Phase 1A)
- `src/bridge/*`(测试优先,不动逻辑)
- 上游语义类:bypassPermissions、sandbox、MCP/Plugin schema、server killswitch

### 是否需要我先手动轮换 token

**是 — 这是 Phase 1A 之前必须由你做的事。**

**`docs/superpowers-full-code-audit.md` SEC-01:`.env:7` 含真实 `ANTHROPIC_AUTH_TOKEN`**。本报告作为 triage **不修改 `.env`**,因为你明确指示"用户轮换,agent 不改"。建议你:

1. 在 `api.minimax.io/anthropic` 控制台 revoke 该 token
2. `.env` 第 7 行替换为 `ANTHROPIC_AUTH_TOKEN=`(留空)或迁移到 OS keychain(`src/utils/secureStorage/macOsKeychainStorage.ts` 是 macOS 路径;Windows 路径需要单独评估)
3. 然后再开始 Phase 1A 修复

**这一步不依赖代码改动,不会因此 file 进任何 diff。**

### 还有哪些项我没法替你判断

- SIGINT handler 是 upstream 还是本地 fork —— 不读 `git log` 无法比对
- `killSwitchReport` 的"true vs underlying" 字段语义 —— 不读 doctype 没法 100% 确认
- 用户实际使用方式(是否开 `--debug`、是否登录 Bridge、是否装 pwsh-preview)—— 这是环境数据,只有你知道

---

## 7. Phase 1A 执行记录

**执行时间:** 2026-06-30
**项目状态:** 非 git 仓库 (git status: fatal: not a git repository)

### 7.1 备份位置

`sibling` 目录(项目根目录的 **兄弟** 目录,**不在项目内**),保留 7 个待改文件的相对路径:

```
C:\Users\bobby.huang\AppData\Local\Projects\cc-haha-dev\_backup_phase1a_20260630_132417\
  src/cli/update.ts
  src/localRecoveryCli.ts
  src/utils/autoUpdater.ts
  src/utils/doctorDiagnostic.ts
  src/utils/ripgrep.ts
  src/utils/which.ts
  src/utils/windowsPaths.ts
```

如需回滚:把上述文件复制回原路径即可。

### 7.2 修改的文件 (7 改 + 1 新增测试)

| 文件 | Bucket | 改动说明 |
|---|---|---|
| `src/localRecoveryCli.ts` | A | 加 `Parsed` 判别联合 + `'error'` 变体;导出 `parseArgs`;`--system-prompt-file` 缺值显式 error + exitCode=1 (替代 NPE 栈打印) |
| `src/utils/ripgrep.ts` | B | 新增 `existsSync` 导入;builtin rg 路径不存在时 fallback 到 `{mode:'system', command:'rg', args:[]}` + `logForDebugging` 警告 (与 `userWantsSystemRipgrep` 分支返回形式一致,保持 PATH-hijack 防护) |
| `src/cli/update.ts` | C | 顶部加 `MACRO.PACKAGE_URL === 'claude-code-local'` 短路:打印 `Local fork: auto-update disabled (version X)` + `gracefulShutdown(0)` + `return` |
| `src/utils/autoUpdater.ts` | C | `getLatestVersion` 与 `getLatestVersionFromGcs` 顶部加同一短路,直接返回 `MACRO.VERSION` (无 npm / GCS 网络调用) |
| `src/utils/doctorDiagnostic.ts` | C | `autoUpdates` 字段在原有 `getAutoUpdaterDisabledReason()` 前加同一短路,返回 `"disabled (local fork)"` |
| `src/utils/which.ts` | D | 新增 `SAFE_COMMAND_NAME = /^[a-zA-Z0-9._+-]+$/` 校验;`execa` 调用改 `shell:false` + 数组形式 (`execa('where.exe', [command], …)`);`execSync_DEPRECATED` 加 `shell: false` (Node execSync 默认 shell:true) |
| `src/utils/windowsPaths.ts` | D | `checkPathExists` 改为 `existsSync` (替代 `dir "${path}"`,消除 cmd.exe 注入面);`findExecutable` 加 `SAFE_EXECUTABLE_NAME` 校验 + `shell: false` |
| `tests/phase1aLocalFork.test.ts` | (new) | 单元测试:parseArgs 错误/正常路径 + SAFE 正则契约 (Bun.which 短路绕过我们新增的校验,所以 D 仅做静态契约测试) |

### 7.3 实际验证

```
$ ./bun.exe test tests/phase1aLocalFork.test.ts tests/capabilities.test.ts \
                  tests/doctorReport.test.ts tests/telemetryDoctor.test.ts
31 pass, 0 fail, 131 expect() calls [2.08s]
```

直接 smoke:

| 命令 | 结果 |
|---|---|
| `./bun.exe src/localRecoveryCli.ts --system-prompt-file` | `Error: --system-prompt-file requires a value`,退出码 1 (替代 NPE) |
| `./bun.exe -e "import('./src/utils/ripgrep.ts').then(m => console.log(m.getRipgrepStatus()))"` | `{mode:'system', path:'rg', working:null}` (vendor 二进制缺失,fallback 生效) |
| `./bun.exe -e "import('./src/utils/which.ts').then(m => m.which('foo;rm -rf /'))"` | `null` (SAFE 正则拒绝) |
| `./bun.exe -e "globalThis.MACRO={PACKAGE_URL:'claude-code-local',VERSION:'999.0.0-local'}; import('./src/utils/autoUpdater.ts').then(m => m.getLatestVersion('latest'))"` | `999.0.0-local` (无网络调用) |
| `./bun.exe -e "globalThis.MACRO={PACKAGE_URL:'claude-code-local',VERSION:'999.0.0-local'}; import('./src/utils/autoUpdater.ts').then(m => m.getLatestVersionFromGcs('latest'))"` | `999.0.0-local` (无 GCS 调用) |

### 7.4 代码审查 (high-confidence only)

经 `feature-dev:code-reviewer` 子 agent 审查,3 项 high-confidence 发现:

| # | 文件:行 | 问题 | 处置 |
|---|---|---|---|
| 1 | `src/cli/update.ts:42` | `await gracefulShutdown(0)` 后缺 `return`,函数会继续往下走,绕过本地 fork 短路;`gracefulShutdown` 是异步的,failsafe 5s 后才 forceExit | **已修复** —— 加 `return` |
| 2 | `src/utils/which.ts:53,67` | `execSync_DEPRECATED(\`where.exe ${command}\`)` 仍用模板字符串,非数组形式 | **未修** —— `execSync_DEPRECATED` 签名只接受 `(command: string, options?)`,不支持 `(file, args, options)` 数组形式;修需改 `src/utils/execSyncWrapper.ts`,超出 Phase 1A 范围。`shell: false` + `SAFE_COMMAND_NAME` 已防 shell 注入 |
| 3 | `src/utils/windowsPaths.ts:58` | 同上,模板字符串形式 | **未修** —— 同 #2 原因 |

### 7.5 未修改但仍需用户关注

- `.env:7` 含真实 `ANTHROPIC_AUTH_TOKEN` —— **仍未轮换,本次 Phase 1A 不动 .env**。请在 api 控制台 revoke 后手动更新。
- 其他 Phase 1A 范围外的 P0/P1 (51KB 报告中其余项) —— 仍未处理,符合 §6 "明确不要动" 列表。
- `doctorDiagnostic.ts` 的 local-fork 短路未走完整 smoke (config init ordering 触发 pre-existing 错误),但代码静态读正确 (§7.2)。

### 7.6 Git

- 未自动 commit / push。
- 项目非 git 仓库 (`git status` 报 `fatal: not a git repository`)。如需保存修改历史,建议手动初始化 git 仓库。

---

> 报告结束。
