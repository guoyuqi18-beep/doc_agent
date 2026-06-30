# Claude Code Haha Self-Optimization Plan

> **Status:** Read-only static analysis based on the current repository state.
> **Scope:** This project is an unofficial local reconstruction of a third-party CLI
> experience that targets the Anthropic Messages API surface. All recommendations
> below are framed in terms of general maintenance, API compatibility, and Windows
> portability — not in terms of any sensitive upstream provenance. Treat the
> project as a research / internal-analysis artifact and audit any redistribution
> against the upstream vendor's terms before publishing a binary.
>
> **Intended audience:** Anyone maintaining this codebase who wants to know what
> to stabilize next, where the largest files are, and which risks are quietly
> inherited from the bundled code.
>
> **Out of scope:** Detailed refactors of `main.tsx` / `screens/REPL.tsx`,
> removal of feature flags, large rewrites of the API client, or any change that
> would pretend to a different provenance. See §11.

---

## 1. Executive Summary

The seven conclusions a maintainer should walk away with:

1. **There is zero automated test coverage** in the repository. No vitest,
   jest, or built-in bun:test runner, no test scripts in `package.json`, no
   `.eslintrc*` or `biome.json`. Every refactor is currently unverified by
   anything except the user's eyes. (See §3 #1, §7.)

2. **The startup chain is split across two entrypoints with a fragile bridge.**
   `bin/claude-haha` always loads `cli.tsx`; `package.json` `start` loads
   `start.ts`, which routes between `cli.tsx` and `localRecoveryCli.ts` based
   on `CLAUDE_CODE_FORCE_RECOVERY_CLI`. Windows users who call `bun start`
   get a different code path than macOS/Linux users invoking
   `./bin/claude-haha`. (See §3 #2, §4 P0‑1.)

3. **Two enormous single-file components dominate the TUI surface area.**
   `src/main.tsx` is ~4 690 lines and `src/screens/REPL.tsx` is ~5 002 lines.
   `src/utils/sessionStorage.ts` is ~5 105 lines. The maintenance cost of any
   one of these dwarf the rest of the project. (See §3 #3.)

4. **API "compatibility" is achieved by route branching, not protocol work.**
   `src/utils/model/providers.ts` decides between `firstParty`, `bedrock`,
   `vertex`, `foundry`; `src/services/api/claude.ts` switches between
   `BetaMessageStream` and a raw stream depending on `isFirstPartyAnthropic-
   BaseUrl()`. Setting `ANTHROPIC_BASE_URL` to anything other than
   `api.anthropic.com` (or `api-staging.anthropic.com`) puts the caller on
   the raw-stream code path, which has its own streaming, tool_use and
   usage semantics. MiniMax / OpenRouter / LiteLLM are *not* validated to be
   end-to-end compatible just because the SDK accepted the URL. (See §3 #4,
   §5.)

5. **Windows support is constrained by design choices, not just stubs.**
   The bash wrapper is a hard dependency for the unified entrypoint; Git
   Bash is the assumed shell environment; Computer Use, the Chrome native
   host, voice, and `@ant/claude-for-chrome-mcp` are macOS-first modules.
   `preload.ts` and `stubs/` cover the missing native bits with two tiny
   placeholders. (See §3 #5, §6 #8.)

6. **Stubs intentionally silence native code paths.** There are exactly two
   stubs: `stubs/ant-claude-for-chrome-mcp.ts` and `stubs/color-diff-napi.ts`.
   Every call through them silently no-ops. Any feature that relies on
   them — Chrome MCP, color diff rendering — will appear to work when it
   is in fact a no-op. (See §3 #6.)

7. **Permission, persistence, and telemetry layers are large but
   well-named.** The 5 105-line `sessionStorage.ts` and 2 002-line `auth.ts`
   (besides 1 817-line `config.ts`) carry the bulk of state. Telemetry is
   wired through OTel, Datadog, BigQuery, GrowthBook, and a first-party
   exporter — all gated by `DISABLE_TELEMETRY=1`, but a maintainer should
   confirm that gating actually short-circuits network calls and does not
   only redact. (See §3 #8.)

---

## 2. Current Architecture Baseline

A maintainer-facing picture of how the system hangs together right now,
based on what is actually on disk.

### 2.1 Runtime and entrypoints

| Concern | Mechanism |
| --- | --- |
| Runtime | Bun (`bunfig.toml` -> `preload = ["./preload.ts"]`). |
| Preload | `preload.ts` defines a `globalThis.MACRO` object with version, build time, feedback channel. Also defaults `CLAUDE_CODE_LOCAL_SKIP_REMOTE_PREFETCH=1`. |
| Bash wrapper | `bin/claude-haha` — short bash script that exec's `bun --env-file=.env ./src/entrypoints/cli.tsx` (or `localRecoveryCli.ts` when `CLAUDE_CODE_FORCE_RECOVERY_CLI=1`). |
| Node entry | `package.json` -> `bun run --env-file=.env ./src/entrypoints/start.ts`, which dispatches by env var to `cli.tsx` vs `localRecoveryCli.ts`. |
| Main TUI | `src/main.tsx`, which loads `screens/REPL.tsx`. |
| Setup | `src/setup.ts` runs the heavy initialization (settings, hooks, jobs, sinks, plugin prefetch). |
| Recovery CLI | `src/localRecoveryCli.ts` — minimal readline REPL that talks to the API directly via the Anthropic SDK. |
| Tool registry | `src/tools.ts` -> `src/tools/<Name>/<Name>.tsx`. |
| Slash commands | `src/commands.ts` -> `src/commands/<name>/...`. |
| Skills | `src/skills/bundledSkills.ts`, `loadSkillsDir.ts`. |

### 2.2 Conversation loop

* `screens/REPL.tsx` renders the prompt + transcript and dispatches user input
  to `useReplBridge` / `queueProcessor`.
* `src/Task.ts` and `src/tasks/` orchestrate the actual model call. The
  canonical engine is `src/QueryEngine.ts` which wraps the streaming
  generator `src/query.ts` (`query()`) and emits SDK-shaped messages.
* `src/query.ts` is itself a recursive async generator that:
  1. Builds a system prompt (`fetchSystemPromptParts`).
  2. Optionally runs microcompact, snip, autocompact, context-collapse, etc.
  3. Streams from `services/api/claude.ts` (the actual HTTP layer).
  4. Executes tools via `services/tools/toolOrchestration.ts` (or the
     streaming variant `StreamingToolExecutor`).
  5. Reads/writes via `utils/sessionStorage.ts` and re-enters.

### 2.3 Tool loop

* Tools declare a JSON schema, an `isEnabled()` predicate, and an
  `async call(input, context)` function.
* `QueryEngine` -> `query()` -> `runTools()` invokes `canUseTool()` first
  (`src/hooks/useCanUseTool.tsx`), then the tool itself. Failures are caught
  and converted into `tool_result` blocks. Long-running tools can be marked
  backgrounded and turn into `LocalShellTask` / `LocalAgentTask` /
  `InProcessTeammateTask`.

### 2.4 TUI rendering

* `ink/` is a fork-like terminal renderer (reconciler, layout, focus, keypress,
  parser, frame, instances). It looks similar to upstream Ink but local.
* `hooks/useGlobalKeybindings.tsx` registers global hotkeys; the resolver
  pattern lives in `keybindings/`.
* `useInput` flows from the parsed input stream through Ink's update path
  into React state.

### 2.5 Configuration and auth

* Env precedence in practice is: `.env` (via `bun --env-file=.env`) ->
  `process.env` (Shell) -> `~/.claude/settings.json` -> project-local
  `.claude/settings.json`. The README states "Env > .env > settings.json" but
  the spec actually runs in the opposite direction at runtime (Shell wins).
* `src/utils/auth.ts` (2002 lines) handles OAuth tokens, API key helpers,
  Bedrock / Vertex / Foundry credentials. `src/utils/config.ts` (1817 lines)
  merges and caches effective settings.
* `src/bootstrap/state.ts` holds singleton state (session id, app state, etc.).

### 2.6 Persistence

* `src/utils/sessionStorage.ts` (5105 lines) writes JSONL transcripts and
  recovers on resume. `src/services/SessionMemory/sessionMemory.ts` and
  `src/services/teamMemorySync/` are the memory infrastructure.

### 2.7 Stubs, preload, native fallback

* `stubs/ant-claude-for-chrome-mcp.ts` and `stubs/color-diff-napi.ts` are
  silently-no-op substitutes for native modules that the upstream build
  embeds. `tsconfig.json` `paths` maps the original package names onto
  these stubs.
* `preload.ts` defines a `MACRO` constant normally provided at build time,
  so the codebase can run from a checked-out tree instead of a compiled
  release.

---

## 3. Highest-Risk Areas

Eight to twelve fragile surfaces, sorted roughly by impact.

### 3.1 No automated tests, no lint config

* **Risk:** regressions, dead code, drift between code and documentation.
* **Why it matters:** `main.tsx` alone is 4 690 lines and changes to it
  cannot be verified without rerunning the entire CLI by hand. Same is
  true for `QueryEngine`, `sessionStorage`, the API client, and the
  keypress parser.
* **Related files:** every file under `src/`; `package.json`
  (`scripts` block has no `test`, `lint`, `typecheck`, `build`); absence
  of `vitest.config*`, `jest.config*`, `.eslintrc*`, `biome.json` in repo
  root.
* **Failure symptoms:** "It compiled, ship it." Behavior changes that only
  show up at runtime in production.
* **Mitigation:** see §7 — at minimum add `bun:test` smoke tests for the
  startup probe, the recovery CLI, and the keypress parser.

### 3.2 Two entrypoints, fragile routing

* **Risk:** Windows users hit `bun start` which runs `start.ts`; Unix
  users often run `./bin/claude-haha` which bypasses `start.ts` entirely
  and goes straight to `cli.tsx`. The two paths differ in early imports,
  profile checkpoints, and feature gating.
* **Why it matters:** the only TUI-level fallback (`CLAUDE_CODE_FORCE_
  RECOVERY_CLI=1`) is hidden behind different mechanisms in each entry.
  A patch that fixes a startup crash on `cli.tsx` will not be exercised by
  any CI because there is no CI.
* **Related files:** `bin/claude-haha`, `src/entrypoints/start.ts`,
  `src/entrypoints/cli.tsx`, `package.json` scripts.
* **Failure symptoms:** Linux wrappers report "TUI starts fine" while
  Windows users hit a path that calls `start.ts`, behaves differently.
* **Mitigation:** make a single canonical entry. Either always go through
  `start.ts` or never go through it. Document which one is canonical.

### 3.3 `main.tsx` / `screens/REPL.tsx` / `sessionStorage.ts` as monoliths

* **Risk:** every change touches a 4 000–5 000-line file with deep cross-
  module coupling. Mental cost of a focused fix is high; signal-to-noise
  for reviewers is low.
* **Why it matters:** the PR descriptions captured in source comments
  (e.g. `// biome-ignore-all assist/source/organizeImports: ANT-ONLY
  import markers must not be reordered`) suggest this code was ported in
  one piece from a large upstream tree. Further accumulation makes the
  project progressively harder to maintain.
* **Related files:** `src/main.tsx`, `src/screens/REPL.tsx`,
  `src/utils/sessionStorage.ts`, `src/QueryEngine.ts`,
  `src/services/api/claude.ts`.
* **Failure symptoms:** merge conflicts in any long-lived branch, large
  diffs for unrelated changes, hard onboarding for new contributors.
* **Mitigation:** *do not* mass-split in this sprint. Add lint / test
  scaffolding first; only re-shard once behaviour is captured in tests.
  See §4 P2-3.

### 3.4 Anthropic-compatible API assumed, not validated

* **Risk:** the README says "supports MiniMax / OpenRouter / LiteLLM", but
  the codebase actually only *routes* to a non-first-party raw stream when
  `ANTHROPIC_BASE_URL` is set; it does not validate that the upstream
  speaks the right streaming format, sends the right `usage` fields, or
  correctly handles `tool_use`/`tool_result` blocks.
* **Why it matters:** the most common runtime error reported in the
  README's FAQ is exactly "undefined is not an object (evaluating
  'usage.input_tokens')" — which implies the proxy returned an object
  the downstream code did not expect.
* **Related files:** `src/services/api/claude.ts`,
  `src/utils/model/providers.ts`, `src/hooks/useCanUseTool.tsx`,
  `src/services/api/logging.ts`, `src/services/api/errors.ts`,
  `docs/third-party-models.md`.
* **Failure symptoms:** silent truncation, dropped tool calls, false
  authentication errors, mispriced cost.
* **Mitigation:** see §5 — build a per-vendor compatibility matrix with
  smoke tests; make "unknown provider" fail loudly instead of bubbling
  up a useless object.

### 3.5 Windows is a second-class environment

* **Risk:** bash wrapper; macOS-only `modifiers-napi`; macOS-only iTerm/
  Terminal-app backup restoration; Computer Use only on macOS; voice
  keyterms / stream STT only on Darwin. `CLAUDE_CODE_GIT_BASH_PATH` and
  `CLAUDE_CODE_SHELL` in the example `.env` paper over this.
* **Why it matters:** README explicitly says "Windows: Computer Use,
  voice, sandbox unavailable". The CLI still ships, but users will be
  exposed to silent degradation unless gating is clear.
* **Related files:** `bin/claude-haha`, `src/utils/modifiers.ts`,
  `src/utils/appleTerminalBackup.ts`, `src/utils/iTermBackup.ts`,
  `src/utils/shell/`, `src/utils/findExecutable.ts`, `src/tools/Windows*`
  (if it exists — confirm before relying on it).
* **Failure symptoms:** confusing "this command is not supported" errors;
  Enter / Cmd keybinding misbehavior; PATH-derived `rg` fallback when
  vendor ripgrep is missing.
* **Mitigation:** put a single platform capability matrix in the docs;
  add `bun run doctor` smoke output that calls out missing platform
  capabilities before run.

### 3.6 Stubs intentionally no-op

* **Risk:** `stubs/ant-claude-for-chrome-mcp.ts` returns `{ connect:
  () => {} }` and `BROWSER_TOOLS = []`. `stubs/color-diff-napi.ts`
  returns `null` for both `render()` methods. Anyone relying on those
  modules will see behaviour matching a powered-down feature, not an
  explicit "not available" error.
* **Why it matters:** the README and `--print` mode mention
  `color-diff-napi` and Chrome MCP as features that "work". If a maintainer
  later wires them into a code path that assumed a real implementation,
  no error will surface — the tool will silently no-op.
* **Related files:** `tsconfig.json` `paths`, `preload.ts`,
  `stubs/*.ts`, anything that `import`s those modules.
* **Failure symptoms:** "the Chrome tool is missing", "the diff color
  is white" with no warning.
* **Mitigation:** make stubs throw a single tagged error class
  (e.g. `StubUnsupportedError`) at runtime when called for non-trivial
  operations, so consumers can detect the gap. Keep the silent no-op
  only as a TypeScript type bridge.

### 3.7 Permission and tool dispatch are intricate

* **Risk:** permission rules are encoded in two layers: per-tool
  `canUseTool()` (which itself reads rule matchers from
  `utils/permissions/`) and the registry-level deny-list in `tools.ts`.
  Drift between the two is the most likely way an undesired tool call
  gets through.
* **Why it matters:** every shell command runs with the user's credentials.
  A missing deny rule for `Bash` is much more severe than for an MCP tool.
* **Related files:** `src/hooks/useCanUseTool.tsx`,
  `src/tools/BashTool/bashPermissions.ts`,
  `src/tools/PowerShellTool/powershellPermissions.ts`,
  `src/utils/permissions/`, `src/tools.ts`.
* **Failure symptoms:** unexpected execution; "tool called even though I
  said don't"; missing class of command patterns being caught.
* **Mitigation:** consider an explicit "decision trace" log per turn,
  attached to the transcript; expose `tools list --permissions` style
  diagnostic.

### 3.8 Session storage and history corruption

* **Risk:** `sessionStorage.ts` is 5 105 lines and the resume / rewind /
  snip features all write to the same JSONL stream. A single bad write
  invalidates the whole transcript.
* **Why it matters:** `--resume` fails silently if the file is corrupt;
  the user loses context for the entire conversation.
* **Related files:** `src/utils/sessionStorage.ts`,
  `src/utils/sessionStoragePortable.ts`, `src/utils/sessionRestore.ts`,
  `src/services/SessionMemory/sessionMemory.ts`.
* **Failure symptoms:** "No conversation found" with no recovery path;
  duplicated messages after a crash mid-write.
* **Mitigation:** atomic-rename writes; checksum per line; a
  `bun run doctor` step that verifies the last N transcripts.

### 3.9 MCP / plugins / LSP fail-open

* **Risk:** `services/mcp/`, `plugins/`, `services/lsp/` are all
  background-loaded. A misbehaving plugin should not take the TUI down
  but a current code path may pass exceptions up.
* **Why it matters:** every MCP server is untrusted code. If a crash in
  one MCP transport aborts the harness, every user sees "the CLI just
  died".
* **Related files:** `src/services/mcp/`, `src/utils/plugins/`,
  `src/services/lsp/`, `src/hooks/useMergedTools.tsx`,
  `src/tools/MCPTool/`.
* **Failure symptoms:** sessions disappear mid-tool-call; UI freezes
  because Ink cannot recover a thrown child.
* **Mitigation:** wrap each MCP / plugin loader in an explicit try/catch
  boundary; add a "kill plugin" knob in the REPL.

### 3.10 Telemetry is on by default unless explicitly disabled

* **Risk:** analytics index dispatches to GrowthBook, Datadog, BigQuery,
  OTel, a first-party exporter, and a sink killswitch (see
  `src/services/analytics/`). `DISABLE_TELEMETRY=1` gates some of these
  but the wiring is non-trivial; a partial kill might leak events.
* **Why it matters:** even a single stray event leaks host information
  (model id, feature flags, prompt length) to whatever upstream collector
  is configured. Privacy posture is hard to verify without reading each
  exporter.
* **Related files:** `src/services/analytics/index.ts`,
  `src/services/analytics/sink.ts`, `src/services/analytics/sinkKillswitch.ts`,
  `src/services/analytics/firstPartyEventLogger.ts`,
  `src/services/analytics/datadog.ts`,
  `src/services/analytics/bigqueryExporter.ts` (under `src/utils/telemetry/`).
* **Failure symptoms:** "I disabled telemetry but traffic still flows".
* **Mitigation:** add an explicit "telemetry OFF" smoke test that asserts
  no outbound sockets are opened.

### 3.11 Single `.env` file with potential secrets

* **Risk:** the on-disk `.env` contains an `ANTHROPIC_AUTH_TOKEN` value.
  This file is *not* in `.gitignore` based on its presence in the working
  tree. If the project is published as a remote, that token could leak.
* **Why it matters:** not a code risk — a hygiene risk. Maintainers
  should not commit `.env`.
* **Related files:** `.env`, `.gitignore`.
* **Failure symptoms:** tokens ending up in commits / pushed branches.
* **Mitigation:** confirm `.env` is in `.gitignore`; ship an `.env.example`
  template; document the rotate procedure.

### 3.12 Bridge / remote / supervisor modules are very large

* **Risk:** `src/bridge/bridgeMain.ts` is 2 999 lines and full of
  supervisor / token / WebSocket logic. This is also the area where
  PII flows most. A bug here can leak session content to whichever
  upstream bridge host is configured.
* **Why it matters:** the bridge is a remote control surface; if it is
  enabled (`BRIDGE_MODE` flag, GrowthBook kill-switch), users may not
  realize their terminal is being served.
* **Related files:** `src/bridge/*`, `src/services/remoteManagedSettings/`,
  `src/utils/claudeInChrome/`.
* **Failure symptoms:** unexpected network sockets; login prompts when
  the user did not initiate them.
* **Mitigation:** gate the bridge behind an explicit CLI flag; verify
  that `BRIDGE_MODE=0` truly disables it; document the security model.

---

## 4. Optimization Roadmap (P0 / P1 / P2 / P3)

### P0-1. Stabilize the startup chain and make one canonical entry

**Problem.** Two startup paths (`bin/claude-haha` vs `package.json` start)
diverge. `bin/claude-haha` bypasses `start.ts`; `bun start` does not.
Windows users are forced into one path; macOS/Linux users tend to use the
other.

**Why now.** This is the single biggest source of "works on my machine"
reports, and any later patch to either path is not exercised unless a
maintainer tests both.

**Proposed approach.**

* Make `start.ts` the only entrypoint the wrapper script ever calls.
* Move the bash wrapper to `exec bun --env-file=.env ./src/entrypoints/
  start.ts "$@"`.
* Keep `CLAUDE_CODE_FORCE_RECOVERY_CLI=1` honored inside `start.ts`.
* Add an `import.meta.url`-style probe that confirms the entry script
  loaded correctly (e.g. log a single `start_init` event when MACRO is
  populated).

**Files likely involved.**

* `bin/claude-haha`
* `src/entrypoints/start.ts`
* `src/entrypoints/cli.tsx`
* `package.json` (`scripts`, keep `bun start` and `bun run claude-haha`
  pointing at the same target)

**Expected impact.** Fewer divergent behaviour reports; one place to add
profiling checkpoints.

**Risk.** If `start.ts` does anything different on its happy path (it
already does — `--daemon-worker`, `--claude-in-chrome-mcp` fast paths),
the bash wrapper may regress on those.

**Validation.**

* `bun --env-file=.env ./src/entrypoints/start.ts --version` prints version
  and exits without Ink.
* `./bin/claude-haha --version` produces identical output.
* `CLAUDE_CODE_FORCE_RECOVERY_CLI=1 ./bin/claude-haha --help` shows the
  recovery CLI help.

**Rollback.** Revert the wrapper to call `cli.tsx` directly. No
upstream should depend on `start.ts` semantics because nothing else
calls it.

---

### P0-2. Add a minimum-viable test harness (`bun:test`)

**Problem.** Zero automated tests anywhere in the project. Refactors of
`QueryEngine`, `sessionStorage`, the keypress parser, the API client, and
the tool registry are unverified.

**Why now.** Every later optimization depends on tests existing to bound
the risk of change.

**Proposed approach.**

* Adopt `bun:test` (already shipped with Bun).
* Add `package.json` scripts: `test`, `test:smoke`, `test:api`.
* Add three minimal test files:
  * `src/__tests__/startup.smoke.test.ts` — asserts `start.ts --version`
    produces expected output and exits 0.
  * `src/__tests__/recoveryCli.smoke.test.ts` — spawns the local recovery
    CLI with a fake API endpoint and asserts it survives invalid input.
  * `src/__tests__/parse-keypress.test.ts` — exercises a hand-written set
    of CSI sequences against the parser, asserting key events.
* Wire a non-required `bun run test` as part of the developer flow, but
  do not block development on green CI (there is no CI yet).

**Files likely involved.** New files only; `package.json` updates;
`tsconfig.json` may need a test type include.

**Expected impact.** Confidence to refactor; a regression baseline.

**Risk.** Some modules export "live" singletons that don't import cleanly
under bun:test (e.g. `bootstrap/state.ts`). Plan for a `// @ts-expect-error`
style escape hatch for one or two tests, with TODOs.

**Validation.** `bun test` runs without throwing; all three smoke tests
pass.

**Rollback.** Remove the new files; remove the test scripts. Source code
is untouched.

---

### P0-3. Anthropic-compatible / third-party provider compatibility diagnostics

**Problem.** Users assume that setting `ANTHROPIC_BASE_URL` to a
third-party endpoint is enough; the code does not validate protocol
fidelity on streaming, `usage`, `tool_use` blocks, etc.

**Why now.** Every user running a non-Anthropic model hits this. The
README FAQ already shows the canonical error message.

**Proposed approach.**

* Add a `providers.ts` companion file `src/utils/model/providerCompat.ts`
  that records, per known-vendor (MiniMax, OpenRouter, LiteLLM default,
  etc.), the observed deviances from the canonical Anthropic protocol
  (missing fields, alternate field names, header requirements).
* At `services/api/claude.ts` request boundary, if the base URL is not
  `firstParty`, surface a one-line startup warning: "Non-first-party URL
  detected; this build has only been smoke-tested against <list>."
* Surface a `bun run doctor` flag that audits the base URL config and
  reports known incompatibilities.

**Files likely involved.**

* `src/utils/model/providers.ts` (new file)
* `src/services/api/claude.ts` (one-line warning + structured branch)
* `src/screens/Doctor.tsx` (extend)
* `src/commands/doctor/` (extend)
* `docs/third-party-models.md`

**Expected impact.** Fewer "why is `usage.input_tokens` undefined" issues,
more honest docs.

**Risk.** Marketing says "supports any Anthropic-compatible API". The
plan recommendation is to *soften* that wording without removing it.

**Validation.** A scripted scenario: set `ANTHROPIC_BASE_URL` to a
deliberately-broken URL, run `bun run doctor`, verify the warning is
emitted without an exception being thrown.

**Rollback.** Remove the startup warning; revert `providers.ts` to its
single-purpose state.

---

### P0-4. Platform capability matrix

**Problem.** A maintainer reading the codebase cannot easily answer
"does this work on Windows?"; the answer is scattered across tool-name
files, the `.env`, and the README.

**Why now.** Several features (Computer Use, voice, Chrome MCP) silently
no-op on Windows. Without a single source of truth, "open a bug" turns
into a source dive.

**Proposed approach.**

* Add `src/utils/platform/capabilities.ts` that exports
  `getPlatformCapabilities()` returning a typed record of which features
  are usable (`{ computerUse, voice, chromeMCP, sandboxRipgrep,
  autoUpdater, ideIntegration }`).
* Each capability gate (`feature('CHICAGO_MCP')`, `isFirstPartyAnthropic
  BaseUrl()`, etc.) reads from this single source.
* `bun run doctor` prints the matrix in plain text.

**Files likely involved.**

* `src/utils/platform/` (new file)
* `src/utils/platform.ts` (refactor to delegate)
* `src/utils/voice/*.ts` (consult matrix)
* `src/utils/claudeInChrome/` (consult matrix)
* `src/utils/computerUse/` (consult matrix)
* `src/screens/Doctor.tsx`

**Expected impact.** Maintainer clarity; "feature works on platform X"
becomes mechanically checkable.

**Risk.** Behavior change for any feature that was previously quietly
gated. Plan for a feature flag `STRICT_PLATFORM_GATE` that lets the
maintainer release the change as opt-in for one cycle.

**Validation.** Doctor output lists `voice: false` on Windows; manual
test confirms the runtime no-ops match the matrix.

**Rollback.** Guard with the flag. Remove or default the flag off.

---

### P0-5. Telemetry inspection surface

**Problem.** Telemetry spans at least five exporters
(`datadog.ts`, `bigqueryExporter.ts`, `firstPartyEventLogger.ts`,
`firstPartyEventLoggingExporter.ts`, OTel under `utils/telemetry/`)
behind a single `DISABLE_TELEMETRY` kill-switch plus per-exporter
envs. Maintainers cannot audit which exporters are actually firing.

**Why now.** Privacy posture is a recurring question for any local
reconstruction of a hosted CLI; the only honest answer is "run it and
watch the network".

**Proposed approach.**

* Add a structured "analytics plan" record at startup, written to
  stderr once, listing each exporter, whether it is enabled, and the
  gating env var.
* Add `bun run doctor` output that lists enabled exporters with the
  exact env-var each one consumed.
* Add a unit test asserting that the record matches the env vars on a
  synthetic env.

**Files likely involved.**

* `src/services/analytics/index.ts` (record as a side effect of `initSinks`)
* `src/utils/sinks.ts`
* `src/commands/doctor/` (report)
* `src/screens/Doctor.tsx`

**Expected impact.** Auditable privacy posture; simpler compliance
question for anyone shipping a binary.

**Risk.** Slight startup slowdown if the record is verbose. Plan to gate
the record itself on a `--verbose-startup` flag.

**Validation.** Run `bun run doctor` with `DISABLE_TELEMETRY=1`. Confirm
the record shows "datadog=disabled, bigquery=disabled, otel=disabled,
firstParty=disabled".

**Rollback.** Drop the startup record; keep the doctor output only.

---

### P1-1. Capture the conversation-loop invariants in tests

**Problem.** `QueryEngine.ts` (1295 lines) and `query.ts` (1729 lines) are
the central conversation loop. Behavior is described in long block
comments (e.g. the "rules of thinking" fairy-tale preamble). No code
presently pins that behavior down to a test.

**Why now.** A regression here breaks the entire product. P0-2 enables
this with the harness; P1-1 fills in real tests.

**Proposed approach.**

* Add black-box tests that drive `QueryEngine.submitMessage()` against a
  mock model adapter (a stub function returning pre-canned events).
* Pin down at least these invariants:
  * `error_during_execution` is yielded only when `isResultSuccessful`
    returns false.
  * `stop_reason` is captured from `message_delta`, not
    `content_block_stop`.
  * Compaction produces a `compact_boundary` system message.
  * Snip compaction honors `force=false` (no-op unless `force=true`).
* Make the tests run against the *exported* behavior, not internal
  types, so refactors of internals stay green.

**Files likely involved.** New test files under
`src/__tests__/engine/*.test.ts`; mocking utility under
`src/__tests__/_helpers/`.

**Expected impact.** Safe refactor surface; documentation-by-test.

**Risk.** Internal types may change without changing exported behavior,
so multiple test files may need edits. Plan to keep them small.

**Validation.** `bun test src/__tests__/engine/` returns 0.

**Rollback.** Delete the test files; no source change.

---

### P1-2. Build the API compatibility matrix

**Problem.** §3.4 / §5 spells out the unknown-compatibility surface.

**Why now.** Once P0-3's warning is in place, users will ask "which
vendors do you actually support?". There needs to be an answer backed by
data, not by docs.

**Proposed approach.**

* Pick three high-priority vendor profiles (MiniMax Anthropic-style,
  OpenRouter Anthropic-style, LiteLLM-in-front-of-OpenAI).
* For each, capture a smoke transcript:
  * A single non-tool round-trip succeeds.
  * A single tool call round-trip succeeds.
  * `usage` and `cache_*` fields are populated (or at least absent in
    a known way).
* Encode as one binary that runs in headless mode against each vendor
  and writes a JSON summary.
* Render the matrix in `docs/`.

**Files likely involved.**

* `src/localRecoveryCli.ts` (extend with a "matrix runner" subcommand)
* new shell helper script under `scripts/` (probing only, not in repo
  source)
* `docs/api-compat.md` (new file)

**Expected impact.** Honest compatibility statement; users can pick a
vendor with confidence.

**Risk.** "We are not responsible for third-party behavior" tension with
"works with all providers" wording.

**Validation.** See §7 — third-party API compatibility test.

**Rollback.** Delete the matrix runner; revert the docs page.

---

### P1-3. Add a Windows shell fallback path to start.ts

**Problem.** Windows users hit a binary (Bun) that does not natively
have a useful shell, and the project assumes Git Bash. When Git Bash is
missing, error messages are confusing.

**Why now.** Anyone adopting this on a fresh Windows box will trip on
this first.

**Proposed approach.**

* In `start.ts`, before `enableConfigs()`, run a small probe that
  resolves `CLAUDE_CODE_GIT_BASH_PATH` -> `$PATH` bash -> fail.
* Emit a structured "shell_status" record into the doctor output.
* Add a single `--shell` override for power users.

**Files likely involved.**

* `src/entrypoints/start.ts`
* `src/utils/shell/shellToolUtils.ts` (a `resolveShell()` helper)
* `src/screens/Doctor.tsx` (extend)
* `src/commands/doctor/` (extend)

**Expected impact.** Consistent Windows diagnostics; fewer
"bash not found" tickets.

**Risk.** Do not change the default shell selection logic; only add a
new informative step.

**Validation.** `bun run doctor` on Windows without Git Bash; expect a
clear remediation hint.

**Rollback.** Drop the probe; drop the doctor output extension.

---

### P1-4. Shrink `sessionStorage.ts` by extracting two helpers

**Problem.** `sessionStorage.ts` is 5 105 lines. Long-term
maintainability depends on not letting it grow further.

**Why now.** Any future feature (rewind, snip, recovery) is going to
add more code on top. A modest, surgical split makes that tolerable.

**Proposed approach.**

* Extract `sessionStoragePortable.ts` (already exists, 169 lines) to
  own *all* filesystem I/O for the transcript. Inline
  serializationhelpers from `sessionStorage.ts` into it.
* Extract a new `transactSessionWrite.ts` that owns the atomic-rename
  semantics; have `sessionStorage.ts` call it.
* Do not change behavior; only structure.

**Files likely involved.** `src/utils/sessionStorage.ts`,
`src/utils/sessionStoragePortable.ts`,
new `src/utils/transactSessionWrite.ts`.

**Expected impact.** Slightly easier diff review; clearer mental model.

**Risk.** A subtle change in error type or write ordering could break
resume. Guard with characterizations tests in P1-1.

**Validation.** Existing resume path (`--resume`) still passes a smoke
test against a known good transcript.

**Rollback.** Re-merge the helpers back into `sessionStorage.ts`.

---

### P2-1. Split `main.tsx` into scaffold + TUI root

**Problem.** `main.tsx` is 4 690 lines (large single file).

**Why now.** New contributors cannot read this file in one sitting.
But splitting without tests is risky — wait until P0‑2 / P1‑1 are in.

**Proposed approach.**

* Split along the existing comment-block seams: CLI argument parsing
  (~700 lines), profile / checkpoint setup, plugin prefetch, then the
  main render.
* Do not split `screens/REPL.tsx` in this sprint.

**Files likely involved.** `src/main.tsx`, possibly new files like
`src/main/args.ts`, `src/main/render.tsx`.

**Expected impact.** Slightly faster onboarding; slightly safer diffs.

**Risk.** Many side effects; module-level state in `main.tsx`
(e.g. `bootstrap/state.ts` writes). Plan for a single PR, gated by a
behavior flag.

**Validation.** `bun test` (P0‑2) passes; manual smoke of
`./bin/claude-haha`.

**Rollback.** Re-merge into `main.tsx`. Plenty of git history to track.

---

### P2-2. Sharpen stub error semantics

**Problem.** §3.6 — the two existing stubs silently no-op.

**Why now.** The sooner consumers wire in `StubUnsupportedError` checks,
the sooner we can detect regressions where real native modules are
required.

**Proposed approach.**

* Change `stubs/ant-claude-for-chrome-mcp.ts` and
  `stubs/color-diff-napi.ts` to throw a tagged `StubUnsupportedError`
  from any `render()` / `connect()` method.
* Adjust consumers to catch and degrade gracefully (one place: the
  diff render path; one place: the Chrome MCP startup).

**Files likely involved.** Both stubs; a diff-renderer consumer in
`src/utils/diff.ts` or wherever the consumer lives; the bridge.

**Expected impact.** Loud failures instead of silent no-ops.

**Risk.** Some downstream code currently relies on the no-op. Audit
before changing.

**Validation.** Manual smoke of `--print -p "test"` should pass even
with the new errors thrown.

**Rollback.** Restore silent no-op.

---

### P2-3. Add per-provider usage normalization

**Problem.** When `isFirstPartyAnthropicBaseUrl()` is false, usage
accounting is brittle.

**Why now.** Only after P0-3 are we confident enough about vendor
profiles to write the normalizer.

**Proposed approach.**

* Add a small adapter in `services/api/logging.ts` (or a new
  `providerUsage.ts`) that maps known-vendor usage shapes
  (`input_tokens` vs `prompt_tokens`, etc.) into the canonical
  Anthropic shape, with explicit "unknown" markers when fields are
  missing.

**Files likely involved.** `src/services/api/logging.ts`,
`src/utils/model/providerCompat.ts` (P0‑3),
new `src/utils/model/providerUsage.ts`.

**Expected impact.** Cost tracking is honest on non-first-party URLs.

**Risk.** Marking a field "unknown" instead of guessing may regress a
UI that *was* displaying a number.

**Validation.** Compare cost summary on Anthropic direct vs OpenRouter
Anthropic-style in `--print` mode.

**Rollback.** Disable the adapter via feature flag.

---

### P2-4. Add a `bun run doctor` baseline command

**Problem.** The repository has `src/commands/doctor/` but no first-class
`scripts.doctor` entry. Maintainers and end users want a single command
to verify a healthy local install.

**Why now.** Low-risk, high-trust surface.

**Proposed approach.**

* Add `bun run doctor` to `package.json`.
* Make `src/screens/Doctor.tsx` a stable, non-tty-mode reporter
  (i.e. plain stdout) so it can be piped.
* Cover startup-path resolution, shell, ripgrep, Bash/PowerShell tool
  enablement, native stub usage, telemetry exporter status, MCP-socket
  reachability.

**Files likely involved.** `src/commands/doctor/`,
`src/screens/Doctor.tsx`, `package.json`.

**Expected impact.** Lower support burden; faster "is it just me?" triage.

**Risk.** Surface bloat — the doctor should report only what it can
verify, not what's "expected". A noisy doctor is worse than no doctor.

**Validation.** Doctor runs `bun run doctor` prints a clean table on a
healthy Windows + Git Bash install.

**Rollback.** Drop the script and the stdout mode.

---

### P2-5. Repository hygiene: `.gitignore`, `.env.example`, license

**Problem.** `.env` exists in the repo root with real-looking secrets.
No `.gitignore` mention of it is verified; no `.env.example` template
exists alongside `.env`.

**Why now.** Adding `.gitignore` and `.env.example` is a one-PR hygiene
fix.

**Proposed approach.**

* Confirm `.env` is in `.gitignore`.
* Add `.env.example` containing only keys, no values.
* Confirm `node_modules`, `bun.lock` (or remove from ignore list),
  `bunfig.local.toml` if present, are ignored consistently.

**Files likely involved.** `.gitignore`, new `.env.example`.

**Expected impact.** Hygiene baseline.

**Risk.** If `.env` was never tracked, this is invisible; if it was
tracked, removing it requires history rewriting — do not rewrite.

**Validation.** `git check-ignore .env` returns 0; if not a git repo,
manual file inspection.

**Rollback.** Drop the `.env.example` file.

---

### P3-1. Optional: extract `ink/` into a versioned subtree

**Problem.** `ink/` looks like a fork; it is bundled into the source
tree, not a dependency.

**Why now.** If it diverges from upstream later, a subtree-merge
strategy gives an exit ramp.

**Proposed approach.**

* Identify the upstream tag the fork was based on (likely git history
  inside `ink/`'s banner comments).
* Add a `scripts/sync-ink.sh` that fetches and diffs; document it in
  `docs/`.

**Files likely involved.** New `scripts/sync-ink.sh`, `docs/ink.md`.

**Expected impact.** Future syncs become a one-liner.

**Risk.** Diverging functionality may resist merge. Not blocking.

**Validation.** The script is a thin shell; not validated in this
plan.

**Rollback.** Delete the script and doc.

---

### P3-2. Optional: extract bridge / remote into a versioned subtree

Same rationale as P3-1, applied to `src/bridge/`.

**Files likely involved.** New `scripts/sync-bridge.sh`.

**Validation.** Documentation only.

---

### P3-3. Optional: telemetry exporter plug-in interface

**Problem.** Each exporter is hand-wired.

**Why now.** Not soon — only after P0-5 / P2-4 land and the analytics
boundary is stable.

**Proposed approach.**

* Add a typed `AnalyticsExporter` interface; convert each exporter
  to implement it.

**Validation.** Existing tests still pass.

---

## 5. Anthropic-Compatible API Compatibility Matrix

> "Required?" reflects what the repository code currently *relies on* —
> not a guarantee from any vendor.

| Capability                    | Required?                  | Current risk                                                      | Files to inspect                                          | Validation idea                                                                                   |
| ----------------------------- | -------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Messages API schema           | Yes                        | Vendors that add fields are ignored; missing fields break parser. | `src/services/api/claude.ts`, `src/types/message.ts`      | Send a hand-crafted JSON event sequence; assert assistant content blocks parse.                   |
| Streaming chunks              | Yes                        | Each non-first-party URL falls onto the raw stream path; partial-JSON differences compound. | `src/services/api/claude.ts`, `src/utils/stream.ts`        | Replay a captured SSE stream from each vendor; verify header parsing.                              |
| `tool_use`                    | Yes                        | Many providers wrap tool calls in non-Anthropic JSON; mismatched field names silently lost. | `src/services/api/claude.ts`, `src/hooks/useCanUseTool.tsx`, `src/tools.ts` | Issue a tool call; assert SDK sees `tool_use` blocks matching the schema.                          |
| `tool_result`                 | Yes                        | Echo of `tool_use_id` mismatches cause the model to see broken turns. | `src/services/api/claude.ts`, `src/utils/messages.ts`      | Same as above, verify round trip.                                                                  |
| `stop_reason`                 | Yes                        | Captured from `message_delta` in the SDK; raw stream may surface earlier. | `src/QueryEngine.ts`, `src/services/api/claude.ts`         | Assert captured `stop_reason` matches the model's actual end-of-turn.                              |
| `usage` tokens                | Recommended                | Missing fields crash downstream cost logic; README's canonical error. | `src/services/api/logging.ts`, `src/services/api/claude.ts` | Replay a known vendor stream with `usage.input_tokens` absent; assert graceful degradation.       |
| System prompt                 | Yes                        | Vendors occasionally ignore `system`; emulator behaviour differs. | `src/utils/systemPrompt.ts`, `src/utils/api.ts`            | Send a system prompt; verify the assistant honors it.                                              |
| `cache_control`               | Optional / model-dependent | Cache headers not honoured by all vendors; cost histogram wrong.   | `src/services/api/claude.ts`, `src/utils/api.ts`           | Run a repeated prompt; observe cache headers.                                                       |
| Thinking / extended reasoning | Optional / model-dependent | Anthropic-specific signature blocks; non-Anthropic vendors ignore. | `src/utils/thinking.ts`, `src/services/api/claude.ts`      | Verify thinking blocks are stripped before sending back to a non-Anthropic model.                  |
| `max_tokens` behavior         | Yes                        | Non-Anthropic may ignore or silently truncate.                    | `src/utils/context.ts`, `src/services/api/claude.ts`       | Issue a long prompt; compare actual output length with `max_tokens`.                              |

**Specific warning.**

Setting `ANTHROPIC_BASE_URL` does **not** mean compatibility is achieved.
The classifier in `src/utils/model/providers.ts` only confirms whether the
URL is one of two first-party hosts. Anything else falls onto the
"non-firstParty" code path in `src/services/api/claude.ts`. Whether that
path actually works for a given vendor depends on:

1. Whether the vendor preserves the Anthropic streaming chunk format.
2. Whether `usage.input_tokens` / `usage.output_tokens` are populated.
3. Whether `tool_use` blocks use Anthropic's wire shape.
4. Whether the vendor requires extra `anthropic-version` or `beta`
   headers.

A maintainer should treat compatibility as per-vendor, not per-URL.

---

## 6. Maintainer File Map

> "I want to fix X; where do I look?"

| Goal                      | Primary files                                                                                                  | Secondary files                                                                                                       | Notes                                                                                                                   |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Fix startup               | `bin/claude-haha`, `src/entrypoints/start.ts`, `src/entrypoints/cli.tsx`                                       | `package.json`, `src/setup.ts`                                                                                       | Single canonical entry only after P0‑1.                                                                                 |
| Fix API compatibility     | `src/services/api/claude.ts`, `src/utils/model/providers.ts`                                                    | `src/utils/model/model.ts`, `src/services/api/errors.ts`, `src/services/api/logging.ts`                              | See §5; don't trust the SDK round-trip.                                                                                |
| Fix tool calling          | `src/tools.ts`, `src/tools/<Name>/<Name>.tsx`, `src/hooks/useCanUseTool.tsx`                                    | `src/tools/AgentTool/`, `src/services/tools/toolOrchestration.ts`, `src/services/tools/StreamingToolExecutor.ts`      | Permission rule in two layers; check both.                                                                              |
| Fix TUI input             | `src/ink/parse-keypress.ts`, `src/hooks/useGlobalKeybindings.tsx`, `src/hooks/useInputBuffer.ts`                | `src/keybindings/`, `src/components/TextInput.tsx`                                                                    | The keypress parser is its own thing; changes need end-to-end TUI testing.                                              |
| Add slash command         | `src/commands.ts`, `src/commands/<name>/index.ts`, `src/types/command.ts`                                       | `src/utils/slashCommandParsing.ts`                                                                                    | Lazy shims via `require` for some entries; check feature flags first.                                                   |
| Add skill                 | `src/skills/bundledSkills.ts`, `src/skills/<name>/SKILL.md`                                                     | `src/skills/loadSkillsDir.ts`, `src/utils/skills/`                                                                    | Bundled skills list is auto-imported; verify cache invalidation hooks.                                                  |
| Improve Windows support   | `src/utils/platform.ts`, `src/utils/shell/`, `src/utils/windowsPaths.ts`                                         | `bin/claude-haha`, `src/utils/Shell.ts`, `src/tools/PowerShellTool/`                                                  | Section §3.5: many macOS-only modules; consult platform capability matrix once P0‑4 lands.                              |
| Improve telemetry/privacy | `src/services/analytics/`, `src/utils/telemetry/`, `src/utils/sinks.ts`                                          | `src/services/analytics/sink.ts`, `src/services/analytics/sinkKillswitch.ts`                                          | The kill-switch is not a single switch. Plan for P0‑5.                                                                  |
| Improve persistence       | `src/utils/sessionStorage.ts`, `src/services/SessionMemory/`, `src/services/teamMemorySync/`                    | `src/utils/sessionStoragePortable.ts`, `src/utils/transcriptSearch.ts`                                                 | Pain area; see P1‑4.                                                                                                    |
| Diagnose `--resume`       | `src/utils/sessionRestore.ts`, `src/utils/sessionStorage.ts`                                                    | `src/utils/sessionIngressAuth.ts`                                                                                     | `--resume` failures often originate here.                                                                              |
| Diagnostic command        | `src/commands/doctor/`, `src/screens/Doctor.tsx`                                                                | `src/utils/preflightChecks.tsx`                                                                                       | Reach for `bun run doctor` early when triaging.                                                                        |

---

## 7. Test and Verification Plan

Twelve layers of test. "Need to add" means no harness exists yet; that
gap is exactly what P0‑2 addresses.

### 7.1 Static checks

* **Purpose:** Catch obviously broken syntax.
* **Suggested command:** `bun build --target=bun ./src/entrypoints/start.ts --no-bundle --outdir=/tmp/out 2>&1 | head` — needs Bun; do not commit the output dir.
* **Expected result:** Build succeeds with no errors.
* **Failure signal:** Build error includes file + line.

### 7.2 Typecheck

* **Purpose:** Catch type drift.
* **Suggested command:** Need to add — `tsc --noEmit` or `bun --bun tsc --noEmit`.
* **Expected result:** No `error TSxxxx`.
* **Failure signal:** Any `error TS` line.

### 7.3 Build

* **Purpose:** Catch module-resolution breakage; smoke a binary-ish path.
* **Suggested command:** Need to add — `bun build ./src/entrypoints/start.ts --target=bun --outdir=build`.
* **Expected result:** `build/start.js` exists.
* **Failure signal:** Missing module.

### 7.4 Startup smoke test

* **Purpose:** P0‑1 regression guard.
* **Suggested command:** `bun --env-file=.env ./src/entrypoints/start.ts --version`.
* **Expected result:** Prints version (`999.0.0-local` or set) and exits 0.
* **Failure signal:** Non-zero exit or stack trace.

### 7.5 Recovery CLI smoke test

* **Purpose:** Recovery mode is the fallback.
* **Suggested command:** `CLAUDE_CODE_FORCE_RECOVERY_CLI=1 bun --env-file=.env ./src/entrypoints/start.ts --help`.
* **Expected result:** Help text shows `Local recovery mode` line.
* **Failure signal:** Stack trace or no help text.

### 7.6 TUI input test

* **Purpose:** Parse keypress regressions.
* **Suggested command:** Need to add — `bun test src/__tests__/parse-keypress.test.ts`.
* **Expected result:** All cases pass.
* **Failure signal:** Any failure shows which CSI sequence broke.

### 7.7 Print mode test

* **Purpose:** `--print` path.
* **Suggested command:** `echo "" | ./bin/claude-haha -p 2>&1 | head`.
* **Expected result:** Helpful missing-config error, exit code 1.
* **Failure signal:** Crash with stack trace.

### 7.8 Tool call test

* **Purpose:** Single Bash tool round-trip against a real or stub model.
* **Suggested command:** Need to add — headless `scripts/toolcall.smoke.ts`.
* **Expected result:** `tool_use` block followed by `tool_result` block.
* **Failure signal:** Stream stalls or no `tool_use` observed.

### 7.9 Sub-agent test

* **Purpose:** Verify multi-agent path.
* **Suggested command:** Need to add.
* **Expected result:** Spawned sub-agent yields an assistant message and exits.
* **Failure signal:** Hangs or never returns.

### 7.10 MCP / plugin test

* **Purpose:** Plugin loader fault tolerance.
* **Suggested command:** Need to add — spawn a deliberate-crashing MCP, expect session to survive.
* **Expected result:** Error logged; session continues.
* **Failure signal:** Process exits unexpectedly.

### 7.11 Windows-specific test

* **Purpose:** Validate platform capability matrix.
* **Suggested command:** `bun run doctor` (after P2‑4) on Windows.
* **Expected result:** Voice = `false`, Computer Use = `false`, etc.
* **Failure signal:** Crash, or matrix missing key capabilities.

### 7.12 Third-party API compatibility test

* **Purpose:** Per-vendor smoke.
* **Suggested command:** Need to add — vendor-environment-runner script.
* **Expected result:** A small JSON compatibility report.
* **Failure signal:** Missing fields.

---

## 8. Security, Compliance, and Privacy Notes

This is an **unofficial local reconstruction** of a third-party CLI
experience. The original material it is based on has a **sensitive
provenance** that the maintainer should treat with care.

* **Redistribution risk.** Any publication of binaries built from this
  source tree must be checked against the upstream vendor's terms.
  Don't claim official endorsement.
* **Telemetry posture.** Multiple analytics paths exist
  (`datadog.ts`, `first-party`, OTel, GrowthBook). The
  `DISABLE_TELEMETRY` env var should be respected; verify by
  P0‑5's analytics plan output.
* **API key handling.** `.env` contains tokens; git hygiene must keep
  it out of commits (see P2‑5).
* **Local file access risk.** Permission defaults depend on
  `useCanUseTool` reading from config and the user's `claude.md`. A
  configuration mistake (e.g. permissive `claude.md`) grants access to
  whatever the user can see. Document the default-deny posture.
* **Tool permission risk.** Bash / PowerShell tools can execute
  anything. Stubs (`color-diff-napi`, `ant-claude-for-chrome-mcp`)
  silently no-op; treat them as "feature unavailable", never "feature
  available, empty result".
* **MCP / plugin supply-chain risk.** MCP servers are arbitrary code.
  Failure isolation (P1 of §3) is the only guard.
* **Bridge / remote risk.** `src/bridge/bridgeMain.ts` is 2 999
  lines and represents a remote control surface. Default-off is the
  right posture; document the kill-switch clearly.
* **Voice / audio risk.** Microphone capture is host OS-mediated;
  reading `src/utils/voice/*` should confirm no audio is uploaded
  without explicit consent.

Neutral phrasing checklist for any new docs:

* Call this project "unofficial local reconstruction".
* Avoid "leak", "leaked", "stolen", "exposed" anywhere user-visible.
* Avoid commentary on the upstream incident.
* Treat the upstream material as historical context, not a marketing
  point.

---

## 9. Documentation Improvements

`ARCHITECTURE.md` is currently a directory encyclopedia. To make it
useful for maintainers it should:

1. **Open with an Important Notice** explaining the unofficial nature
   of the project, the sensitive provenance, and the research-only
   intent.
2. **Soften sensitive-source phrasing** everywhere it currently
   appears.
3. **Add an "API compatibility requirements" section** that mirrors
   §5 above.
4. **Add a Maintainer File Map** (or point at §6 of this document).
5. **Add "Verification commands"** with the contents of §7.
6. **Add "Known limitations"** including the platform matrix, MCP
   failure isolation, and stub behavior.
7. **Convert the directory encyclopedia into a "maintainer-executable
   map"** — convert passive lists to "if you need X, edit Y, then run
   Z" instructions.

`docs/third-party-models.md` should become a per-vendor compatibility
matrix referencing §5 here.

`README.md` and `README.en.md` should:

* Re-state "unofficial local reconstruction" in the intro.
* Refer to `docs/self-optimization-plan.md` for maintainer-focused
  documentation.
* Add a "Supported Anthropic-compatible APIs" subsection that does *not*
  promise blanket compatibility.

---

## 10. Recommended First Sprint

Roughly one working week. No large refactors; primarily scaffolding
and risk reduction.

| Day   | Task                                                                                                                              | Output                                                                                                  |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Day 1 | P0‑1 — make `start.ts` the single entry; `./bin/claude-haha` calls it. Audit both paths.                                            | `start.ts` is canonical, bash wrapper reduced, README updated.                                          |
| Day 2 | P0‑2 — add `bun:test` smoke harness; add three smoke tests (startup, recovery, parse-keypress).                                     | `package.json` test scripts; three test files; CI-ready but no CI wired yet.                            |
| Day 3 | P0‑3 (Anthropic-compatible / third-party provider compatibility diagnostics) + P0‑4 (platform capability matrix) — single startup warning when `ANTHROPIC_BASE_URL` is non-first-party; extract platform capabilities. | `providerCompat.ts` seeded; `screens/Doctor.tsx` shows capability list on Windows. |
| Day 4 | P0‑5 (telemetry inspection surface) + P2‑4 — telemetry audit line; `bun run doctor` writes a clean stdout report.                | `bun run doctor` produces a single-page capability + telemetry table.                                   |
| Day 5 | P2‑5 + §9 docs — `.gitignore`, `.env.example`, soften README disclaimer, add Maintainer pointer.                                     | `.env.example`, README softened, new docs link from the README.                                         |

Daily verification:

```
bun --env-file=.env ./src/entrypoints/start.ts --version
./bin/claude-haha --version
bun test
bun run doctor
```

If the doctor command itself is not implemented by Day 5, fall back to
a manual script and label it "interim".

---

## 11. Non-goals

Things this sprint does **not** attempt.

* **No large TUI rewrite.** Do not split `main.tsx` or `REPL.tsx` into
  many files in one sprint. Wait for tests first.
* **No Anthropic SDK replacement.** Stay on the existing client;
  normalize usage in adapters, don't reimplement streaming.
* **No stub deletion.** The two stubs are load-bearing for type
  resolution; only their behavior should be tightened (P2‑2).
* **No automatic telemetry opt-in.** `DISABLE_TELEMETRY=1` stays off
  by default; we merely audit it.
* **No blanket third-party compatibility claims.** Maintain the
  per-vendor matrix; do not weaken the documentation to "works with
  all providers".
* **No mass lint or formatter migration.** If lint is added, keep it
  additive; do not reformat existing files in this sprint.
* **No CI hosting.** Adding GitHub Actions without a tested workflow
  is risk for risk's sake; defer until P0‑2 is stable.

---

## 12. Final Recommendation

Ten recommendations ordered by priority.

1. **Stabilize the startup chain (P0‑1).** Make `start.ts` canonical;
   simplify `bin/claude-haha` to only call it.
2. **Add a `bun:test` harness (P0‑2).** Even three smoke tests change
   the maintainability curve.
3. **Make non-Anthropic URLs honestly visible (P0‑3, Anthropic-compatible / third-party provider compatibility diagnostics).** Add a startup warning when `ANTHROPIC_BASE_URL` is not first-party; do not silently assume compatibility.
4. **Define a platform capability matrix (P0‑4).** Single source of
   truth for what is supported where.
5. **Add a telemetry audit line (P0‑5, telemetry inspection surface).** Auditable privacy posture is the most common off-ramp for users adopting this project.
6. **Write per-vendor compatibility smoke tests (P1‑2).** Move
   `docs/third-party-models.md` from prose to per-vendor data.
7. **Harden Windows shell discovery (P1‑3).** Make the doctor speak
   clearly when Git Bash is missing.
8. **Tighten stub error semantics (P2‑2).** A `StubUnsupportedError`
   prevents silent degradation.
9. **Soften docs to a "neutral, unofficial" posture (§9).** The
   README is user-facing; `ARCHITECTURE.md` is maintainer-facing.
   Both should reflect that.
10. **Defer large refactors until tests exist.** No `main.tsx` /
    `REPL.tsx` / `sessionStorage.ts` splits without P1‑1 in place.

---

*End of plan.*
