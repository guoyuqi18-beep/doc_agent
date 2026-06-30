# Using Third-Party Models (OpenAI / DeepSeek / Local Models)

This project communicates with LLMs via the Anthropic protocol. Third-party models (OpenAI, DeepSeek, Ollama, etc.) **can be reached through an Anthropic-protocol proxy**, but `tool_use` / `usage` / `streaming` must be verified per provider — not all models are fully compatible.

## How It Works

```
claude-code-haha ──Anthropic protocol──▶ LiteLLM Proxy ──OpenAI protocol──▶ Target Model API
                                          (translation)
```

This project sends Anthropic Messages API requests. The LiteLLM proxy automatically translates them to OpenAI Chat Completions API format and forwards them to the target model.

> **Important**: Setting `ANTHROPIC_BASE_URL` does **not** mean "any model is fully compatible" — the code only branches on whether the host is first-party vs. a raw-stream path. It does **not** validate that the upstream actually implements Anthropic's streaming / usage / tool_use protocol. See the "Provider compatibility matrix" below.

---

## Option 1: LiteLLM Proxy (Recommended)

[LiteLLM](https://github.com/BerriAI/litellm) is a unified proxy gateway supporting 100+ LLMs (41k+ GitHub Stars), with native support for receiving Anthropic protocol requests.

### 1. Install LiteLLM

```bash
pip install 'litellm[proxy]'
```

### 2. Create Configuration File

Create `litellm_config.yaml`:

#### Using OpenAI Models

```yaml
model_list:
  - model_name: gpt-4o
    litellm_params:
      model: openai/gpt-4o
      api_key: os.environ/OPENAI_API_KEY

litellm_settings:
  drop_params: true  # Drop Anthropic-specific params (thinking, etc.)
```

#### Using DeepSeek Models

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

#### Using Ollama Local Models

```yaml
model_list:
  - model_name: llama3
    litellm_params:
      model: ollama/llama3
      api_base: http://localhost:11434

litellm_settings:
  drop_params: true
```

#### Using Multiple Models (switchable after startup)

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

### 3. Start the Proxy

```bash
# Set your target model's API key
export OPENAI_API_KEY=sk-xxx
# or
export DEEPSEEK_API_KEY=sk-xxx

# Start the proxy
litellm --config litellm_config.yaml --port 4000
```

The proxy will listen on `http://localhost:4000` and expose an Anthropic-compatible `/v1/messages` endpoint.

### 4. Configure This Project

Choose one of two configuration methods:

#### Method A: Via `.env` File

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

#### Method B: Via `~/.claude/settings.json`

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

> **Note**: The `ANTHROPIC_AUTH_TOKEN` value can be any string when using the LiteLLM proxy (LiteLLM uses its own configured key for forwarding), unless you've set a `master_key` on the LiteLLM side.

### 5. Start and Verify

```bash
./bin/claude-haha
```

If everything is configured correctly, you should see the normal chat interface, with your configured target model handling the requests.

---

## Option 2: Direct Connection to Anthropic-Compatible Services

Some third-party services directly support the Anthropic Messages API, no proxy needed:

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

### MiniMax (pre-configured in .env.example)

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

> MiniMax exposes both `.minimax.io` (current) and `.minimaxi.com` (legacy). `src/utils/model/providerCompat.ts` matches either host; `bun run doctor` reports `compat id       minimax` and `routeMode       third-party raw stream` in the `== Provider ==` section.

---

## Option 3: Other Proxy Tools

The community has built several proxy tools specifically for Claude Code:

| Tool | Description | Link |
|------|-------------|------|
| **a2o** | Anthropic → OpenAI single binary, zero dependencies | [Twitter](https://x.com/mantou543/status/2018846154855940200) |
| **Empero Proxy** | Full Anthropic Messages API to OpenAI translation | [Twitter](https://x.com/EmperoAI/status/2036840854065762551) |
| **Alma** | Client with built-in OpenAI → Anthropic proxy | [Twitter](https://x.com/yetone/status/2003508782127833332) |
| **Chutes** | Docker container supporting 60+ open-source models | [Twitter](https://x.com/chutes_ai/status/2027039742915662232) |

---

## Known Limitations

### 1. `drop_params: true` Is Essential

This project sends Anthropic-specific parameters (e.g., `thinking`, `cache_control`) that don't exist in the OpenAI API. You must set `drop_params: true` in the LiteLLM config, otherwise requests will fail.

### 2. Extended Thinking Unavailable

Anthropic's Extended Thinking is a proprietary feature not supported by other models. It is automatically disabled when using third-party models.

### 3. Prompt Caching Unavailable

`cache_control` is an Anthropic-specific feature. Prompt caching won't work with third-party models (but won't cause errors — it's silently ignored by `drop_params`).

### 4. Tool Calling Compatibility

This project heavily uses tool calling (tool_use). LiteLLM automatically translates Anthropic's tool_use format to OpenAI's function_calling format. This works in most cases, but some complex tool calls may have compatibility issues. If you encounter problems, try using a more capable model (e.g., GPT-4o).

### 5. Telemetry and Non-Essential Requests

Configure these environment variables to avoid unnecessary network requests:
```
DISABLE_TELEMETRY=1
CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
```

---

## FAQ

### Q: LiteLLM proxy returns `/v1/responses` not found?

Some OpenAI-compatible services only support `/v1/chat/completions`. Add this to your LiteLLM config:

```yaml
litellm_settings:
  use_chat_completions_url_for_anthropic_messages: true
```

### Q: What's the difference between `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN`?

- `ANTHROPIC_API_KEY` → Sent via `x-api-key` header
- `ANTHROPIC_AUTH_TOKEN` → Sent via `Authorization: Bearer` header

LiteLLM proxy accepts Bearer Token format by default, so `ANTHROPIC_AUTH_TOKEN` is recommended.

### Q: Can I configure multiple models?

Yes. Define multiple `model_name` entries in `litellm_config.yaml`, then switch by changing the `ANTHROPIC_MODEL` value.

### Q: Local Ollama models don't work well?

This project's system prompts and tool calls require strong model capabilities. Use larger models (e.g., Llama 3 70B+, Qwen 72B+). Smaller models may fail to handle tool calling correctly.

---

## Provider compatibility matrix

> This section is **static diagnostic information**. The actual classifier lives in `src/utils/model/providerCompat.ts` (P0‑3: Anthropic-compatible / third-party provider compatibility diagnostics deliverable). It does not automatically attest that any given provider works end-to-end — it captures what the code currently knows vs. assumes.

The table below groups the known Anthropic-compatible providers and annotates which capabilities are *verified* by the running code versus *assumed* by configuration. The host-match logic lives in `src/utils/model/providers.ts` → `isFirstPartyAnthropicBaseUrl()`, which only recognizes `api.anthropic.com` (and `api-staging.anthropic.com` for ant builds); every other URL takes the raw-stream path without protocol-level validation.

| Provider id            | Trigger (example URL)                                            | displayName                       | streaming | tool\_use | usage token shape | cache\_control | thinking               | Key warnings                                                                                  |
| ---------------------- | ---------------------------------------------------------------- | --------------------------------- | --------- | --------- | ----------------- | -------------- | ---------------------- | --------------------------------------------------------------------------------------------- |
| `anthropicFirstParty`  | `https://api.anthropic.com` (or unset)                          | Anthropic First-Party API         | known     | known     | `anthropic`       | honored        | supported              | (none)                                                                                        |
| `anthropicStaging`     | `https://api-staging.anthropic.com`                              | Anthropic Staging (Ant)           | known     | known     | `anthropic`       | honored        | supported              | Staging may emit unstable schemas; don't rely on rate limits.                                  |
| `minimax`              | `https://api.minimax.io/anthropic` or `https://api.minimaxi.com/anthropic` | MiniMax (Anthropic-compatible) | unknown   | unknown   | provider-specific | unknown        | unknown                | No static guarantee for usage / tool\_use; verify per provider.                               |
| `openrouter`           | `https://openrouter.ai/api/v1`                                   | OpenRouter                        | unknown   | unknown   | provider-specific | unknown        | unknown                | Some models ignore `cache_control`; tools are routed via OpenAI function-calling.             |
| `localhostProxy`       | `http://localhost:4000` / `127.0.0.1` etc.                       | Localhost Proxy (loopback host)   | unknown   | unknown   | provider-specific | unknown        | dropped (by proxy)     | Identify which proxy (LiteLLM / Ollama / a2o / custom) is listening on the loopback port.     |
| `litellm`              | Non-loopback host with `/litellm` or `/anthropic` in the path    | LiteLLM Proxy (remote)            | unknown   | unknown   | provider-specific | unknown        | dropped (`drop_params`) | Requires `litellm_settings.drop_params: true`; tool\_use shape depends on upstream plugin.    |
| `unknownThirdParty`    | Any URL not matched above (incl. malformed)                       | Unknown Third-Party Endpoint      | unknown   | unknown   | unknown           | unknown        | unknown                | **Not verified.** Always smoke-test streaming / usage / tool\_use round-trip end-to-end.       |

> Three common configurations (from `.env.example` and the README):
> - `https://api.minimax.io/anthropic` → `minimax` (legacy `.minimaxi.com` is equivalent)
> - `https://openrouter.ai/api/v1` → `openrouter`
> - `http://localhost:4000` → `localhostProxy`

### Usage normalization / token accounting (P2‑3)

Third-party providers do **not** always return the Anthropic-style `usage` block. Common variations:

| Upstream shape           | Example fields                                              | Expected behavior                                                       |
| ------------------------ | ----------------------------------------------------------- | ----------------------------------------------------------------------- |
| Anthropic (first-party)  | `input_tokens` / `output_tokens` / `cache_*_input_tokens`   | Pass through unchanged; `sourceShape=anthropic`                         |
| OpenAI (LiteLLM, etc.)   | `prompt_tokens` / `completion_tokens` / `total_tokens`      | Mapped to `input_tokens` / `output_tokens`; `sourceShape=openai`        |
| Nested OpenAI            | `{ usage: { prompt_tokens, completion_tokens } }`           | Same as above; pulled from the `.usage` sub-object                       |
| Unknown / missing fields | Empty object / no `usage` at all / non-object               | Missing tokens are **not** guessed as 0; `normalized=false` plus `unknown_usage_shape` warning |

Implementation lives in `src/utils/model/providerUsage.ts`:

- `normalizeProviderUsage(rawUsage, providerId)` — pure function, turns any upstream usage into a `NormalizedUsage` (every token field is optional; missing stays missing).
- `detectUsageShape(rawUsage)` — recognizes anthropic / openai / unknown.
- `formatUsageNormalizationWarning(result)` — joins warnings into a single-line string for `--doctor` or debug logs.

Integration point: `src/services/api/logging.ts` calls `normalizeProviderUsage` inside `logAPISuccess` and `logAPISuccessAndDuration` *before* reading `input_tokens` / `output_tokens` / `cache_*_input_tokens`. The analytics event field names are unchanged; warnings flow to `--debug` logs but **never** alter the log event name, real API request, or stream parser.

Behavior contracts (no contract breakage):

- Missing fields stay `undefined`; we never coerce to 0. The `cache_*_input_tokens ?? 0` fallback is preserved so existing analytics never emit the literal string `"undefined"`.
- `localhostProxy` that resolves to a recognized shape but `normalized=false` additionally gets `localhost_proxy_does_not_prove_usage_compatibility` — a loopback endpoint is not the same as Anthropic-compatible.
- `anthropicFirstParty` / `anthropicStaging` returning OpenAI-shape or missing shape gets `first_party_returned_non_anthropic_shape` / `first_party_missing_usage_shape` to surface upstream tampering.
- `unknownThirdParty` with `unknown` shape gets `unknown_third_party_missing_usage_shape` — human investigation required.

Unit tests: `tests/providerUsage.test.ts` (28 cases) covering Anthropic pass-through, OpenAI mapping, nested OpenAI, `unknown` not coerced to 0, and each provider's warning triggers.

### Implemented diagnostic surface

P0‑3 (Anthropic-compatible / third-party provider compatibility diagnostics) exposes the following pure functions (in `src/utils/model/providerCompat.ts`). **Read-only** — they do not modify the request path, the stream parser, or tool execution:

- `classifyProvider(baseUrl)` — returns the `ProviderCompatibility` record for the URL.
- `getProviderCompatibility(providerId)` — lookup for a known provider id.
- `formatProviderCompatibilityReport({ ANTHROPIC_BASE_URL, USER_TYPE })` — multi-line human-readable report, suitable for `bun run doctor` output or `--debug` startup logs.

Unit tests live in `tests/providerCompat.test.ts` and cover classification for `MiniMax`, OpenRouter, `localhost`, `127.0.0.1`, `api.anthropic.com`, and an unknown URL.
