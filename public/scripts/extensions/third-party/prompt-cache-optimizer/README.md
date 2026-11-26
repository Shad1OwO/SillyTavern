# Prompt Cache Optimizer

A SillyTavern extension that improves **LLM prompt-cache hit rates** (the mechanism behind
Anthropic prompt caching, OpenAI automatic prefix caching, DeepSeek context caching, etc.).

Cached prefixes are only reused when the beginning of your prompt is **byte-identical** to a
previous request. SillyTavern prompts often contain volatile parts — most notably time macros —
that change on every generation and silently destroy the cache. This extension stabilizes the
prefix, adds provider-specific cache hints, and shows you the actual hit rate.

## Features

### 1. Prefix stability: frozen time macros (default: on)
`{{time}}`, `{{date}}`, `{{weekday}}`, `{{isotime}}`, `{{isodate}}`, `{{datetimeformat}}` and
`{{idleDuration}}` / `{{idle_duration}}` are frozen to the value they had on first use in the
current chat. Switching chats (or pressing **Refresh frozen values now**, or `/prompt-cache-refresh`)
captures fresh values.

Why it matters: a system prompt like *"Current time: {{time}}"* changes every minute, so the
provider can never reuse the cached prefix — you pay full prompt price on every turn.

Works with both the new macro engine (default) and the legacy engine (legacy: the five simple
macros + `idle_duration`; argument-taking macros like `datetimeformat` require the new engine).
Note: freezing also affects how these macros render in the UI while enabled.

### 2. OpenAI `prompt_cache_key` (default: on)
Sends a stable per-chat `prompt_cache_key` with OpenAI requests. OpenAI uses this key to route
requests with similar prefixes to the same cache partition, improving hit rates. Optionally also
requests `prompt_cache_retention: "24h"` (extended retention; only supported by some OpenAI models).

### 3. Usage in streaming responses (default: on)
Adds `stream_options: { include_usage: true }` for known OpenAI-compatible sources so streaming
responses report token usage — required for the cache monitor to see cached token counts.

### 4. Claude `cache_control` breakpoints for Custom source (default: off)
For **Custom** OpenAI-compatible endpoints that proxy Claude, injects Anthropic-style
`cache_control: { type: "ephemeral" }` markers on the system prompt and at role boundaries near
the end of the conversation (configurable depth), mirroring SillyTavern's server-side behavior.
Requires **Apply optimizations to Custom source**.

> Native **Claude** and **OpenRouter** sources are intentionally not touched: SillyTavern already
> applies caching for them server-side. Configure it in `config.yaml`:
> `claude.enableSystemPromptCache`, `claude.cachingAtDepth`, `claude.extendedTTL`.
> **DeepSeek** caches prefixes automatically — prefix stability (feature 1) is what helps there.

### 5. Cache hit monitor (default: on)
Passively reads usage from generation responses (streaming and non-streaming) and reports:

- **Last request** cached/total prompt tokens and hit %
- **This chat**, **This session**, **Lifetime** aggregates (lifetime persists across restarts)

Understands OpenAI (`prompt_tokens_details.cached_tokens`), DeepSeek (`prompt_cache_hit_tokens`),
Anthropic (`cache_read_input_tokens` / `cache_creation_input_tokens`) and Gemini
(`usageMetadata.cachedContentTokenCount`). Providers that don't report cache fields are counted
as requests but excluded from the hit rate. Optional per-generation toast.

Slash commands: `/prompt-cache-stats`, `/prompt-cache-refresh`.

## Installation

This copy lives in `public/scripts/extensions/third-party/prompt-cache-optimizer/`, so SillyTavern
detects it automatically (Extensions panel → enable if needed, then reload).

For a normal user install, copy the folder into `data/<your-user>/extensions/prompt-cache-optimizer/`
(or install via the Extensions UI from a git repository containing this folder).

## Settings

All settings are in **Extensions → Prompt Cache Optimizer** and persist with your user settings.
Every feature can be toggled independently; the master switch disables all behavior without
unloading the extension.

## How it works (technical)

- `CHAT_COMPLETION_SETTINGS_READY`: adds `prompt_cache_key` / `prompt_cache_retention` /
  `stream_options.include_usage` to the outgoing request body.
- `CHAT_COMPLETION_PROMPT_READY`: adds `cache_control` breakpoints (Custom source only).
- Macro registry wrappers freeze time macro results per chat.
- A `window.fetch` wrapper scans generation responses for usage objects. Streaming bodies pass
  through a `TransformStream` that only inspects `data:` lines containing `"usage"`; the
  generation stream itself is never delayed or consumed. Non-generation requests are untouched.

## Limitations

- Cache hit rates depend on the provider; the extension can only stabilize the prefix and report
  what the provider tells us.
- `prompt_cache_retention: "24h"` may be rejected by models that don't support it — keep it off
  unless you know your model supports extended retention.
- Custom endpoints vary: only enable **Apply optimizations to Custom source** if your backend
  accepts `prompt_cache_key`, `stream_options` and `cache_control` fields.
- World info / author's note ordering is not modified (reordering could change prompt semantics).
  Keep volatile content out of the system prompt and early world info entries for best results.

## Files

- `manifest.json` — extension manifest
- `index.js` — SillyTavern integration (events, macros, fetch observer, UI)
- `cache-utils.js` — pure helpers (usage extraction, breakpoint marking, stats); unit-testable
- `settings.html` — settings drawer template
- `style.css` — styles
