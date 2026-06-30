# 使用第三方模型（OpenAI / DeepSeek / 本地模型）

本项目基于 Anthropic 协议与 LLM 通信。**通过 Anthropic 协议代理可接入** OpenAI、DeepSeek、Ollama 等模型，但 `tool_use` / `usage` / `streaming` 需要按 provider 验证 —— 并非所有模型都完全兼容。

## 原理

```
claude-code-haha ──Anthropic协议──▶ LiteLLM Proxy ──OpenAI协议──▶ 目标模型 API
                                      (协议转换)
```

本项目发出 Anthropic Messages API 请求，LiteLLM 代理将其自动转换为 OpenAI Chat Completions API 格式并转发给目标模型。

> **重要**：设置 `ANTHROPIC_BASE_URL` 并不意味着"任意模型都完全兼容" ——代码只判断 host 是否为 first-party，是否走 raw stream 分支，并**不验证**目标服务是否真的实现了 Anthropic 的 streaming / usage / tool_use 协议。详见下方的「Provider 兼容矩阵」。

---

## 方式一：LiteLLM 代理（推荐）

[LiteLLM](https://github.com/BerriAI/litellm) 是一个支持 100+ LLM 的统一代理网关（41k+ GitHub Stars），原生支持接收 Anthropic 协议请求。

### 1. 安装 LiteLLM

```bash
pip install 'litellm[proxy]'
```

### 2. 创建配置文件

新建 `litellm_config.yaml`：

#### 使用 OpenAI 模型

```yaml
model_list:
  - model_name: gpt-4o
    litellm_params:
      model: openai/gpt-4o
      api_key: os.environ/OPENAI_API_KEY

litellm_settings:
  drop_params: true  # 丢弃 Anthropic 专有参数（thinking 等）
```

#### 使用 DeepSeek 模型

```yaml
model_list:
  - model_name: deepseek-chat
    litellm_params:
      model: deepseek/deepseek-chat
      api_key: os.environ/DEEPSEEK_API_KEY
      api_base: https://api.deepseek.com

litellm_settings:
  drop_params: true
```

#### 使用 Ollama 本地模型

```yaml
model_list:
  - model_name: llama3
    litellm_params:
      model: ollama/llama3
      api_base: http://localhost:11434

litellm_settings:
  drop_params: true
```

#### 使用多个模型（可在启动后切换）

```yaml
model_list:
  - model_name: gpt-4o
    litellm_params:
      model: openai/gpt-4o
      api_key: os.environ/OPENAI_API_KEY

  - model_name: deepseek-chat
    litellm_params:
      model: deepseek/deepseek-chat
      api_key: os.environ/DEEPSEEK_API_KEY
      api_base: https://api.deepseek.com

  - model_name: llama3
    litellm_params:
      model: ollama/llama3
      api_base: http://localhost:11434

litellm_settings:
  drop_params: true
```

### 3. 启动代理

```bash
# 设置目标模型的 API Key
export OPENAI_API_KEY=sk-xxx
# 或
export DEEPSEEK_API_KEY=sk-xxx

# 启动代理
litellm --config litellm_config.yaml --port 4000
```

代理启动后会在 `http://localhost:4000` 监听，并暴露 Anthropic 兼容的 `/v1/messages` 端点。

### 4. 配置本项目

有两种配置方式，任选其一：

#### 方式 A：通过 `.env` 文件

```env
ANTHROPIC_AUTH_TOKEN=sk-anything
ANTHROPIC_BASE_URL=http://localhost:4000
ANTHROPIC_MODEL=gpt-4o
ANTHROPIC_DEFAULT_SONNET_MODEL=gpt-4o
ANTHROPIC_DEFAULT_HAIKU_MODEL=gpt-4o
ANTHROPIC_DEFAULT_OPUS_MODEL=gpt-4o
API_TIMEOUT_MS=3000000
DISABLE_TELEMETRY=1
CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
```

#### 方式 B：通过 `~/.claude/settings.json`

```json
{
  "env": {
    "ANTHROPIC_AUTH_TOKEN": "sk-anything",
    "ANTHROPIC_BASE_URL": "http://localhost:4000",
    "ANTHROPIC_MODEL": "gpt-4o",
    "ANTHROPIC_DEFAULT_SONNET_MODEL": "gpt-4o",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL": "gpt-4o",
    "ANTHROPIC_DEFAULT_OPUS_MODEL": "gpt-4o",
    "API_TIMEOUT_MS": "3000000",
    "DISABLE_TELEMETRY": "1",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1"
  }
}
```

> **说明**：`ANTHROPIC_AUTH_TOKEN` 的值在使用 LiteLLM 代理时可以是任意字符串（LiteLLM 会用自己配置的 key 转发），除非你在 LiteLLM 端设置了 `master_key` 校验。

### 5. 启动并验证

```bash
./bin/claude-haha
```

如果一切正常，你应该能看到正常的对话界面，实际调用的是你配置的目标模型。

---

## 方式二：直连兼容 Anthropic 协议的第三方服务

部分第三方服务直接兼容 Anthropic Messages API，无需额外代理：

### OpenRouter

```env
ANTHROPIC_AUTH_TOKEN=sk-or-v1-xxx
ANTHROPIC_BASE_URL=https://openrouter.ai/api/v1
ANTHROPIC_MODEL=openai/gpt-4o
ANTHROPIC_DEFAULT_SONNET_MODEL=openai/gpt-4o
ANTHROPIC_DEFAULT_HAIKU_MODEL=openai/gpt-4o-mini
ANTHROPIC_DEFAULT_OPUS_MODEL=openai/gpt-4o
DISABLE_TELEMETRY=1
CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
```

### MiniMax（已在 .env.example 中配置）

```env
ANTHROPIC_AUTH_TOKEN=your_token_here
ANTHROPIC_BASE_URL=https://api.minimax.io/anthropic
ANTHROPIC_MODEL=MiniMax-M2.7-highspeed
ANTHROPIC_DEFAULT_SONNET_MODEL=MiniMax-M2.7-highspeed
ANTHROPIC_DEFAULT_HAIKU_MODEL=MiniMax-M2.7-highspeed
ANTHROPIC_DEFAULT_OPUS_MODEL=MiniMax-M2.7-highspeed
API_TIMEOUT_MS=3000000
DISABLE_TELEMETRY=1
CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
```

> MiniMax 同时提供 `.minimax.io`（新版）与 `.minimaxi.com`（旧版）两个 host，`src/utils/model/providerCompat.ts` 同时识别两者；`bun run doctor` 在 `== Provider ==` 段会显示 `compat id       minimax` 与 `routeMode       third-party raw stream`。

---

## 方式三：其他代理工具

社区还有一些专门为 Claude Code 做的代理工具：

| 工具 | 说明 | 链接 |
|------|------|------|
| **a2o** | Anthropic → OpenAI 单二进制文件，零依赖 | [Twitter](https://x.com/mantou543/status/2018846154855940200) |
| **Empero Proxy** | 完整的 Anthropic Messages API 转 OpenAI 代理 | [Twitter](https://x.com/EmperoAI/status/2036840854065762551) |
| **Alma** | 内置 OpenAI → Anthropic 转换代理的客户端 | [Twitter](https://x.com/yetone/status/2003508782127833332) |
| **Chutes** | Docker 容器，支持 60+ 开源模型 | [Twitter](https://x.com/chutes_ai/status/2027039742915662232) |

---

## 注意事项与已知限制

### 1. `drop_params: true` 很重要

本项目会发送 Anthropic 专有参数（如 `thinking`、`cache_control`），这些参数在 OpenAI API 中不存在。LiteLLM 配置中必须设置 `drop_params: true`，否则请求会报错。

### 2. Extended Thinking 不可用

Anthropic 的 Extended Thinking 功能是专有特性，其他模型不支持。使用第三方模型时此功能自动失效。

### 3. Prompt Caching 不可用

`cache_control` 是 Anthropic 专有功能。使用第三方模型时，prompt caching 不会生效（但不会导致报错，会被 `drop_params` 忽略）。

### 4. 工具调用兼容性

本项目大量使用工具调用（tool_use），LiteLLM 会自动转换 Anthropic tool_use 格式到 OpenAI function_calling 格式。大部分情况下可以正常工作，但某些复杂工具调用可能存在兼容性问题。如遇问题，建议使用能力较强的模型（如 GPT-4o）。

### 5. 遥测和非必要网络请求

建议配置以下环境变量以避免不必要的网络请求：
```
DISABLE_TELEMETRY=1
CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
```

---

## FAQ

### Q: LiteLLM 代理报错 `/v1/responses` 找不到？

部分 OpenAI 兼容服务只支持 `/v1/chat/completions`。在 LiteLLM 配置中添加：

```yaml
litellm_settings:
  use_chat_completions_url_for_anthropic_messages: true
```

### Q: `ANTHROPIC_API_KEY` 和 `ANTHROPIC_AUTH_TOKEN` 有什么区别？

- `ANTHROPIC_API_KEY` → 通过 `x-api-key` 请求头发送
- `ANTHROPIC_AUTH_TOKEN` → 通过 `Authorization: Bearer` 请求头发送

LiteLLM 代理默认接受 Bearer Token 格式，建议使用 `ANTHROPIC_AUTH_TOKEN`。

### Q: 可以同时配置多个模型吗？

可以。在 `litellm_config.yaml` 中配置多个 `model_name`，然后通过修改 `ANTHROPIC_MODEL` 切换。

### Q: 本地 Ollama 模型效果不好怎么办？

本项目的系统提示和工具调用对模型能力要求较高。建议使用参数量较大的模型（如 Llama 3 70B+, Qwen 72B+），小模型可能无法正确处理工具调用。

---

## Provider 兼容矩阵

> 本节是**静态诊断信息**。代码中实际分类逻辑见 `src/utils/model/providerCompat.ts`（P0‑3：Anthropic-compatible / third-party provider compatibility diagnostics 的输出）。本节不会自动反映某个 provider 真实工作正常 —— 它反映当前代码中"我们已知的"和"我们不知道的"。

下表把已知的 Anthropic-compatible provider 分成几类，逐项标注代码中**已确认**与**尚不清楚**的能力。判定依据是 `src/utils/model/providers.ts` 中 `isFirstPartyAnthropicBaseUrl()` 的 host 比对 —— 该函数只识别 `api.anthropic.com` 与（ant build 的）`api-staging.anthropic.com`，其它一律走 raw stream 分支，并不验证协议细节。

| Provider id            | 触发条件（示例 URL）                    | displayName                       | streaming | tool\_use | usage token shape   | cache\_control | thinking        | 主要警告                                                                                                |
| ---------------------- | --------------------------------------- | --------------------------------- | --------- | --------- | ------------------- | -------------- | --------------- | ------------------------------------------------------------------------------------------------------- |
| `anthropicFirstParty`  | `https://api.anthropic.com`（或未设置）  | Anthropic First-Party API         | known     | known     | `anthropic`         | honored        | supported       | 无                                                                                                       |
| `anthropicStaging`     | `https://api-staging.anthropic.com`     | Anthropic Staging (Ant)           | known     | known     | `anthropic`         | honored        | supported       | staging 模式可能发出不稳定 schema                                                                        |
| `minimax`              | `https://api.minimax.io/anthropic` 或 `https://api.minimaxi.com/anthropic` | MiniMax (Anthropic-compatible) | unknown   | unknown   | provider-specific   | unknown        | unknown         | usage / tool\_use 没有静态保证；按 provider 自行验证                                                       |
| `openrouter`           | `https://openrouter.ai/api/v1`          | OpenRouter                        | unknown   | unknown   | provider-specific   | unknown        | unknown         | 部分模型不识别 `cache_control`；tool 走 OpenAI function-calling                                            |
| `localhostProxy`       | `http://localhost:4000` / `127.0.0.1`    | Localhost Proxy (loopback host)   | unknown   | unknown   | provider-specific   | unknown        | dropped (代理行为) | loopback 端点需先确认背后是 LiteLLM / Ollama / a2o / 自研代理                                            |
| `litellm`              | 非 loopback host 且 path 含 `/litellm` 或 `/anthropic` | LiteLLM Proxy (remote) | unknown   | unknown   | provider-specific   | unknown        | dropped（依赖 `drop_params`） | 需要 `litellm_settings.drop_params: true`；tool\_use shape 取决于上游 model plugin                        |
| `unknownThirdParty`    | 任何不匹配上面的 URL（含非法 URL）       | Unknown Third-Party Endpoint      | unknown   | unknown   | unknown             | unknown        | unknown         | **未经验证**，必须做端到端 smoke test（含 streaming / usage / tool\_use round-trip）                       |

> 三个常用配置示例（取自 `.env.example` 与 README）：
> - `https://api.minimax.io/anthropic` → `minimax`（旧版 `.minimaxi.com` 等价）
> - `https://openrouter.ai/api/v1` → `openrouter`
> - `http://localhost:4000` → `localhostProxy`

### Usage normalization / token accounting（P2‑3）

第三方 provider 透传的 `usage` 字段形状**不一定是** Anthropic 风格。常见差异：

| 上游形状                | 字段名样例                                              | 期望行为                                                          |
| ----------------------- | ------------------------------------------------------- | ----------------------------------------------------------------- |
| Anthropic（first‑party）| `input_tokens` / `output_tokens` / `cache_*_input_tokens` | 原样保留；`sourceShape=anthropic`                                 |
| OpenAI（LiteLLM 等）    | `prompt_tokens` / `completion_tokens` / `total_tokens`   | 映射成 `input_tokens` / `output_tokens`；`sourceShape=openai`       |
| 嵌套 OpenAI             | `{ usage: { prompt_tokens, completion_tokens } }`         | 同上，从 `.usage` 子对象取                                         |
| 未知 / 缺字段           | 空对象 / 完全无 usage / 非对象                            | **不**把缺失的 token 猜成 0；返回 `normalized=false` 并带 `unknown_usage_shape` warning |

实现细节见 `src/utils/model/providerUsage.ts`：

- `normalizeProviderUsage(rawUsage, providerId)` — 纯函数，把任意上游 usage 转成 `NormalizedUsage`（每个 token 字段都是 optional，缺失不会被猜成 0）。
- `detectUsageShape(rawUsage)` — 识别 anthropic / openai / unknown。
- `formatUsageNormalizationWarning(result)` — 把 warnings 拼成单行字符串，给 `--doctor` 或 debug 日志使用。

接入点：`src/services/api/logging.ts` 在 `logAPISuccess` / `logAPISuccessAndDuration` 内**先调用** `normalizeProviderUsage`，再读取 `input_tokens` / `output_tokens` / `cache_*_input_tokens`。分析事件字段名保持不变；当 normalize 报告 warning 时，会写入 `--debug` 日志，但**不会**改变 log event 名称，也不会修改真实 API 请求或 stream parser。

行为约束（不破契约）：

- 缺字段时返回 `undefined`，**绝不**强制写 0（`cache_*_input_tokens ?? 0` 的 fallback 仍然保留，避免历史分析事件出现 `undefined` 字符串）。
- `localhostProxy` 即便是 recognized shape，只要 `normalized=false`，会额外挂 `localhost_proxy_does_not_prove_usage_compatibility` 警告 —— loopback 不等于 Anthropic 兼容。
- `anthropicFirstParty` / `anthropicStaging` 返回 OpenAI 形状或 missing shape 时，会挂 `first_party_returned_non_anthropic_shape` / `first_party_missing_usage_shape`，便于上游异常诊断。
- `unknownThirdParty` 的 `unknown` shape 会挂 `unknown_third_party_missing_usage_shape`，提示需要人工介入。

单元测试：`tests/providerUsage.test.ts`（28 cases）覆盖 Anthropic 透传、OpenAI 映射、嵌套 OpenAI、`unknown` 不猜 0、各 provider 的 warning 触发条件。

### 已实现的诊断接口

P0‑3（Anthropic-compatible / third-party provider compatibility diagnostics）提供以下纯函数（在 `src/utils/model/providerCompat.ts`），**只读且不修改请求路径**：

- `classifyProvider(baseUrl)` —— 返回 `ProviderCompatibility` 记录。
- `getProviderCompatibility(providerId)` —— 已知 provider id 的元数据查询。
- `formatProviderCompatibilityReport({ ANTHROPIC_BASE_URL, USER_TYPE })` —— 输出多行人读报告，方便接入 `bun run doctor` 或 `--debug` 启动日志。

相关的 bun:test 单元测试在 `tests/providerCompat.test.ts`，覆盖了 `MiniMax` / OpenRouter / localhost / `127.0.0.1` / `api.anthropic.com` / unknown URL 等分类 case。
