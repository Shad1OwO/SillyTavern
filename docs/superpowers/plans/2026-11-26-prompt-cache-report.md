# Prompt Cache Report and Lorebook Move Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend the Prompt Cache Optimizer with a per-request cache report, a switch that moves changing lorebook entries down to a depth, and a working way to ask Custom endpoints for cache numbers.

**Architecture:** Pure comparison and placement logic goes in `cache-utils.js` (no imports, Jest-tested). `index.js` wires it to SillyTavern events: `WORLDINFO_SCAN_DONE` swaps moved copies into the activated-entries map; `GENERATE_AFTER_DATA` captures each real request and compares it with the previous one in memory; `CHAT_COMPLETION_SETTINGS_READY` merges the usage request into that request's `custom_include_body`. The existing fetch observer attaches provider numbers to the pending report.

**Tech Stack:** Vanilla ES modules, jQuery, SillyTavern event bus, Jest (`tests/`), Playwright e2e on msedge (`tests/frontend/`).

**Spec:** `docs/superpowers/specs/2026-11-26-prompt-cache-report-design.md`

## Global Constraints

- Extension folder: `public/scripts/extensions/third-party/prompt-cache-optimizer/`. Git ignores `public/scripts/extensions/third-party`, so files there are added with `git add -f`.
- `cache-utils.js` keeps no imports. Anything needing a library takes it as a parameter.
- New settings in `extension_settings.promptCacheOptimizer`, defaults filled by `getSettings()`: `moveLorebookEntries: true`, `moveDepth: 4` (integer 0–10, else 4), `requestCustomUsage: false`.
- Prompt text is never written to disk, settings, chat metadata or the console. The previous request lives in memory only and is cleared on `CHAT_CHANGED`.
- Every new hook catches its own errors and leaves the request as it was.
- No new dependencies. No server (`src/`) changes. No changes to lorebook files.
- UI copy, exactly:
  - "Repeats the previous one: {N}% (estimate)"
  - "Provider says: {cached} / {total} tokens cached ({P}%)", or "Provider says: no cache numbers"
  - "Cache broke at: {cause}"
  - "Only the recent part changed"
  - "Nothing broke"
  - Switch labels: "Move changing lorebook entries down", "Depth", "Ask Custom endpoint to report cache numbers"
- Cause copy:
  - `lorebook entry "{title}" ({world}) appeared` / `… was removed` / `… changed`
  - `chat message #{n} was edited` / `chat message #{n} was removed`
  - `old messages were dropped (the chat is longer than the context)`
  - `request message #{i} ({role})`
  - Every cause except the last is followed by `, in request message #{i} ({role})`. `{i}` is 1-based.
- The move-switch settings text says it affects every API. The Custom usage switch text says: "Turn this off again if requests start failing."
- Tests never call a real provider and leave the user's settings unchanged. The final step of Task 4 checks this with a settings snapshot diff of 0, and checks that no test character or lorebook is left.
- Commit messages carry no attribution lines. Nothing is pushed.

## Review Focus

1. **Very large prompts.** This user's context is about 923k tokens. Comparing two prompts of 2M characters must take well under 200 ms and must not keep more than one previous request. Pinned in Task 1 (`compareRequests` timing test).
2. **Text appearing twice.** An entry's text may also appear in a chat message. The cause must be the span that contains the break point, not the first match in the prompt. Pinned in Task 1 (`classifyBreak picks the span at the break`).
3. **Old entries without a position.** `position` may be undefined. The prompt builder skips such entries, so the move must leave them alone. Pinned in Task 1 (`shouldMoveEntry`).
4. **Bad "Include Body Parameters".** Invalid YAML, JSON, or a non-object must pass through unchanged and never throw. Pinned in Task 1 (`mergeUsageIntoIncludeBody`).
5. **Text completion APIs.** A string prompt must give an estimate, a lorebook cause and a snippet, with no message numbers. Pinned in Task 1 (`toSegments` / `classifyBreak` string cases).

---

### Task 1: Pure helpers

**Files:**
- Modify: `public/scripts/extensions/third-party/prompt-cache-optimizer/cache-utils.js`
- Test: `tests/prompt-cache-optimizer.test.js` (new)

**Interfaces:**
- Produces, all exported from `cache-utils.js`:
  - `shouldMoveEntry(entry: {position?: number, constant?: boolean, useProbability?: boolean, probability?: number}): boolean`. True only for position 0 or 1 (world_info_position before/after), except constant entries with no chance roll (`!useProbability || probability === 100`).
  - `moveEntry(entry: object, depth: number, systemRole: number): object`. Returns a copy `{...entry, position: 4, depth, role: systemRole, pcoMoved: true}`. The original is not touched.
  - `toSegments(prompt: string | {role?: string, content?: any}[]): {role: string, text: string}[]`.
    - An array gives one segment per message. Content parts are joined like the Lorebook Inspector's `getPromptText`.
    - A string gives `[{role: '', text}]`.
    - Anything else gives `[]`.
  - `compareRequests(prev: Segment[], cur: Segment[]): {estimate: number, sharedChars: number, totalChars: number, breakSegment: number, breakOffset: number, appendOnly: boolean}`.
    - Works on the flattened text, each segment as `${role}\n${text}\n`.
    - `estimate` is `sharedChars / totalChars` (current request), or 0 when `totalChars` is 0.
    - `breakSegment` is the current segment index at the first difference, or -1 when the two are identical.
    - `appendOnly` is true when the current flattened text starts with the whole previous one.
  - `classifyBreak(prev: Segment[], cur: Segment[], comparison, context): BreakReport`.
    - `context = {prevEntries, curEntries: {world, uid, title, content}[], prevChatTexts, curChatTexts: string[], depth: number}`.
    - `BreakReport = {kind: 'none'|'recent'|'lorebook'|'message-edited'|'message-removed'|'history-trimmed'|'other', segment: number, role: string, entry?: {title, world, change: 'appeared'|'removed'|'changed'}, messageNumber?: number, snippet?: {before: string, after: string}}`.
    - Rules apply in this order:
      1. `appendOnly` or identical → `'none'`.
      2. Fewer than `depth + 2` previous chat texts occur at or after the break in the previous flattened text → `'recent'`.
      3. An entry whose content span contains the break, in either request → `'lorebook'`, with `change` from the world.uid sets and contents.
      4. A previous chat text whose span contains the break → `'message-edited'` (still in `curChatTexts` with different text) or `'message-removed'`. When it is the first chat text the previous prompt contained, it is still in `curChatTexts` unchanged, and the current prompt no longer contains it → `'history-trimmed'`.
      5. Otherwise → `'other'` with up to 40 characters before and after the break in the current text.
  - `describeBreak(report: BreakReport): string`. Returns the cause copy from Global Constraints. For `'none'` it returns "Nothing broke", for `'recent'` "Only the recent part changed".
  - `mergeUsageIntoIncludeBody(text: string, yaml: {parse: Function, stringify: Function}): string`.
    - Empty or whitespace text → YAML for `{stream_options: {include_usage: true}}`.
    - Text that parses to an object without `stream_options` → that object with it added, stringified.
    - Otherwise (already has `stream_options`, invalid, or not an object) → `text` unchanged.

- [ ] **Step 1: Track the extension in git.** It is untracked because of `.gitignore`. Commit it unchanged first so later diffs show only this plan's work:

```bash
git add -f public/scripts/extensions/third-party/prompt-cache-optimizer
git commit -m "chore: track the Prompt Cache Optimizer extension in uxplus"
```

- [ ] **Step 2: Write the failing tests** in `tests/prompt-cache-optimizer.test.js`. Import from `../public/scripts/extensions/third-party/prompt-cache-optimizer/cache-utils.js` and `yaml` from `yaml`. Tests and their assertions:
  - `shouldMoveEntry`:
    - keyword entry at position 0 → true; at position 1 → true
    - constant without chance → false
    - constant with `useProbability: true, probability: 50` → true
    - constant with probability 100 → false
    - positions 2, 3, 4, 5, 6, 7 → false
    - position undefined → false
  - `moveEntry` → position 4, the given depth and role, `pcoMoved` true, and the input object unchanged.
  - `toSegments`:
    - `[{role:'system', content:'A'}, {role:'user', content:[{type:'text', text:'B'}, {type:'image_url'}]}]` → `[{role:'system', text:'A'}, {role:'user', text:'B'}]`
    - `'plain'` → `[{role:'', text:'plain'}]`
    - `null` → `[]`
  - `compareRequests`:
    - Identical → estimate 1, breakSegment -1.
    - Current = previous plus a new segment → appendOnly true.
    - Difference in segment 1 → breakSegment 1, and `sharedChars` equals the flattened length up to the difference.
    - Timing: two 2,000,000-character single-segment prompts differing at the last character compare in under 200 ms.
  - `classifyBreak`. The previous request is system, then the chat texts `['Hello', 'my cat', 'Nice cat', 'a dog']` as alternating assistant and user segments, then a final `'Post'` system segment.
    - New user and assistant messages added before 'Post' → `'recent'` with depth 0.
    - Swipe (last assistant segment removed) → `'recent'` with depth 0.
    - A keyword entry text that appears inside the system segment → `'lorebook'`, `change: 'appeared'`, with title and world.
    - An entry missing from the current request → `'removed'`. The same world.uid with new content → `'changed'`.
    - `'my cat'` edited to `'my dog'` → `'message-edited'`, messageNumber 1.
    - `'Hello'` gone from the prompt but still first in `curChatTexts` → `'history-trimmed'`.
    - **`classifyBreak picks the span at the break`:** an entry's text also appears earlier in a chat message, and the break is inside the entry's span in the system segment → `'lorebook'`, not a message cause.
    - A difference with no entry or chat match → `'other'`, with a snippet whose `before` ends and `after` starts at the break.
    - String prompts (from `toSegments('…')`): an added entry → `'lorebook'`; an unmatched change → `'other'`. No messageNumber in either.
  - `describeBreak` → each kind gives the exact copy from Global Constraints, e.g. `lorebook entry "Weather" (Book) appeared, in request message #1 (system)`.
  - `mergeUsageIntoIncludeBody`:
    - `''` → parses to `{stream_options:{include_usage:true}}`
    - `'temperature: 1'` → parses to both keys
    - `'stream_options:\n  include_usage: false'` → unchanged
    - `'{"top_k": 5}'` → parses to both keys
    - `'a: [1'` (invalid) → unchanged
    - `'- 1\n- 2'` (a list) → unchanged

- [ ] **Step 3: Run the tests and watch them fail.**

Run: `cd tests && node --experimental-vm-modules node_modules/jest/bin/jest.js --config jest.config.json prompt-cache-optimizer`
Expected: FAIL, the helpers are not exported.

- [ ] **Step 4: Implement the helpers** in `cache-utils.js` with the signatures above and JSDoc typedefs `Segment` and `BreakReport`. The comparison is a single linear scan over the flattened strings, to meet the timing test.

- [ ] **Step 5: Run the tests and lint.**

Run: the Jest command from Step 3, then `node node_modules/eslint/bin/eslint.js public/scripts/extensions/third-party/prompt-cache-optimizer tests/prompt-cache-optimizer.test.js`
Expected: all tests PASS; lint prints nothing.

- [ ] **Step 6: Commit.**

```bash
git add -f public/scripts/extensions/third-party/prompt-cache-optimizer/cache-utils.js
git add tests/prompt-cache-optimizer.test.js
git commit -m "feat(prompt-cache): helpers to compare requests, name what broke the cache, and choose entries to move"
```

### Task 2: Move changing lorebook entries down

**Files:**
- Create: `tests/frontend/st-test-fixtures.js` (fixtures moved out of `LorebookInspector.e2e.js`)
- Modify: `tests/frontend/LorebookInspector.e2e.js` (imports the fixtures; no test changes)
- Modify: `public/scripts/extensions/third-party/prompt-cache-optimizer/index.js`, `settings.html`
- Test: `tests/frontend/PromptCache.e2e.js` (new)

**Interfaces:**
- Consumes: `shouldMoveEntry`, `moveEntry` (Task 1).
- Produces:
  - `st-test-fixtures.js` exports:
    - `setupBook(page, {book, entries, originalKey, options})` and `teardownBook(page, {book, originalKey})`. Entry definitions gain optional `position`, `depth`, `useProbability`, `probability`, `sticky`.
    - `setupChat(page, {key, avatarName, source = 'openai', customUrl = '', fakeInBrowser = true}) → FakeApi`. It also saves and restores `custom_url`, `custom_model` and `custom_include_body`.
    - `teardownChat(page, {key, avatarName})`, `waitIdle`, `send`, `swipeAndWait`.
    - They behave exactly as the current inline versions do.
  - `index.js`: settings `moveLorebookEntries` and `moveDepth`, and a `WORLDINFO_SCAN_DONE` listener. For each value of `args.activated.entries` where `shouldMoveEntry` is true and `pcoMoved` is not, it sets `moveEntry(entry, moveDepth, extension_prompt_roles.SYSTEM)` under the same key. It does nothing when the master switch or this switch is off.
  - `settings.html`: checkbox `#pco_move_entries`, number `#pco_move_depth` (min 0, max 10).

- [ ] **Step 1: Move the fixtures** into `st-test-fixtures.js` and import them in `LorebookInspector.e2e.js`.

Run: `sh .superpowers/sdd/2026-11-19-ux-ui-modes/run.sh frontend/LorebookInspector.e2e.js --workers=1`
Expected: the same count passes as before the move (37).

- [ ] **Step 2: Write the failing e2e tests** in `PromptCache.e2e.js`.
  - Setup: a book `PCO_TEST_BOOK` with:
    - "Weather" [rain, storm] at position 0
    - "Animals" [cat] at position 1
    - "Rules": constant, position 0
    - "Maybe": constant, position 0, chance 50% with `useProbability`
    - "Deep" [rain] at position 4, depth 1
    - "Note" [rain] at position 3 (Author's Note bottom)
    - "Sticky" [stormy] at position 0, sticky 3
  - Settings: scan depth 2, the fake chat on the openai source with stream off (test character `pco_test`, original-settings keys `pco_test_original_wi` and `pco_test_original_api`), PCO's `moveLorebookEntries` on and `moveDepth` 4.
  - "Chat-history messages" below means request messages whose content contains a chat message's text. Depths are counted in chat-history messages only, because post-history prompts may follow them.
  - Tests:
    - **`move on keeps the top of the prompt the same`:** send "it is raining rain", then "a cat". In both request bodies (`api.bodies`), every message before the first chat-history message is identical. "Weather" and "Animals" text is not in the first system message. "Rules" text is in it.
    - **`moved entries go to depth 4`:** send "hello", "hi there", then "a cat", so the request has at least 5 chat-history messages. The "Animals" text is a system message with exactly 4 chat-history messages after it.
    - **`chance-rolled constant entries move`:** stub `Math.random` in the page to return 0, so the 50% roll passes, and restore it after the send. "Maybe" text is sent, but not in the first system message.
    - **`other placements are untouched`:** "Deep" text has exactly 1 chat-history message after it, and "Note" text is inside the Author's Note prompt, the same as with the move off.
    - **`dry runs move too`:** `checkWorldInfo(['a cat'], 8192, true, {trigger: 'normal'})` returns "Animals" in `allActivatedEntries` with position 4 and depth 4.
    - **`move off leaves entries in place`:** with the switch off, "Weather" text is in the first system message.
    - **`sticky entries stay sticky`:** send "stormy", then two messages without the keyword. "Sticky" text is sent in all three requests.
    - **`the inspector shows the new place`:** `getChatLog()` reports "Weather" with position 4 and depth 4.

- [ ] **Step 3: Run them and watch them fail.**

Run: `sh .superpowers/sdd/2026-11-19-ux-ui-modes/run.sh frontend/PromptCache.e2e.js --workers=1`
Expected: the move tests FAIL, with entries still in the first system message. `move off leaves entries in place` passes already, which is expected because it pins today's behavior.

- [ ] **Step 4: Implement** the settings defaults, the listener, the two controls (with the "affects every API" text) and the `loadSettings`/`bindUI` wiring.

- [ ] **Step 5: Run the PromptCache, LorebookInspector and UxModes e2e files plus lint.**

Run: `sh .superpowers/sdd/2026-11-19-ux-ui-modes/run.sh frontend/PromptCache.e2e.js frontend/LorebookInspector.e2e.js frontend/UxModes.e2e.js --workers=1`
Expected: all pass; lint clean on changed files.

- [ ] **Step 6: Commit.**

```bash
git add -f public/scripts/extensions/third-party/prompt-cache-optimizer/index.js public/scripts/extensions/third-party/prompt-cache-optimizer/settings.html
git add tests/frontend/st-test-fixtures.js tests/frontend/LorebookInspector.e2e.js tests/frontend/PromptCache.e2e.js
git commit -m "feat(prompt-cache): move changing lorebook entries down so the top of the prompt can be cached"
```

### Task 3: Cache report

**Files:**
- Modify: `public/scripts/extensions/third-party/prompt-cache-optimizer/index.js`, `settings.html`, `style.css`
- Test: `tests/frontend/PromptCache.e2e.js`

**Interfaces:**
- Consumes: `toSegments`, `compareRequests`, `classifyBreak`, `describeBreak` (Task 1). Also `getPendingLorebookRecord()` from `public/scripts/lorebook-inspector/index.js` (entries with world, uid, title and content).
- Produces, exported from `index.js`:
  - `getLastReport(): CacheReport | null`, where `CacheReport = {estimate: number, report: BreakReport, text: string, usage: CacheUsage | null}` and `text` is the `describeBreak` output.
  - `resetCacheReport(): void`, used by tests.
  - Behavior:
    - **Generation type:** remember the type from each non-dry `GENERATION_STARTED`.
    - **Capture** on non-dry `GENERATE_AFTER_DATA`, skipping types `quiet` and `impersonate`. Build `{chatId, segments, chatTexts, entries, depth}` from:
      - the data's `prompt`, `input` or `messages`
      - the current chat's message texts
      - the pending lorebook record's entries
      - the deepest depth in use: the move depth when the move is on, any @Depth entries in the record, the Author's Note depth when its text is non-empty, and the character's depth prompt depth when non-empty
    - **Compare** the capture with the previous one from the same chat, then make it the previous one. The first request in a chat has no report.
    - **Provider numbers:** the existing `recordUsage` attaches its usage to the report made for this request. A later request without a report leaves the last one alone.
  - UI:
    - Block `#pco_last_report` above `#pco_stats`, using the exact copy.
    - When "show toasts" is on, one toast per reported request with the estimate, the cause, and the provider numbers when present.
    - `/prompt-cache-stats` ends with the last report's text.

- [ ] **Step 1: Write the failing e2e tests** in `PromptCache.e2e.js`, using the book and fake chat from Task 2:
  - **`report says only the recent part changed`:** with the move on, send "rain", then "a cat". The report kind is `'recent'`, the estimate is over 0.5, and `#pco_last_report` shows "Only the recent part changed".
  - **`report names the lorebook entry with the move off`:** move off, send "hello", then "a cat". The kind is `'lorebook'` with entry "Animals" (`PCO_TEST_BOOK`) appeared, and the panel text contains `lorebook entry "Animals" (PCO_TEST_BOOK) appeared`.
  - **`report names an edited message`:** send three messages, set `chat[1].mes` to new text in the page (the prompt is built from it), then send again. The kind is `'message-edited'` and messageNumber is 1.
  - **`toast and slash command show the cause`:** with "show toasts" on and the move off, send "hello", then "a cat". A toast contains `lorebook entry "Animals"`, and `/prompt-cache-stats` returns text ending with the report's `text`.
  - **`swipe and continue are recent`:** after a send, swiping gives `'recent'`, and so does `/continue`.
  - **`background requests are not reported`:** after a send, run `generateQuietPrompt` with any prompt. `getLastReport()` is unchanged, and the next send compares against the send before the quiet request (`'recent'`).
  - **`provider numbers show when reported`:** the fake JSON reply includes `usage: {prompt_tokens: 100, prompt_tokens_details: {cached_tokens: 80}}`. The report usage shows 80 / 100, and the panel says "Provider says: 80 / 100 tokens cached (80.0%)".
  - **`no prompt text is stored`:** after sends, the JSON of `extension_settings.promptCacheOptimizer` and of `chat_metadata` contains none of the test entries' text.
  - **`a failing hook still sends`:** stub `toSegments` to throw (through a test-only flag `window.__pcoFailReport = true`, read inside the capture's try block). The send still produces a reply, and the console shows only the extension's warning.

- [ ] **Step 2: Run them and watch them fail.**

Run: `sh .superpowers/sdd/2026-11-19-ux-ui-modes/run.sh frontend/PromptCache.e2e.js --workers=1 -g "report|background|provider numbers|no prompt text|failing hook"`
Expected: FAIL, `getLastReport` is not exported.

- [ ] **Step 3: Implement** the capture, comparison, report storage, `recordUsage` attachment, panel block, toast and slash command text. Use the copy from Global Constraints. Keep the `__pcoFailReport` check inside the capture's try block, with a comment saying it exists for tests.

- [ ] **Step 4: Run the PromptCache, LorebookInspector and UxModes e2e files plus lint.**

Run: the command from Task 2 Step 5.
Expected: all pass; lint clean.

- [ ] **Step 5: Commit.**

```bash
git add -f public/scripts/extensions/third-party/prompt-cache-optimizer/index.js public/scripts/extensions/third-party/prompt-cache-optimizer/settings.html public/scripts/extensions/third-party/prompt-cache-optimizer/style.css
git add tests/frontend/PromptCache.e2e.js
git commit -m "feat(prompt-cache): report how much of each request repeats and what broke the cache"
```

### Task 4: Ask Custom endpoints for cache numbers

**Files:**
- Modify: `public/scripts/extensions/third-party/prompt-cache-optimizer/index.js`, `settings.html`, `README.md`
- Test: `tests/frontend/PromptCache.e2e.js`

**Interfaces:**
- Consumes: `mergeUsageIntoIncludeBody` (Task 1), with `yaml` from `public/lib.js`; `setupChat(..., {source: 'custom', customUrl, fakeInBrowser: false})` (Task 2).
- Produces:
  - Setting `requestCustomUsage` with checkbox `#pco_custom_usage`.
  - In `onChatCompletionSettingsReady`, for source Custom with `stream` true and the switch on: `generate_data.custom_include_body = mergeUsageIntoIncludeBody(generate_data.custom_include_body ?? '', yaml)`.
  - The existing `stream_options` branch no longer applies to Custom.
  - README:
    - describes the report, the move, and the new switch
    - states that `prompt_cache_key` and `prompt_cache_retention` do not reach providers, because the server only forwards known fields

- [ ] **Step 1: Write the failing e2e tests.**
  - A Node `http` server on `127.0.0.1` with a random port handles `POST /v1/chat/completions`. It records each body, and when `stream` is set it answers with SSE:
    - one content chunk
    - a usage chunk `{choices: [], usage: {prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: {cached_tokens: 64}}}`
    - `[DONE]`
  - Without `stream`, it answers JSON with the same usage.
  - The server starts in `beforeAll` and closes in `afterAll`.
  - Tests:
    - **`custom usage switch reaches the provider`:** switch on, stream on, send "hello". The body the fake server received has `stream_options.include_usage === true`, and the report usage shows 64 / 100.
    - **`custom usage switch off sends nothing extra`:** switch off. The received body has no `stream_options`.
    - **`non-streaming requests are left alone`:** switch on, stream off. No `stream_options`.
    - **`the user's own stream_options wins`:** "Include Body Parameters" set to `stream_options:\n  include_usage: false`. The received body has `include_usage === false`, and the saved `oai_settings.custom_include_body` is unchanged after the send.
    - **`old route no longer adds stream_options on Custom`:** "Apply optimizations to Custom source" on, the new switch off. The browser request body has no `stream_options`.

- [ ] **Step 2: Run them and watch them fail.**

Run: `sh .superpowers/sdd/2026-11-19-ux-ui-modes/run.sh frontend/PromptCache.e2e.js --workers=1 -g "custom usage|non-streaming|own stream_options|old route"`
Expected: `custom usage switch reaches the provider` FAILs because no `stream_options` arrives. `old route…` FAILs because `stream_options` is in the browser body. The two "nothing extra" tests pass already, pinning current behavior.

- [ ] **Step 3: Implement** the setting, the checkbox (with the "Turn this off again if requests start failing." text), the merge, the old-route change and the README.

- [ ] **Step 4: Full verification.** Snapshot `data/default-user/settings.json` first. Then run:
  - `sh .superpowers/sdd/2026-11-19-ux-ui-modes/run.sh frontend/PromptCache.e2e.js frontend/LorebookInspector.e2e.js frontend/UxModes.e2e.js frontend/MultiImport.e2e.js --workers=1`
  - Jest: `prompt-cache-optimizer` and `lorebook-inspector`
  - Lint on every changed file
  - A diff of the settings snapshot against `data/default-user/settings.json`

  Expected: all e2e and Jest tests pass, lint is clean, there are 0 settings differences, and no `lbi_test` or `pco_test` character and no `LBI_TEST_BOOK` or `PCO_TEST_BOOK` lorebook is left in the data folders.

- [ ] **Step 5: Commit.**

```bash
git add -f public/scripts/extensions/third-party/prompt-cache-optimizer/index.js public/scripts/extensions/third-party/prompt-cache-optimizer/settings.html public/scripts/extensions/third-party/prompt-cache-optimizer/README.md
git add tests/frontend/PromptCache.e2e.js
git commit -m "feat(prompt-cache): ask Custom endpoints for cache numbers through Include Body Parameters"
```
