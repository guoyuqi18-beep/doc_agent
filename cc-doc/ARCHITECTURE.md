# Claude Code Haha - 项目架构总览 / Project Architecture Overview

> 本报告基于静态阅读源码整理而成，仅描述项目结构与模块职责，不涉及代码修改建议。
> This report is based on static code reading only — describes the project structure and module responsibilities; no code modifications are proposed.

---

## 1. 项目定位 / What this project is

**Claude Code Haha** 是一个本地可运行的 Claude Code 派生版本，基于 2026-03-31 从 Anthropic npm registry 泄露的源码修复而来。
Claude Code Haha is a locally-runnable derivative of Claude Code, rebuilt from a 2026-03-31 npm registry leak of Anthropic's source.

仓库作者修复了原泄露源码中让完整 Ink TUI 启动链崩溃的若干阻塞问题，并支持接入任意 Anthropic 兼容 API（如 MiniMax、OpenRouter 等）。
The repo author fixed several blocking issues that prevented the full Ink TUI from booting, and added support for any Anthropic-compatible API endpoint (MiniMax, OpenRouter, etc.).

- `package.json` 中 package 名为 `claude-code-local`，版本 `999.0.0-local`
- 项目名 / bin 名: `claude-haha`
- 入口脚本: `bin/claude-haha`（bash 包装）→ `src/entrypoints/start.ts` → `src/entrypoints/cli.tsx` 或 `src/localRecoveryCli.ts`

---

## 2. 顶层目录结构 / Top-level Layout

```
cc-haha-dev/
├── bin/claude-haha        # bash 启动入口（Linux/macOS）
├── preload.ts             # Bun preload（注入 MACRO 全局变量）
├── bunfig.toml            # Bun 配置（preload 注册）
├── tsconfig.json          # TS 配置（含 stubs 路径映射）
├── package.json           # 依赖与脚本
├── .env                   # 用户级环境变量（API key 等）
├── .github/               # Issue 模板
├── docs/                  # 架构图 + 第三方模型指南
├── src/                   # 主源码
├── stubs/                 # 占位模块（缺失的 native 包）
├── node_modules/          # 依赖
├── bun.exe / bun.lock     # 锁定的 Bun 运行时
└── README.md / README.en.md
```

---

## 3. 启动链路 / Startup Chain

```
shell ──► bin/claude-haha (bash)
              │
              ├── if CLAUDE_CODE_FORCE_RECOVERY_CLI=1 ─► src/localRecoveryCli.ts  (简易 readline REPL)
              │
              └── default ─► bun --env-file=.env ./src/entrypoints/start.ts
                                          │
                                          └── src/entrypoints/cli.tsx  (完整 Ink TUI)
                                                 │
                                                 ├── Bun preload: preload.ts (注入 MACRO)
                                                 ├── setup() in src/setup.ts (初始化会话/配置/git/auth)
                                                 └── main.tsx (Commander.js + React/Ink 启动)
```

关键文件:
- `bin/claude-haha`: bash 包装，决定走哪个入口
- `src/entrypoints/start.ts`: 跨平台入口（Windows 走这里，避免 bash 依赖）
- `src/entrypoints/cli.tsx`: 完整 CLI 入口（Commander.js 解析参数 → 启动 REPL）
- `src/setup.ts`: 会话级初始化（git root、config、auth、tmux、worktree、UDS 等）
- `src/main.tsx` (~800KB): TUI 主逻辑（React/Ink 渲染）

**Windows 注意点（来自 README 与 `start.ts`）**: bash 入口在 Windows cmd / PowerShell 下不可用；用 `bun start`（走 `start.ts`） 或 Git Bash。

---

## 4. 运行时与依赖 / Runtime & Dependencies

| 类别 | 选型 |
|------|------|
| 运行时 | Bun（含 `bun:bundle` 内置模块） |
| 语言 | TypeScript（ESNext + bundler 解析） |
| TUI | 自带 Ink 渲染引擎（`src/ink/`）+ React 19 |
| CLI 解析 | Commander.js（`@commander-js/extra-typings`） |
| API | `@anthropic-ai/sdk`（兼容 Anthropic Messages API 协议） |
| 协议 | MCP（`@modelcontextprotocol/sdk`）、LSP（`vscode-languageserver*`） |
| 可观测 | OpenTelemetry（trace/logs/metrics）、Sentry 自家 errorBoundary |
| Shell | `execa` + 自管 `Shell.ts`（Git Bash 在 Windows 下被强制注入） |
| Feature flag | `bun:bundle.feature()`（生产构建中按 `ABLATION_BASELINE` / `DUMP_SYSTEM_PROMPT` / `UDS_INBOX` 等 DCE 掉实验代码） |

---

## 5. 核心源码目录（`src/`）组织 / Core `src/` Layout

`src/` 下分两层：少量平铺顶层文件 + 大量按职责划分的子目录。共有约 **40+ 个子目录、400+ 个 `.ts/.tsx` 文件**。

### 5.1 顶层文件（关键单文件模块）

| 文件 | 行数级 | 作用 |
|------|------|------|
| `main.tsx` | ~800KB | TUI 顶层渲染 + Commander 主流程 |
| `query.ts` / `QueryEngine.ts` | ~70KB / 46KB | 与 Anthropic API 的流式对话内核 |
| `context.ts` | 6KB | 上下文聚合入口 |
| `history.ts` | 14KB | 会话历史持久化 |
| `commands.ts` | 25KB | 斜杠命令注册表 |
| `tools.ts` | 17KB | 工具注册表（聚合 `tools/` 下各子目录） |
| `tasks.ts` | 26KB | Todo/任务系统 |
| `setup.ts` | 21KB | 启动初始化序列 |
| `interactiveHelpers.tsx` | 57KB | REPL 交互辅助 |
| `dialogLaunchers.tsx` | 23KB | 各类确认/对话框启动器 |
| `localRecoveryCli.ts` | 7.6KB | 降级 readline REPL |
| `ink.ts` | 3.9KB | Ink 重导出 + ThemeProvider 注入 |

### 5.2 子目录（按职责分组）

| 目录 | 职责 |
|------|------|
| `entrypoints/` | CLI / start / init / mcp / sandbox / sdk 子入口 |
| `screens/` | 顶级屏幕（`REPL.tsx` 895KB、`ResumeConversation.tsx`、`Doctor.tsx`） |
| `ink/` | **内置 Ink 渲染引擎**（reconciler、output、screen、selection、layout、termio） |
| `components/` | TUI 组件（Message、Markdown、Diff、Prompt、Stats、ModelPicker 等 100+ 个） |
| `tools/` | 工具实现：AgentTool、BashTool、FileEditTool、FileReadTool、GlobTool、GrepTool、LSPTool、MCPTool、PowerShellTool、WebFetchTool、WebSearchTool 等约 40 个 tool 子目录 + `tools.ts` 聚合 |
| `commands/` | 斜杠命令实现：commit、review、init、install、security-review、statusline、ultraplan 等 70+ 子目录 |
| `skills/` | Skill 加载器（`bundledSkills.ts`、`loadSkillsDir.ts`、`mcpSkillBuilders.ts`）+ 内置技能 |
| `services/` | 业务服务层：API、MCP、OAuth、analytics、telemetry、tips、voice、SessionMemory、settingsSync、teamMemorySync 等 |
| `hooks/` | React 行为 hooks（`useCanUseTool`、`useReplBridge` 115KB、`useVoiceIntegration` 99KB、`useTypeahead` 212KB、`useGlobalKeybindings` 等 90+ 个） |
| `utils/` | 通用工具（git、ripgrep、config、auth、sessionStorage、worktree、theme、claudemd、tokens、telemetry、batch 工具方法 200+ 文件） |
| `keybindings/` | 全局键位绑定（默认绑定、解析、校验、Provider） |
| `state/` | 全局状态（`AppState.tsx` + `AppStateStore.ts` Zustand-like） |
| `constants/` | 提示词、键名、产品常量 |
| `types/` | 类型定义（command、permissions、plugin、logs、hooks） |
| `cli/` | 打印层（`print.ts` 212KB、`structuredIO.ts`、NDJSON、转义处理） |
| `query/` | 查询循环辅助 |
| `coordinator/` | 多 Agent 协调（`coordinatorMode.ts`） |
| `assistant/` | 远程助手（会话历史） |
| `server/` | 直连服务器（`directConnectManager.ts`） |
| `bootstrap/` | 早期启动状态（`state.ts` 56KB） |
| `bridge/` | REPL 桥接（与外部进程通信） |
| `buddy/` | 协作者 |
| `context/` | 上下文分析 |
| `memdir/` | 记忆目录 |
| `migrations/` | 配置迁移 |
| `moreright/` | UI 增强 |
| `native-ts/` | 原生 TS 桥 |
| `outputStyles/` | 输出样式 |
| `plugins/` | 插件系统 |
| `remote/` | 远程会话 |
| `schemas/` | 数据 schema |
| `services/mcp/` | MCP 服务实现 |
| `services/oauth/` | OAuth 流程 |
| `services/telemetry/` | 遥测 |
| `services/SessionMemory/` | 会话级记忆 |
| `skills/bundled/` | 内置 Skills（`claudeApi`、`debug`、`loop`、`remember`、`simplify`、`stuck`、`verify`、`skillify` 等） |
| `tasks/` | 任务 V2 |
| `upstreamproxy/` | 上游代理 |
| `vim/` | Vim 输入模式 |
| `voice/` | 语音（占位/受限） |
| `query/`, `services/tools/`, `services/hooks/`, `services/skills/` 等子模块 | 各业务的进一步划分 |

### 5.3 `src/ink/` — 内置 Ink 渲染引擎

源码不依赖 npm 上的 `ink`，而是在 `src/ink/` 下自带一份精简版（约 250KB `ink.tsx` + 数十个模块），原因：原泄露包在 npm 上有依赖、运行时不可达，本仓库把渲染层直接 vendored 进来。

子模块：
- `reconciler.ts` — React reconciler 接入
- `output.ts`、`render-node-to-output.ts`、`render-to-screen.ts` — 输出缓冲与差分
- `screen.ts`、`layout/` — 布局计算
- `selection.ts` — 鼠标选区
- `parse-keypress.ts` — 键盘输入解析
- `log-update.ts` — 增量更新
- `termio/` — TTY I/O 抽象
- `events/` — 事件系统
- `hooks/` — Ink 自带 hooks（`useInput` / `useApp` / `useStdin` 等）
- `components/` — Ink 自带 `Box`/`Text`/`Button`/`Link`/`App`/`StdinContext`

`src/ink.ts` 对外统一重导出，并自动包一层 `ThemeProvider` 让全应用的 `ThemedBox` / `ThemedText` 即拿即用。

---

## 6. 关键子系统 / Key Subsystems

### 6.1 对话内核 / Conversation Engine
- `query.ts`、`QueryEngine.ts`：流式拉取模型回复，处理 tool_use / tool_result 循环
- `context.ts`、`utils/analyzeContext.ts`、`utils/context.ts`：上下文聚合与 token 预算（`tokenBudget.ts`、`tokenEstimation.ts`）
- `services/api/`：API 客户端与请求层

### 6.2 工具系统 / Tool System
- 注册表：`src/tools.ts` 把 `tools/` 下 40+ 个 tool 聚合成可用工具集
- 单个 tool（如 `BashTool/`、`FileEditTool/`）通常包含：定义、prompt、validate、render、call 实现
- `tools/shared/`：共用工具片段
- 权限：通过 `useCanUseTool` Hook（40KB）+ `utils/permissions/` 控制
- 工具调用结果通过 `toolResultStorage.ts`、`toolUseSummary/` 持久化

### 6.3 命令系统 / Slash Commands
- 注册表：`src/commands.ts`
- 实现：`commands/<name>/`（每个命令一个目录 + index 入口）
- 典型命令：`/commit`、`/commit-push-pr`、`/review`、`/security-review`、`/init`、`/install`、`/statusline`、`/ultraplan`、`/advisor`、`/brief`、`/insights`、`/bridge-kick`、`/version` 等
- 解析：`utils/slashCommandParsing.ts`

### 6.4 Skill 系统 / Skills
- 加载：`skills/loadSkillsDir.ts`（扫描目录、解析 frontmatter）、`skills/bundledSkills.ts`（内置）
- 内置 skill：`bundled/` 下 `claudeApi`、`claudeApiContent`、`debug`、`loop`、`remember`、`simplify`、`stuck`、`verify` 等（**注意**：`verify` 目录在 README 中提到会触发 Bun text loader 无限挂起，故需要 stub `.md` 文件）
- 运行时通过 `SkillTool` 暴露给 Agent

### 6.5 多 Agent / Sub-agent
- `tools/AgentTool/`：派生子 Agent
- `coordinator/coordinatorMode.ts`：协调器模式
- `bridge/`、`services/teamMemorySync/`、`services/SessionMemory/`：消息桥、记忆同步
- `tasks/`、`tasksV2`：任务系统
- 状态：`state/AppState.tsx` + `AppStateStore.ts`（订阅式）

### 6.6 MCP / Plugins / LSP
- MCP 客户端在 `services/mcp/`、`tools/MCPTool/`、`tools/McpAuthTool/`、`tools/ListMcpResourcesTool/`
- 插件：`plugins/`、`services/plugins/`、`components/PluginManager` 相关
- LSP：`tools/LSPTool/`、`utils/lsp/`、`components/LspRecommendation/`

### 6.7 渲染与 TUI / Rendering & TUI
- `screens/REPL.tsx`（895KB，交互 REPL 主屏）
- `components/Messages.tsx`、`MessageRow.tsx`、`VirtualMessageList.tsx`、`Spinner.tsx`、`Markdown.tsx`、`HighlightedCode.tsx`、`ModelPicker.tsx`、`ThemePicker.tsx`、`TokenWarning.tsx`、`LogSelector.tsx`、`Stats.tsx` 等 100+ 组件
- `hooks/useReplBridge.tsx`（115KB，REPL ↔ 命令桥）
- `hooks/useGlobalKeybindings.tsx` + `keybindings/`（全局快捷键）

### 6.8 持久化 / Persistence
- `utils/sessionStorage.ts`（180KB）、`sessionStoragePortable.ts`（25KB）
- `utils/fileHistory.ts`（35KB）、`filePersistence/`、`fileStateCache.ts`
- `utils/worktree.ts`（50KB）、`git.ts`、`gitDiff.ts`
- `utils/claudemd.ts`（46KB）：`CLAUDE.md` 加载与上下文拼装

### 6.9 鉴权 / Auth & Config
- `utils/auth.ts`（65KB）：OAuth、API Key、portable 模式
- `utils/config.ts`（63KB）：全局 + 项目 + 远程托管配置合并
- `services/oauth/`、`services/remoteManagedSettings/`、`services/settingsSync/`
- `utils/env.ts`、`utils/envDynamic.ts`、`utils/envUtils.ts`：env 加载、动态 env、工具函数

### 6.10 可观测 / Observability
- OpenTelemetry：`utils/telemetry/`、`telemetryAttributes.ts`
- Analytics：`services/analytics/`（`mockRateLimits.ts`、`rateLimitMessages.ts`）
- 日志：`utils/log.ts`、`utils/diagLogs.ts`、`errorLogSink.ts`
- 诊断面板：`components/Doctor.tsx`（73KB）+ `commands/doctor/`

### 6.11 语音 / Voice
- `services/voice.ts`、`voiceStreamSTT.ts`、`voiceKeyterms.ts`
- `hooks/useVoice.ts`、`useVoiceIntegration.tsx`、`useVoiceEnabled.ts`
- 注：Windows 上 README 标注 "不可用"

---

## 7. Stub 与修补 / Stubs & Patches

原泄露包假设了若干**私有 native 模块**和**运行时资源**在 npm publish 时由 Anthropic 自家服务器提供，本地无法拉取。仓库用两类手段绕过：

### 7.1 占位模块（`stubs/`）
由 `tsconfig.json` 的 `paths` 映射覆盖：

```jsonc
"paths": {
  "@ant/claude-for-chrome-mcp":   ["./stubs/ant-claude-for-chrome-mcp.ts"],
  "color-diff-napi":              ["./stubs/color-diff-napi.ts"],
  "src/*":                        ["./src/*"]
}
```

- `ant-claude-for-chrome-mcp.ts`：导出空函数 / 空 `BROWSER_TOOLS`
- `color-diff-napi.ts`：`ColorDiff` / `ColorFile` 类的 `render()` 返回 `null`，仅保留类型

### 7.2 README 列出的关键修复

| 问题 | 修复 |
|------|------|
| TUI 不启动（默认无参启动被路由到 recovery CLI） | `bin/claude-haha` 走 `cli.tsx` 完整入口 |
| 启动卡死（`verify` skill 导入缺失 `.md`） | 仓库内置 stub `.md` |
| `--print` 卡死（`filePersistence/types.ts` 缺失） | 提供 stub 类型文件 |
| `--print` 卡死（`ultraplan/prompt.txt` 缺失） | 提供 stub 资源 |
| **Enter 键无响应**（`modifiers-napi` 缺失 → `handleEnter` 抛异常） | try-catch 容错 |
| setup 被跳过（`preload.ts` 默认 `LOCAL_RECOVERY=1`） | 移除默认设置 |

### 7.3 Bun preload（`preload.ts`）
在 Bun 进程启动时**先于用户代码**注入全局 `MACRO`（VERSION / PACKAGE_URL / BUILD_TIME / FEEDBACK_CHANNEL），并把 `CLAUDE_CODE_LOCAL_SKIP_REMOTE_PREFETCH` 置为 `1`，跳过原版启动时的远端预取。

---

## 8. 配置与可扩展性 / Configuration & Extensibility

### 8.1 环境变量（核心）
- `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN`（二选一）
- `ANTHROPIC_BASE_URL`（默认官方，可指向 MiniMax / OpenRouter）
- `ANTHROPIC_MODEL` / `ANTHROPIC_DEFAULT_{SONNET,HAIKU,OPUS}_MODEL`
- `API_TIMEOUT_MS`、`DISABLE_TELEMETRY`、`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`
- 高级：`CLAUDE_CODE_FORCE_RECOVERY_CLI=1` 走降级 readline
- `CLAUDE_CODE_LOCAL_*`：本仓库自定义（VERSION / PACKAGE_URL / SKIP_REMOTE_PREFETCH）

### 8.2 配置源优先级
环境变量 > `.env` 文件 > `~/.claude/settings.json` 的 `env` 字段（与官方 Claude Code 一致）。

### 8.3 扩展点
- Skills：放进 `~/.claude/skills/` 或项目 `.claude/skills/`
- Plugins：参考 `services/plugins/`
- MCP：编辑 `.mcp.json` 或 `claude mcp` 命令
- Output Styles：`outputStyles/` + `constants/outputStyles.ts`
- 自定义 Commands：`commands/<name>/` 写一个子目录

---

## 9. TUI 启动到对话的端到端时序（综合 README 图与代码）

```
启动
  ├─ bash: bin/claude-haha → bun --env-file=.env ./src/entrypoints/start.ts
  ├─ Bun preload: 注入 MACRO 全局
  ├─ start.ts → cli.tsx（or localRecoveryCli）
  ├─ setup.ts: cwd、git root、config、auth、worktree、tmux、UDS 初始化
  ├─ main.tsx: Commander 解析 → 加载命令 / Skills / MCP / Plugins
  └─ screens/REPL.tsx: 渲染欢迎界面，等待用户输入

单轮对话
  user input → keybindings/hooks (vim / typeahead) → REPL submit
    → query.ts / QueryEngine 构造 messages
    → 流式调用 Anthropic SDK
       ↳ token: util/context.ts 聚合
       ↳ tool_use 出现 → 工具权限 useCanUseTool → 工具执行 → 回填 tool_result
    → 回复通过 components/Messages.tsx 增量渲染
    → 持久化: sessionStorage.ts、fileHistory.ts、CLAUDE.md 上下文

退出
  gracefulShutdown.ts → cleanup.ts → UDS / tmux / bg 任务收尾
```

---

## 10. 文档与图示 / Docs & Diagrams

`docs/` 下提供 8 张架构 PNG：
- `01-overall-architecture.png` 整体
- `02-request-lifecycle.png` 请求生命周期
- `03-tool-system.png` 工具系统
- `04-multi-agent.png` 多 Agent
- `05-terminal-ui.png` TUI
- `06-permission-security.png` 权限与安全
- `07-services-layer.png` 服务层
- `08-state-data-flow.png` 状态与数据流

外加 `third-party-models.md`（含 `.en` 镜像）：第三方 Anthropic 兼容模型接入指南。

---

## 11. 风险与注意事项 / Risks & Caveats

- **来源敏感**：源码来自 2026-03-31 泄露事件，仅供学习研究。原版权归 Anthropic。
- **行为差异**：本地运行相对官方 npm 包的差异列于 README “相对于原始泄露源码的修复” 表；任何与官方升级同步的变更都不会自动到达。
- **Windows 限制**：bash 入口需 Git Bash；Voice / Computer Use / 部分 Sandbox 功能 Windows 不可用。
- **API 兼容性**：仅 Anthropic Messages API 协议；OpenAI / Ollama 等需 LiteLLM 代理。
- **遥测 / 网络**：`CLAUDE_CODE_LOCAL_SKIP_REMOTE_PREFETCH=1` 抑制了大部分远端预取；通过 `DISABLE_TELEMETRY=1` 进一步禁用 analytics。
- **native 依赖**：使用 `bun:bundle` 提供的 feature gating 替代若干 ant-only 分支（如 `feature('ABLATION_BASELINE')`、`feature('DUMP_SYSTEM_PROMPT')`），正常构建中会被 DCE 掉。

---

## 12. 总结 / TL;DR

Claude Code Haha 是一个**单仓单进程**的 CLI 应用：
- **入口层**：`bin/claude-haha` / `entrypoints/` 决定交互或无头模式
- **配置层**：`utils/env.ts` + `utils/config.ts` + `.env` + `~/.claude/settings.json`
- **初始化**：`setup.ts` 在 `preload.ts` 注入的全局下完成 git / auth / worktree / UDS 准备
- **运行内核**：`query.ts` / `QueryEngine.ts` 调度 LLM 循环，工具系统（`tools/`）和技能系统（`skills/`）在循环中按需被调用
- **渲染**：`screens/REPL.tsx` + `components/` 基于自带的 `ink/` 渲染引擎绘制 TUI，配合 `hooks/` 提供交互行为
- **服务层**：`services/` 聚合 API、auth、MCP、telemetry、analytics、voice、memory、settingsSync 等横切能力
- **持久化**：`utils/sessionStorage.ts` + `worktree.ts` + `git.ts` 维持会话与文件状态
- **可观测**：`Doctor.tsx`、OpenTelemetry、analytics sinks

修复重点在 **stub 缺失 native 模块 / 资源**、**移除 preload 中的强制降级**、**try-catch 容错 Enter 处理**，把一个 npm publish 形态的私有包还原成了可本地 Bun 运行的等价物。