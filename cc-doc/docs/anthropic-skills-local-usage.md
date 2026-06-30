# Anthropic Skills 本地验证与使用方案 / Anthropic Skills Local Verification & Usage Guide

> 目标：在 **不修改项目核心源码** 的前提下，验证 Claude Code 当前可用的 Anthropic 官方 skills，给出可执行用法、推荐组合和风险说明。
> Goal: validate which Anthropic official skills are actually available in this Claude Code instance **without touching project source**, and provide copy-pasteable usage patterns, recommended combinations, and risks.

> 验证日期 / Verified on: **2026-06-30**
> 验证人 / Verified by: Claude Code (MiniMax-M3)
> 验证基线 / Baseline: `C:\Users\bobby.huang\.claude\plugins\` on-disk marketplace state

---

## 一、当前已安装清单 / Current Installed Inventory

### 1.1 已注册 Marketplace / Registered Marketplaces

| Marketplace | Source | Install Location | Last Updated |
| --- | --- | --- | --- |
| **claude-plugins-official** | github `anthropics/claude-plugins-official` | `C:\Users\bobby.huang\.claude\plugins\marketplaces\claude-plugins-official` | 2026-06-30 |

> ⚠️ **重要发现 / Key finding**：任务背景提到的 `document-skills@anthropic-agent-skills` 与 `example-skills@anthropic-agent-skills` **当前并未出现在已安装的 marketplace 列表中**。
> The two skills mentioned in the brief (`document-skills` / `example-skills` from `anthropic-agent-skills`) **are NOT currently registered** as a marketplace on this machine.
> 这意味着本机暂时拿不到 `pdf` / `docx` / `pptx` / `xlsx` / `webapp-testing` / `claude-api` 等 agent-skills 来源的 skill。
> This means document/web/claude-api skills from `anthropic-agent-skills` are **unavailable right now**. See §五 and §六 for how to add the marketplace later.

### 1.2 当前可用的 Plugins（节选）/ Available Plugins (excerpt)

来源：仅 `claude-plugins-official`。仅列出与本任务相关的条目：
Source: only `claude-plugins-official`. Only entries relevant to this task:

| Plugin | 触发方式 / Invocation | 是否含 SKILL.md | 说明 / Notes |
| --- | --- | --- | --- |
| `frontend-design` | "使用 frontend-design skill..." | ✅ `frontend-design:frontend-design` | 前端 UI/UX 设计 / UI design guidance |
| `skill-creator` | "使用 skill-creator ..." | ✅ `skill-creator:skill-creator` | 创建与改进 skill / Create & improve skills |
| `mcp-server-dev` | "build an MCP server..." | ✅ `mcp-server-dev:build-mcp-server`, `:build-mcp-app`, `:build-mcpb` | 构建 MCP server（== "mcp-builder" 能力）/ MCP server builder |
| `plugin-dev` | 各种 skill-dev / hook-dev / command-dev 子 skill | ✅ 多个 | 插件开发 / Plugin development |
| `code-review` | 命令式 / Commands only | ❌ (commands only) | `/code-review` 命令族 |
| `commit-commands` | 命令式 | ❌ | `/commit` 等 |
| `feature-dev` | 流程编排 | ❌ | feature 开发流程编排 |
| `code-modernization` | refactor 工作流 | ❌ | 代码现代化 |

> 备注：仓库 `cc-haha-dev/src/skills/bundled/verify/` 还内置了一个本地 `verify` skill，与本任务无关。
> Note: the local project also ships its own bundled `verify` skill under `src/skills/bundled/verify/` — unrelated to this task.

### 1.3 目标 Skills 对照 / Target Skills Availability Table

| 用户期待 / Expected | 实际状态 / Status | 说明 / Notes |
| --- | --- | --- |
| `pdf` | ❌ 未安装 / not installed | 来自 `anthropic-agent-skills` |
| `docx` | ❌ 未安装 / not installed | 来自 `anthropic-agent-skills` |
| `pptx` | ❌ 未安装 / not installed | 来自 `anthropic-agent-skills` |
| `xlsx` | ❌ 未安装 / not installed | 来自 `anthropic-agent-skills` |
| `skill-creator` | ✅ 可用 | `skill-creator:skill-creator` |
| `frontend-design` | ✅ 可用 | `frontend-design:frontend-design` |
| `webapp-testing` | ❌ 未安装 / not installed | 来自 `anthropic-agent-skills` |
| `claude-api` | ❌ 未安装 / not installed | 来自 `anthropic-agent-skills`（注意与本项目无关） |
| `mcp-builder` | ⚠️ 部分可用 | 用 `mcp-server-dev:build-mcp-server` 等替代 |

---

## 二、各 Skill 用途一览 / Per-Skill Purpose

> 以下描述遵循 §五 的"如果未安装，则建议通过另外渠道补齐"原则。
> Below reflect §五's fallback strategy when a skill is not installed.

### 2.1 `pdf`（未安装 — 见 §五）/ `pdf` (not installed)

- **能力 / Capability**：从 PDF 文档中提取表格、字段、表单、文本；支持 OCR；辅助做截图辅助分析。
- **用法建议 / Recommended usage**：当用户给到 PDF 报告、需要结构化数据时启用。
- **触发关键词 / Trigger phrases**：`extract tables from this PDF`, `read this PDF form`, `summarize this PDF`.
- **本机替代 / Local fallback**：用 `Bash` + `pdftotext` / `pdfplumber` (Python) / 自行 PNG-then-OCR 在没有 skill 时手动作业。

### 2.2 `docx`（未安装 — 见 §五）

- **能力**：创建 / 修改 `.docx`，包括标题层级、表格、列表、图片、超链接、字体、页眉页脚。
- **用法建议**：写技术方案、测试报告、质量分析报告时启用。
- **触发关键词**：`generate a Word doc`, `create a quality analysis report in docx`.
- **本机替代**：手动用 `python-docx` / `pandoc` 通过 Bash。

### 2.3 `pptx`（未安装 — 见 §五）

- **能力**：创建 / 修改 `.pptx`，包括母版、版式、占位符、备注、动画。
- **用法建议**：把 markdown / 设计稿转成正式 PPT 时启用。
- **触发关键词**：`create a tech presentation`, `turn this markdown into slides`.

### 2.4 `xlsx`（未安装 — 见 §五）

- **能力**：创建 / 修改 `.xlsx`，包括多 sheet、公式、图表、条件格式、命名区域。
- **用法建议**：把 mapping/对照表、API 字段映射、指标统计写到 Excel。
- **触发关键词**：`generate an Excel mapping`, `compute formulas in a workbook`.

### 2.5 `skill-creator` ✅

- **能力**：从零起草 skill、改进现有 skill、用 evals 量化触发质量、优化 `description` 字段以提升自动触发准确率。
- **能力定位**：通用 skill 元能力，是 **本任务可立刻用起来** 的核心 skill。
- **本任务用途**：基于本任务的"如何安全地嵌入 Anthropic skills"经验，做一个 `retrofit-report` 自定义 skill（见 §四 prompt #10）。
- **触发示例 / Trigger**：`Use the skill-creator skill to design a custom retrofit-report skill.`

### 2.6 `frontend-design` ✅

- **能力**：以"工作室主理人"角色给出有鲜明主张的视觉设计——调色板、字体、版式、签名元素；反 AI 默认感。
- **本任务用途**：retrofit 前端 demo 页面、cc-haha-dev docs 子页的视觉打磨。
- **触发示例**：`Use the frontend-design skill to review this dashboard layout.`

### 2.7 `webapp-testing`（未安装 — 见 §五）

- **能力**：在 Claude 内嵌浏览器中跑本地 / 远程网页，验证交互、布局、控制台错误。
- **本任务用途**：验证 `cc-haha-dev` 或 retrofit 前端 dev server 的运行时行为。
- **本机替代**：`mcp__playwright__*` 工具族（已在 delayed 工具集中可见）。

### 2.8 `claude-api`（未安装 — 见 §五）

- **能力**：给出 Anthropic Messages API / Tool Use / Batch / Prompt Caching 的可用示例代码。
- **本任务用途**：cc-haha-dev 的 MiniMax/OpenRouter provider 适配时的参照。
- **本机替代**：参考 `https://docs.anthropic.com` 与本项目 `docs/third-party-models.md`。

### 2.9 `mcp-builder` / `mcp-server-dev` ⚠️ 部分

- **能力（本机有的）**：`mcp-server-dev:build-mcp-server`（路由决策）、`build-mcp-app`（交互 widgets）、`build-mcpb`（打包本地 stdio）。
- **能力定位**：与 Anthropic 官方 `mcp-builder` 高度一致；可视为替代品。
- **触发示例**：`Use the mcp-server-dev skill to scaffold an MCP server that wraps Retrofit's interface diff tool.`

---

## 三、与当前项目的推荐用法 / Project-Fit Recommendations

| 项目 / 项目类型 | 推荐技能 / Recommended skills | 触发理由 / Why |
| --- | --- | --- |
| **cc-haha-dev**（本仓库：本地 Claude Code 修复版） | `skill-creator`, `mcp-server-dev`, `frontend-design` | 全是本机已可用能力。其中 `skill-creator` 与 `mcp-server-dev` 适合为项目封装可复用工具；`frontend-design` 用于打磨 docs/ 中的演示图与 README 视觉。 |
| **retrofit backend**（API 测试 / 报告） | （目标）`docx`, `pdf`, `xlsx` | 这些还没安装——必须先按 §五 添加 `anthropic-agent-skills` marketplace。装上之后用于：批量产出回归报告 (docx)，解析客户 PDF 需求文档 (pdf)，输出指标 Excel (xlsx)。 |
| **retrofit frontend**（UI 改造） | `frontend-design`, （目标）`webapp-testing` | `frontend-design` 本机即可用；`webapp-testing` 等 marketplace 补齐后启用。 |
| **PPT 演示项目** | （目标）`pptx` | 没安装，要先补 marketplace。一次性脚本用 `marp` / `pandoc` 也能跑通，但 PPT 美感差距明显。 |

---

## 四、可复制的 10 条触发 Prompt / 10 Copy-Pasteable Trigger Prompts

> 用法：直接复制粘贴到 cc-haha-dev REPL，必要时把文件路径/URL 替换成你真实存在的目标。
> Usage: paste into the cc-haha-dev REPL; replace paths/URLs with real targets as needed.

1. 解析 PDF 表格
   `Use the PDF skill to extract all tables from ./docs/sample-input.pdf and return them as JSON.`

2. 把 Markdown 转成 PPT
   `Use the PPTX skill to create a technical presentation from ./docs/architecture.md.`

3. 输出 Excel 映射表
   `Use the XLSX skill to generate an Excel mapping table for field names between the legacy and new API; save to ./out/mapping.xlsx.`

4. 产出 Word 质量分析文档
   `Use the DOCX skill to produce a formatted quality analysis document summarizing last week's test results; save to ./out/quality-report.docx.`

5. 前端设计评审
   `Use the frontend-design skill to review the layout of src/screens/REPL.tsx and propose three more opinionated visual directions.`

6. 本地网页测试
   `Use the webapp-testing skill to open http://localhost:5173/ and check whether the dashboard renders the last refresh time correctly.`

7. 设计自定义 skill
   `Use the skill-creator skill to design a custom retrofit-report skill that turns JUnit XML output into a markdown report.`

8. 创建一个 MCP server
   `Use the mcp-server-dev:build-mcp-server skill to scaffold a streamable-HTTP MCP server wrapping our internal interface diff checker.`

9. 让 Claude API 写出 Anthropic Messages 调用代码
   `Use the claude-api skill to write a minimal TypeScript example that streams responses with tool_use enabled.`

10. 利用本机已装的 `skill-creator` 撰写一个本地化 skill
    `Use the skill-creator skill to draft a skill `cc-haha-verify` that performs the same checks as src/skills/bundled/verify/.`

---

## 五、添加 `anthropic-agent-skills` Marketplace 的步骤 / How to Add the `anthropic-agent-skills` Marketplace

> 仅在你确认要装时再做；本任务未执行（按要求"不要重复安装"）。
> Don't run unless you accept the license terms of `anthropic-agent-skills` — task scope was verification only.

```jsonc
// 编辑 ~/.claude/settings.json 或 ~/.claude/plugins/known_marketplaces.json，加入：
// Add to ~/.claude/settings.json or ~/.claude/plugins/known_marketplaces.json:
{
  "anthropic-agent-skills": {
    "source": {
      "source": "github",
      "repo": "anthropics/skills"   // 或 anthropic-agent-skills 实际仓库名
    },
    "installLocation": "C:\\Users\\bobby.huang\\.claude\\plugins\\marketplaces\\anthropic-agent-skills"
  }
}
```

装上后再在 CC 里执行（按 CC UI 的 `/plugin install` 流程）：
After adding, run via CC UI:

```
/plugin install document-skills@anthropic-agent-skills
/plugin install example-skills@anthropic-agent-skills
```

> 注意：用户已要求"不要重复安装"。在执行此节前请与 Agent1 同步，避免双 marketplace 目录。
> The user explicitly forbade duplicate installs — sync with Agent1 before doing this.

---

## 六、风险与注意事项 / Risks & Caveats

1. **License**：`document-skills` 与 `example-skills` 是 **source-available / proprietary**，**禁止**复制到本项目源码或提交到本仓库。
   `document-skills` / `example-skills` are **source-available / proprietary**; **never copy** their content into this repo.

2. **不要 commit**：安装后 `~/.claude/plugins/marketplaces/...` 的本地缓存不应被 `git add` 到 cc-haha-dev 仓库。本项目目前不是 git 仓库（`Is a git repository: false`），但若以后初始化，请把 `~/.claude/plugins/` 加进全局 `.gitignore`。
   The local marketplace cache must not be committed into this repo. cc-haha-dev is not currently a git repo; if you ever init one, add `~/.claude/plugins/` to your global `.gitignore`.

3. **避免重复 marketplace**：同一插件不要在两个 marketplace 都启用，会导致 skill 注册冲突。
   Avoid registering the same plugin via two marketplaces — skill registration will collide.

4. **token 占位**：skill 一旦自动触发，会把 `SKILL.md` 全量注入当前上下文。显式触发（`Use the X skill ...`）比放任自动触发省 token。
   Skills inject their full `SKILL.md` into context when triggered. Explicit invocation (`Use the X skill ...`) costs less than letting them auto-trigger.

5. **CLAUDE.md 项目级优先**：本项目 `.claude/CLAUDE.md` 强调"最小改动 + 不假装验证"，所以本次任务特意保留"未安装 = 未验证"的诚实记录，而不是伪造触发结果。
   The project-level `.claude/CLAUDE.md` mandates minimal change and honesty; this doc deliberately reports "not installed" rather than fabricating trigger output.

6. **第三方 provider 兼容性**：本项目经 MiniMax 等第三方 API 调用，若 `claude-api` skill 示例代码与 MiniMax 端点不一致，请以本仓库 `docs/third-party-models.md` 的 provider 兼容矩阵为准。
   For MiniMax / OpenRouter / etc. endpoints, defer to `docs/third-party-models.md` over generic `claude-api` examples.

---

## 七、最小可用验证 / Minimal Verification Run

> 按用户要求"不要依赖真实敏感文件"，且本项目内无可用作 skill 的 PDF/DOCX/PPTX/XLSX 样例，故仅做注册态验证，不伪造 skill 输出。
> Per the user's "no real sensitive files" rule, and since there are no PDF/DOCX/PPTX/XLSX samples in the repo, only registry verification is performed — no fabricated skill output.

- `ls C:/Users/bobby.huang/.claude/plugins/marketplaces/` —— 结果：**仅** `claude-plugins-official/` 一个 marketplace。
  Result: only `claude-plugins-official/` is registered.
- `cat C:/Users/bobby.huang/.claude/plugins/known_marketplaces.json` —— 结果：单条目，无 warning / 冲突。
  Result: single entry, no warnings / collisions.
- 在已装 plugins 中 grep `pdf|docx|pptx|xlsx|webapp-testing|claude-api|anthropic-agent-skills` —— 结果：**0 个匹配**。
  grep across installed plugins — 0 matches.
- 在 cc-haha-dev 代码树中 grep `name: (pdf|docx|...)` —— 结果：本项目内置 skill 仅 `verify`，无上述目标。
  grep across cc-haha-dev tree — only `verify` is bundled.

> 因此：本次只产出 **注册态 + 使用指南**，未触发任何远程 skill 调用，避免污染输出。
> Therefore: only registration state + usage guide is delivered; no remote skill invocations were triggered.

---

## 八、最终汇报 / Final Report

1. **插件状态 / Plugin state**
   - 仅 1 个 marketplace 已注册（`claude-plugins-official`），无 N+1 冗余。
   - Single registered marketplace; no redundancy.

2. **已发现 skills / Discovered skills**
   - ✅ 可立即用：`skill-creator`, `frontend-design`, `mcp-server-dev` (MCP)，若干 `plugin-dev` 子 skill，`claude-md-management:claude-md-improver`，`project-artifact:project-artifact`，`session-report:session-report`。
   - ❌ 未安装（来自 `anthropic-agent-skills`）：`pdf`, `docx`, `pptx`, `xlsx`, `webapp-testing`, `claude-api`。

3. **重复 / 冲突 / Warning**
   - 无重复 marketplace；同一插件名不存在两个 marketplace 引用。
   - No duplicate marketplaces; no name collisions detected.

4. **新增文档 / New file created**
   - `cc-haha-dev/docs/anthropic-skills-local-usage.md`（本文件 / this file）。

5. **最推荐优先使用的 5 个 skills / Top 5 prioritized**
   1. **`skill-creator`** —— 元能力，能复刻/替换 `document-skills`；自家定制 skill 长期最划算。
   2. **`mcp-server-dev:build-mcp-server`** —— 等价于 `mcp-builder`，本机立刻可用。
   3. **`frontend-design:frontend-design`** —— frontend-review 与 docs 视觉打磨的最直接工具。
   4. **`claude-md-management:claude-md-improver`** —— 维护本仓库 `.claude/CLAUDE.md` 风格的助手。
   5. **`project-artifact:project-artifact`** —— 把本任务沉淀为可复用工程产物。

> 在执行第 5 步的"补齐 `anthropic-agent-skills` marketplace"前，请先和 Agent1 同步（避免重复安装），并接受其 source-available license。
> Before performing §五 (adding the marketplace), coordinate with Agent1 to avoid duplicate installs and confirm license acceptance.

---

## 九、未修改文件清单 / Untouched Core Files

> 本任务明确禁止触碰以下核心文件 / the following were intentionally not modified:

- `src/`（整体 / whole tree）
- `bin/`
- `package.json`
- `tsconfig.json`
- `bunfig.toml`
- `preload.ts`
- `.env` / `.env.example`

> 全部改动仅发生在 `cc-haha-dev/docs/anthropic-skills-local-usage.md`（新增 1 个文档文件）。
> Only this doc was added. No core source touched.
