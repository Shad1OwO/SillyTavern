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

### 2. Move changing lorebook entries down (default: on, depth 4)
Lorebook entries that come and go between turns (keyword entries, recursion, sticky, forced, and
constant entries with an activation chance) are sent at a depth inside the chat history instead of
before or after the character. The top of the prompt then stays the same from turn to turn, so the
provider can reuse it. Constant entries without a chance roll stay where they are. Only entries set
to "before" or "after" the character move. This changes the prompt for **every API**, not only
Custom endpoints. Turn it off if an entry must stay at the top.

### 3. Cache report (always on while the extension is on)
Each request is compared with the previous one from the same chat. The panel above the statistics
shows:

- **Repeats the previous one: N% (estimate)** — how much of the request is identical from the start
- **Provider says: X / Y tokens cached (Z%)**, when the provider reports cache numbers
- **Cache broke at: …** — what changed first: a lorebook entry that appeared, was removed or
  changed, an edited or removed chat message, old messages dropped because the chat is longer than
  the context, or the request message where the change starts. A change only within the newest
  messages is shown as **Only the recent part changed**.

Background requests (such as summaries) and impersonation are not compared. The previous request is
kept in memory only and is cleared when you switch chats; no prompt text is saved. The toast (when
on) and `/prompt-cache-stats` show the same result.

### 4. OpenAI `prompt_cache_key` (default: on)
Sends a stable per-chat `prompt_cache_key` with OpenAI requests. OpenAI uses this key to route
requests with similar prefixes to the same cache partition, improving hit rates. Optionally also
requests `prompt_cache_retention: "24h"` (extended retention; only supported by some OpenAI models).

> For the **Custom** source these fields never reach the provider: the SillyTavern server only
> forwards the fields it knows, plus what you put in **Include Body Parameters**.

### 5. Usage in streaming responses (default: on)
Adds `stream_options: { include_usage: true }` for known OpenAI-compatible sources so streaming
responses report token usage — required for the cache monitor to see cached token counts.

### 6. Ask Custom endpoint to report cache numbers (default: off)
For the **Custom** source with streaming on, adds `stream_options: { include_usage: true }` to the
request through **Include Body Parameters**, the only way extra fields reach a Custom endpoint. Your
saved Include Body Parameters are not changed, and if they already set `stream_options`, yours are
used. Turn this off again if requests start failing.

### 7. Claude `cache_control` breakpoints for Custom source (default: off)
For **Custom** OpenAI-compatible endpoints that proxy Claude, injects Anthropic-style
`cache_control: { type: "ephemeral" }` markers on the system prompt and at role boundaries near
the end of the conversation (configurable depth), mirroring SillyTavern's server-side behavior.
Requires **Apply optimizations to Custom source**.

> Native **Claude** and **OpenRouter** sources are intentionally not touched: SillyTavern already
> applies caching for them server-side. Configure it in `config.yaml`:
> `claude.enableSystemPromptCache`, `claude.cachingAtDepth`, `claude.extendedTTL`.
> **DeepSeek** caches prefixes automatically — prefix stability (features 1 and 2) is what helps there.

### 8. Cache hit monitor (default: on)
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
  `stream_options.include_usage` to the outgoing request body; for Custom, merges
  `stream_options.include_usage` into that request's `custom_include_body` when the switch is on.
- `CHAT_COMPLETION_PROMPT_READY`: adds `cache_control` breakpoints (Custom source only).
- `WORLDINFO_SCAN_DONE`: replaces the activated entries that move with copies placed at the depth.
- `GENERATION_STARTED` / `GENERATE_AFTER_DATA`: compares the outgoing request with the previous one
  for the cache report.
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
  accepts `cache_control` fields. It no longer adds `stream_options` for Custom; use **Ask Custom
  endpoint to report cache numbers** for that.
- Moving lorebook entries changes where they appear in the prompt, which can change how the model
  reads them. The Author's Note and other blocks are not moved.
- The cache report is an estimate from the request text; the provider's own numbers are the real
  result.

## Files

- `manifest.json` — extension manifest
- `index.js` — SillyTavern integration (events, macros, fetch observer, UI)
- `cache-utils.js` — pure helpers (usage extraction, breakpoint marking, stats); unit-testable
- `settings.html` — settings drawer template
- `style.css` — styles
