# Prompt Cache Optimizer: cache report and lorebook move — design

## Intent

The user gets little to no cache reads from their OpenAI-compatible (Custom source) endpoint, a DeepSeek
model behind a proxy. Providers like this cache automatically, but only the part of the prompt that is
identical to the previous request from the very first character. SillyTavern puts the "Before Char"
lorebook block second in the prompt, right after the Main Prompt. Keyword entries come and go every turn,
and entries with an activation chance below 100% are re-rolled on every message, so the prompt changes
near its start and almost nothing can be cached.

The user wants two things, built into the existing **Prompt Cache Optimizer** extension
(`public/scripts/extensions/third-party/prompt-cache-optimizer/`):

1. **A cache report** that says how much of each request repeats the previous one and *what* broke the
   cache, so they can see the cause instead of guessing.
2. **A switch that moves changing lorebook entries down** next to the latest messages, so the top of the
   prompt stays the same between turns and can be cached.

The user picked "both, with the move as a switch you can turn off" (option C), over "report only" and
"move only".

## Goals

- Every real generation request in a chat gets a report: an estimate of how much repeats the previous
  request, the provider's own cached-token numbers when it reports them, and the cause of the first
  difference.
- With the move switch on, lorebook entries whose text can change between turns no longer sit in the top
  blocks, so the Main Prompt, the always-on entries, the character card, the examples and the older chat
  history repeat from turn to turn.
- The user can ask their Custom endpoint to report cache numbers, separately from the other Custom
  optimizations.

## Non-goals

- Changing lorebook files. The move only changes the outgoing prompt.
- Sending any extra request to the provider, e.g. to measure or warm the cache.
- Native Claude and OpenRouter caching. SillyTavern already handles those on the server; the extension
  keeps leaving them alone (current behavior).
- Reordering anything other than lorebook entries (Author's Note, summaries, vector storage results).
  The report names them if they break the cache, but nothing moves them.
- Fixing context trimming. When the chat outgrows the context, old messages drop and the cache breaks
  every turn. The report names this; avoiding it is out of scope.

## Anti-goals (failure even if it "works")

- A generation fails or is delayed because of the extension. Every hook catches its own errors and
  leaves the request untouched.
- Prompt text is written to disk, to settings, to chat metadata or to logs. The previous prompt lives in
  memory only, for the open chat, and is dropped on chat change.
- Sticky, cooldown or delay timers of lorebook entries behave differently because an entry was moved.
- The report blames the wrong thing, e.g. a background request compared against a normal one.

## Constraints

- Vanilla ES modules and jQuery, following the extension's existing style. Pure logic goes in
  `cache-utils.js` (no SillyTavern imports) so it can be unit-tested; SillyTavern wiring goes in
  `index.js`.
- The new settings live in `extension_settings.promptCacheOptimizer` next to the existing ones, with
  defaults filled by the existing `getSettings()`.
- The project's Lorebook Inspector (`public/scripts/lorebook-inspector/`) and its hook in `world-info.js`
  must keep working. With the move on, the inspector shows moved entries at their new place ("at depth 4"),
  which is the truth.
- Tests never contact the user's real provider and never leave the user's settings changed. They use the
  same approach as `tests/frontend/LorebookInspector.e2e.js`: a faked endpoint, a temporary test lorebook
  and character, and the user's values saved before the test and restored after it.
- **Git:** `.gitignore` ignores `public/scripts/extensions/third-party`, so this extension is not in the
  `uxplus` branch today. The user agreed to add it to the branch so it is versioned and pushed. How
  (force-adding the folder, or narrowing the ignore rule) is the builder's call; say which in the commit.

## Approaches considered

- **A. Report only.** Shows what broke the cache, changes nothing sent. Safe, but the user still has to
  restructure their lorebooks by hand, and with hundreds of chance-rolled entries that is not practical.
- **B. Move only.** Improves caching, but gives no way to see whether it worked or what else breaks it.
- **C. Both, the move behind a switch (chosen).** The report shows the effect of the move, and the user
  can turn the move off if replies feel different.

## Part 1: Cache report

**Which requests.** Real generations only (never dry runs or token counting). A normal send, regenerate,
swipe and continue are compared with the previous one of those in the same chat. Background (quiet) and
impersonate requests are neither reported nor used as the "previous" request, so they can't cause false
breaks. *(Builder's call recorded here: the user didn't decide this; it follows the "never blame the wrong
thing" anti-goal.)*

**Estimate.** The share of the current request's text that is identical, from the start, to the previous
request's text. For chat completion, the comparison walks the message list in order, role and content
included. It is labelled an estimate: providers cache in blocks and expire caches, so the real number
can only be lower.

**Provider numbers.** The existing cache monitor already reads cached-token counts from responses. They
are shown next to the estimate when present; when the provider reports none, the report says so.

**Cause of the break.** At the first difference, the report names the most specific cause it can find:

1. A lorebook entry that appeared, disappeared or changed text, by title and book.
2. A chat message that was edited or removed, by message number.
3. Older messages dropped from the start of the chat history (the chat outgrew the context).
4. Otherwise: the message number and role where it differs, with a short snippet of the text around the
   difference.

**Expected changes near the end.** Blocks placed at a depth (moved lorebook entries, the Author's Note,
the character's depth prompt) sit a fixed number of messages from the end, so each new message shifts
them and the request differs from that point on. That is the normal, best case with the move on, not a
break. The report shows it as **"Only the recent part changed"**: the first difference lies within the
last *D + 1* chat messages of the previous request, where *D* is the deepest depth used by any depth block
in that request. It still shows the estimate. If the current request only adds to the end of the
previous one, the report says nothing broke. Only a difference before that recent part is reported as a
break, with one of the causes above. *(Builder's call recorded here: otherwise the report would show a
break on every turn and the user would conclude the move doesn't work.)*

For text completion, the estimate, the lorebook cause and the snippet work the same way; naming chat
message numbers is only required for chat completion.

**Where it shows.**

- The extension's settings panel gets a "Last request" block above the existing stats:

  ```
  Last request
    Repeats the previous one: 91% (estimate)
    Provider says: 12,034 / 13,200 tokens cached (91%)
    Cache broke at: lorebook entry "Weather" (MyBook), in message 1 (system)
  ```

- The existing "show a toast after each generation" option includes the break cause.
- `/prompt-cache-stats` includes the last report.

**Asking Custom endpoints for cache numbers.** A new switch, off by default, asks streaming requests on
the Custom source to report usage (`stream_options: { include_usage: true }`). Off by default because some
endpoints reject the field; the settings text tells the user to turn it off again if requests start
failing.

*Found in review:* the SillyTavern server builds the Custom request from a fixed list of fields plus the
user's "Include Body Parameters" (`custom_include_body`, YAML), so a field added to the request in the
browser never reaches the provider (`src/endpoints/backends/chat-completions.js`, Custom branch). The new
switch therefore merges `stream_options.include_usage` into that request's `custom_include_body`, client
side, for that one request only; the saved setting is not changed. If the user's own YAML already sets
`stream_options`, theirs wins. *(Builder's call recorded here: no server change needed.)*

For the Custom source this switch is the only route that asks for usage. The old route ("Request usage in
streaming responses" + "Apply optimizations to Custom source") stops adding `stream_options` for Custom,
since it never reached the provider; it keeps its other effects. The same limitation means the existing
`prompt_cache_key` and `prompt_cache_retention` features never reach any provider either. Fixing those is
out of scope; the README says so.

## Part 2: Move changing lorebook entries down

**Switch:** "Move changing lorebook entries down", **on by default**, with a depth setting (default 4).

**Where it applies:** every API and source, chat and text completion alike, because prefix reuse works
the same way everywhere (local backends reuse their prompt cache the same way). The non-goal about native
Claude and OpenRouter is about request fields and cache markers only, not about prompt content. The
settings text says the switch affects every API. *(Builder's call recorded here.)*

**Which entries stay.** Constant entries that don't roll an activation chance (chance off, or 100%). Their
text is the same every turn, so they help the cache where they are.

**Which entries move.** Every other activated entry placed "Before Char" or "After Char". That covers
keyword entries, recursion-activated entries, sticky entries, forced entries, and constant entries that
roll a chance. They move to "at depth N" (the depth setting) with the system role, and keep their order
relative to each other.

**Which entries are never touched.** Entries already at @Depth, in the Author's Note (top or bottom), in
the example messages (top or bottom), or in outlets.

**How.** The prompt is changed for one generation only. Entry objects in the loaded lorebooks are not
modified, and the timers (sticky, cooldown, delay) and the lorebook budget see the entries as they really
are. Whether this is done from the `WORLDINFO_SCAN_DONE` event or from a small hook in `world-info.js`
before the prompt is built is the builder's call, given that constraint. Note that `WORLDINFO_SCAN_DONE`
fires once per scan loop, not once per scan.

**Dry runs** (token counting, the prompt itemizer) apply the move too, so the counts match what is sent.

## Testing

Unit tests (Jest, `tests/`) for the pure helpers: the prefix comparison and estimate, message-level
comparison, cause detection (entry added, entry removed, entry text changed, message edited, old messages
dropped, append-only, other with snippet), and which entries stay or move.

End-to-end tests (Playwright, `tests/frontend/`) on a fake Custom endpoint, with a test lorebook holding
several keyword entries, a constant entry, a constant entry with a 50% chance, an @Depth entry and an
Author's Note entry. They must cover:

- **Move on.** Two turns with different keywords. The second request's start, up to the chat history,
  matches the first; the keyword entries appear at depth 4; the constant entry stays on top; the
  chance-rolled constant entry moves; the @Depth and Author's Note entries keep their places; the report
  says "Only the recent part changed".
- **Move off.** The same two turns show the break at the new keyword entry, by title and book.
- The report for an edited message (break at that message), a swipe and a continue (no break before the
  recent part), and a background request (not reported, and not used as the previous request).
- A sticky entry keeps its sticky behavior with the move on.
- The Custom usage switch: with it on, a streaming request **as received by the provider** carries
  `stream_options.include_usage`, and the provider's reported cached tokens show in the report. With it
  off, or for a non-streaming request, the field is absent. The user's own `stream_options` in "Include
  Body Parameters" is kept. Faking the reply in the browser can't prove this, so this test runs a small
  local fake OpenAI-compatible server that the SillyTavern server itself calls, and checks the body it
  received.
- An error inside the extension's hooks still lets the generation go through.
- The Lorebook Inspector shows moved entries as "at depth 4".
- After the run, the user's settings are unchanged and no test lorebook or character is left.

## Left to the builder

- Exact wording of labels, beyond the sketch above.
- How the depth setting is validated (a sensible range, e.g. 0–10).
- How to read the outgoing prompt (`GENERATE_AFTER_DATA`, `CHAT_COMPLETION_PROMPT_READY`, or the
  existing fetch wrapper), as long as it is the final text sent.
- How lorebook entry text is matched to the break point (e.g. from the Lorebook Inspector's record of the
  request, or the `WORLD_INFO_ACTIVATED` event).
- How the git tracking is set up (see Constraints).
- README updates describing the two new features and the new switches.
