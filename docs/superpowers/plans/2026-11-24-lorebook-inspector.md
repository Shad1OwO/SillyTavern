# Lorebook Inspector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "Lorebook Inspector" item to the chat ☰ menu. It shows, for each message in the current chat, which lorebook entries were really sent, why each one fired (the matched keywords), and the text that was sent.

**Architecture:**
- **Capture:** `checkWorldInfo` (world-info.js) records the reason for each activation as it happens. After the prompt is built, it returns a `sentEntries` list.
- **Module:** a new `lorebook-inspector/` module holds that list as a pending record. It confirms each entry against the outgoing request (`GENERATE_AFTER_DATA`), then attaches the record to the reply (`message.extra` and the current swipe) or to the chat's background list.
- **UI:** a popup opened from `#options` renders the current chat's timeline.

**Tech Stack:** vanilla ES modules + jQuery, SillyTavern `eventSource`/`event_types`, `Popup` (`public/scripts/popup.js`), `t` (`public/scripts/i18n.js`). Tests: jest for pure helpers, Playwright e2e on msedge.

**Spec:** `docs/superpowers/specs/2026-11-24-lorebook-inspector-design.md`

## Global Constraints

- Log only entries that actually went into a real request. Never infer from entry settings.
- Never log when `isDryRun` is true (token counting, prompt previews, itemizer).
- One log per chat. A new chat shows "Nothing sent yet in this chat". Records never appear in another chat.
- The hooks only observe: no change to which entries activate, their order, budget, probability or groups.
- Keep the `world-info.js` diff small. Mark each hook with a `// Lorebook Inspector:` comment.
- Show every matched primary keyword of an entry, in the entry's own keyword order, with the entry listed once.
- Description = entry content after macros and regex, exactly as added to the prompt. Clip above 300 characters with "Show more"; always store the full text.
- Records live in `chat[id].extra.lorebook_inspector` (and the current `swipe_info[swipe_id].extra`). Background and impersonate records live in `chat_metadata.lorebook_inspector_background`, capped at the last 50.
- All user-facing text goes through `t```. Must work in Classic, Enhanced and Sidebar styles and at phone width.
- Commits are local only. Never push.

## Review Focus

1. **Streaming on:** the streaming path snapshots `swipe_info` *before* `MESSAGE_RECEIVED`. The record must still reach the current swipe → test `streamed swipe keeps its own record` (Task 3).
2. **Generation fails** (the API returns an error): no record is attached, and the stale pending record must not attach to the next reply → test `failed request leaves no record and does not leak` (Task 3).
3. **Entry text containing HTML** like `<b>` or `<img onerror>`: it must show as plain text, never rendered → test `description is shown as plain text` (Task 4).
4. **Deleted messages:**
   - the message's record goes with it
   - background lines pointing past the end of the chat are hidden
   → test `deleting a message removes its record` (Task 3).
5. **Old chats and messages with no `extra`:** they show "No record for this message" without errors → test `messages without records show no record` (Task 4).

## Data shapes (shared by all tasks)

```js
/**
 * @typedef {'keyword'|'constant'|'sticky'|'decorator'|'forced'} SentReason
 * @typedef {object} SentEntry
 * @property {string} world        lorebook name
 * @property {number} uid
 * @property {string} title        entry.comment, or '' if none
 * @property {SentReason} reason
 * @property {boolean} viaRecursion  true when activated during scan_state.RECURSION
 * @property {string[]} keys        matched primary keywords as written in the entry ([] unless reason is 'keyword')
 * @property {string[]} secondaryKeys matched secondary keywords (AND ANY / AND ALL only)
 * @property {string} content       final text added to the prompt
 * @property {number} position      world_info_position value
 * @property {number|null} depth
 * @property {number|null} role
 * @property {string|null} outlet
 * @property {boolean} [inPrompt]   set by the GENERATE_AFTER_DATA check
 *
 * @typedef {object} LorebookRecord
 * @property {string} trigger       generation type (globalScanData.trigger)
 * @property {number} time          Date.now()
 * @property {string} replyTo       first 80 chars of the nearest earlier user message ('' if none)
 * @property {SentEntry[]} entries  in prompt order
 *
 * message.extra.lorebook_inspector: LorebookRecord[]   // [0] = reply, later items = "Continued"
 * chat_metadata.lorebook_inspector_background:
 *   Array<LorebookRecord & { afterMessage: number, kind: 'background'|'impersonate' }>
 */
```

---

### Task 1: Pure helpers

**Files:**
- Create: `public/scripts/lorebook-inspector/record.js` (no imports at all, so jest can load it directly)
- Test: `tests/lorebook-inspector.test.js`

**Interfaces:**
- Produces:
  - `getPromptText(generateData: object): string`. Returns `generateData.prompt` when it is a string. Otherwise it joins `messages[].content`: string content as is, array content by its `text` parts, separated by `\n`. Returns '' for anything else.
  - `markInPrompt(entries: SentEntry[], promptText: string): SentEntry[]`. Returns new objects with `inPrompt = entry.content !== '' && promptText.includes(entry.content)`.
  - `clipText(text: string, limit = 300): { short: string, clipped: boolean }`
  - `trimBackground(list: any[], max = 50): any[]`. Keeps the last `max` items.
  - `makeReplyTo(chat: object[], beforeIndex: number): string`. Returns the nearest `is_user` message before `beforeIndex`, `mes` sliced to 80 chars, or ''.

- [ ] **Step 1: Write the failing tests** in `tests/lorebook-inspector.test.js`:
  - `getPromptText reads text completion prompt`: `{ prompt: 'A banana' }` → `'A banana'`
  - `getPromptText joins chat messages`: `{ messages: [{content:'cat'}, {content:[{type:'text',text:'rain'},{type:'image_url'}]}] }` → `'cat\nrain'`
  - `markInPrompt flags present and missing`: two entries with contents `'Cats nap.'` and `'Rain falls.'`, prompt `'x Cats nap. y'` → `[true, false]`. The input objects are not mutated.
  - `markInPrompt treats empty content as not in prompt`
  - `clipText leaves short text`: 300 chars → `clipped:false`. 301 chars → `short.length === 300 && clipped`
  - `trimBackground keeps last 50`: 60 items → items 10..59
  - `makeReplyTo finds the nearest earlier user message`: chat `[u:'Hi', a, u:'my cat…(100 chars)', a]`, index 3 → the first 80 chars of the second user message. Index 0 → `''`.

- [ ] **Step 2: Run and confirm failure**
  Run: `cd tests && node --experimental-vm-modules node_modules/jest/bin/jest.js --config jest.config.json lorebook-inspector`
  Expected: FAIL, module not found.

- [ ] **Step 3: Implement the five functions** in `record.js` with JSDoc types from "Data shapes".

- [ ] **Step 4: Run again** → all 7 PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add public/scripts/lorebook-inspector/record.js tests/lorebook-inspector.test.js
  git commit -m "feat(lorebook-inspector): add record helpers"
  ```

---

### Task 2: Capture inside the lorebook scan

**Files:**
- Modify: `public/scripts/world-info.js`
  - `checkWorldInfo` (starts ~line 4752)
  - the activation branches ~4940–5050
  - the prompt-building loop ~5269
  - both return statements (~4793 and ~5351)
  - `getWorldInfoPrompt` ~893
- Test: `tests/frontend/LorebookInspector.e2e.js` (create; `describe('Capture')`)

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces:
  - `checkWorldInfo(...)` results gain `sentEntries: SentEntry[]`, which is `[]` on the early return.
  - `getWorldInfoPrompt` (non-dry only) calls `setPendingLorebookRecord(sentEntries, globalScanData.trigger)`, imported from `./lorebook-inspector/index.js`.
  - Task 2 creates that module with this single export: `export function setPendingLorebookRecord(entries, trigger) {}`. It stores the values in `pending` and exposes `getPendingLorebookRecord()` for the test. Task 3 fills in the module.

- [ ] **Step 1: Write the failing capture tests.**
  - Each test creates a lorebook with `createNewWorldInfo(name, { interactive: false })`, as `WorldInfoRenameChatLore.e2e.js` does.
  - It adds entries via `saveWorldInfo`, activates the lorebook globally, then calls `checkWorldInfo(fakeChat, 8192, false, { trigger: 'normal' })`. Here `fakeChat` is an array of message strings, newest first, which is what `checkWorldInfo` receives.
  - Global scan depth is set to 1 for all tests (`#world_info_depth`).
  - Entries:
    - Fruits `['banana','mango']`
    - Animals `['cat','dog']`
    - Weather `['rain','storm']`
    - Activity `['run','walk']`
    - World rules (constant)
    - Ripe Banana: primary `['banana']`, secondary `['ripe']`, AND ANY
    - Dog Lover: content `'Loves every dog.'`, key `['loves']`

  The tests below assert on `sentEntries` by `title → keys`. Each one also asserts the **exact** list of titles, so anything extra fails.
  - `one keyword`: `['I saw a cat']` → Animals `['cat']`, World rules. Nothing else.
  - `two entries in one message`: `['mango and storm']` → Fruits `['mango']`, Weather `['storm']`, World rules.
  - `scan depth 1 ignores older message`: `['mango and storm', 'I saw a cat']` → no Animals.
  - `no keywords`: `['hello there']` → World rules only.
  - `user sentence`: `['my cat like to run when it rain']` → Animals `['cat']`, Activity `['run']`, Weather `['rain']`, World rules. Fruits is absent.
  - `same entry several keywords`: `['the storm brought rain']` → Weather once, keys `['rain','storm']`.
  - `mixed`: `['my cat like to run when it rain and storm']` → exactly 4 entries, and Weather has `['rain','storm']`.
  - `different keyword per message`: two separate scans, `['a dog']` and then `['a cat']` → Animals `['dog']`, then `['cat']`.
  - `secondary keywords`: `['a banana']` → no Ripe Banana. `['a ripe banana']` → Ripe Banana, `keys ['banana']`, `secondaryKeys ['ripe']`.
  - `recursion`: recursive scanning on, `['he loves it']` → Dog Lover (`keyword`, `['loves']`), and Animals with `keys ['dog']` and `viaRecursion: true`.
  - `case and whole words`:
    - `['Mango time']` with case-insensitive → Fruits `['mango']`
    - `['cats here']` with whole-words on → no Animals
    - `['cats here']` with whole-words off → Animals `['cat']`
  - `content is final text`: an entry whose content is `'{{char}} likes cats'` → `content` contains the character's real name and no `{{char}}`.
  - `constant reason`: World rules has `reason: 'constant'` and `keys: []`.
  - `dry run records nothing`: `checkWorldInfo(..., true, ...)` → `getPendingLorebookRecord()` is unchanged.

- [ ] **Step 2: Run and confirm failure**
  Run: `sh .superpowers/sdd/2026-11-19-ux-ui-modes/run.sh frontend/LorebookInspector.e2e.js --workers=1`. The dev server must be running on 8123.
  Expected: FAIL, `sentEntries` is undefined.

- [ ] **Step 3: Record reasons.**
  - In `checkWorldInfo`, next to `allActivatedEntries`, declare `const inspectorReasons = new Map();`, keyed by `` `${entry.world}.${entry.uid}` ``.
  - At each `activatedNow.add(...)` branch, set the value `{ reason, viaRecursion: scanState === scan_state.RECURSION, keys, secondaryKeys }`:
    - sticky → `'sticky'`
    - `@@activate` → `'decorator'`
    - externally activated → `'forced'`
    - constant → `'constant'`
    - primary key → `'keyword'`
  - For `'keyword'`:
    - `keys = entry.key.filter(k => { const s = substituteParams(k); return s && buffer.matchKeys(textToScan, s.trim(), entry); })`
    - `secondaryKeys` = the secondary keys found by the same test, only for AND_ANY / AND_ALL; otherwise `[]`.

- [ ] **Step 4: Build `sentEntries`.**
  - In the prompt-building loop, after the `if (!content) return;` check, skip outlet entries with no `outletName`.
  - Unshift `{ world, uid, title: entry.comment ?? '', ...inspectorReasons.get(key), content, position, depth, role, outlet }`. Use the same unshift so the order matches the prompt.
  - Return `sentEntries` from both return statements.

- [ ] **Step 5: Hand off.** In `getWorldInfoPrompt`, when `!isDryRun`, call `setPendingLorebookRecord(activatedWorldInfo.sentEntries ?? [], globalScanData?.trigger ?? 'normal')`. Create `public/scripts/lorebook-inspector/index.js` with the stub described under Produces.

- [ ] **Step 6: Run again** → all Capture tests PASS. Also re-run `WorldInfoRenameChatLore.e2e.js` and `WorldInfoRenamePersonaLore.e2e.js` → PASS. That shows no change in behaviour.

- [ ] **Step 7: Commit**
  ```bash
  git add public/scripts/world-info.js public/scripts/lorebook-inspector/index.js tests/frontend/LorebookInspector.e2e.js
  git commit -m "feat(lorebook-inspector): record why each sent lorebook entry fired"
  ```

---

### Task 3: Attach records to messages and chats

**Files:**
- Modify: `public/scripts/lorebook-inspector/index.js`
- Modify: `public/script.js` (import and `initLorebookInspector()` next to `initUxModes()`)
- Test: `tests/frontend/LorebookInspector.e2e.js` (`describe('Per chat log')`)

**Interfaces:**
- Consumes:
  - `getPromptText`, `markInPrompt`, `trimBackground`, `makeReplyTo` (Task 1)
  - `setPendingLorebookRecord` (Task 2)
- Produces:
  - `initLorebookInspector(): void`
  - `getChatLog(): Array<{ kind: 'message', messageId: number, records: LorebookRecord[] | null } | { kind: 'background'|'impersonate', record: LorebookRecord, afterMessage: number }>`. Messages first, then background items sorted into place by `afterMessage`, newest first. Only non-user, non-system messages are listed. `records` is `null` when there is no record. Background items with `afterMessage >= chat.length` are left out.

**Behaviour to implement in `initLorebookInspector`:**
- `GENERATE_AFTER_DATA (data, dryRun)`: if `!dryRun` and there is a pending record, set its entries to `markInPrompt(entries, getPromptText(data))`. If the trigger is `quiet` or `impersonate`, push it to `chat_metadata.lorebook_inspector_background` with `afterMessage: chat.length - 1`, apply `trimBackground`, call `saveMetadataDebounced()` and clear pending.
- `MESSAGE_RECEIVED (id, type)`: if there is a pending record and `type` is not `first_message`, `command` or `extension`:
  - Build `{ trigger, time, replyTo: makeReplyTo(chat, id), entries }`.
  - If `type === 'continue'`, push it onto the existing array; otherwise replace the array.
  - Write it to `chat[id].extra.lorebook_inspector`, and also to `chat[id].swipe_info?.[chat[id].swipe_id]?.extra` when present.
  - Clear pending.
- `GENERATION_STOPPED` and `CHAT_CHANGED`: clear pending.

- [ ] **Step 1: Write the failing tests.**
  - Helper `fakeReply(page, texts[])`: `page.route('**/api/backends/chat-completions/generate', ...)` fulfils with OpenAI-shaped JSON `{ choices: [{ message: { role: 'assistant', content: texts.shift() } }] }`. It captures each request body into `page.requests[]`.
  - Setup:
    - `main_api = 'openai'`, chat completion source `openai`, `stream_openai = false`, then `setOnlineStatus('gpt-4o')`
    - select the first character, start a new chat with `doNewChat`
    - reuse Task 2's lorebook fixture
  - Messages are sent by filling `#send_textarea` and clicking `#send_but`, then waiting for the reply.

  Tests:
  - `new chat is empty`: `getChatLog()` has no records.
  - `records follow each message`: send `'I saw a cat'`, then `'mango and storm'`.
    - Reply 1 record: Animals `['cat']` + World rules.
    - Reply 2 record: Fruits + Weather + World rules.
    - Every entry has `inPrompt: true`, and each `content` is found in the captured request body.
  - `two chats stay separate`: chat A sends `'a cat'`. Start chat B → empty. B sends `'rain'` → B's log has only Weather + World rules. Reopen A → A's log is unchanged and has no Weather.
  - `survives reload`: after a reload, reopen the chat → same records.
  - `swipes keep their own record`:
    - Send `'a dog'` → swipe 0 has Animals `['dog']`.
    - Set the user message to `'mango'` (`chat[userIdx].mes = 'mango'`, then `saveChatConditional()`) and swipe right for a new reply → swipe 1 has Fruits `['mango']` and no Animals.
    - Swipe back left → `chat[id].extra.lorebook_inspector` is again swipe 0's record with Animals `['dog']`.
  - `streamed swipe keeps its own record` (Review Focus 1): `stream_openai = true`, and the route fulfils SSE `data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n` → `swipe_info[swipe_id].extra.lorebook_inspector` is present.
  - `continue adds a block`: Continue on the last reply → its array length is 2.
  - `background request`: `generateQuietPrompt({ quietPrompt: 'storm' })` → `chat_metadata.lorebook_inspector_background` has one item with kind `background` and Weather.
  - `impersonate is logged at chat level`: impersonate → a background item with kind `impersonate`.
  - `dry run adds nothing`: open the prompt itemizer or run a token count (`Generate('normal', {}, true)`) → the log is unchanged.
  - `failed request leaves no record and does not leak` (Review Focus 2): the route returns 500 once and then succeeds. After the failure there is no new record. The next successful reply's record matches *its own* message.
  - `deleting a message removes its record` (Review Focus 4): delete the last reply → `getChatLog()` drops it, and a background item that pointed at it is hidden.

- [ ] **Step 2: Run and confirm failure** with the same command as Task 2. Expected: the new tests FAIL.

- [ ] **Step 3: Implement** `initLorebookInspector` and `getChatLog` as specified above, and call `initLorebookInspector()` from `script.js`.

- [ ] **Step 4: Run again** → Capture and Per chat log tests all PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add public/scripts/lorebook-inspector/index.js public/script.js tests/frontend/LorebookInspector.e2e.js
  git commit -m "feat(lorebook-inspector): keep a per-chat, per-message log of sent entries"
  ```

---

### Task 4: Menu item and inspector window

**Files:**
- Create: `public/scripts/lorebook-inspector/view.js`
- Create: `public/css/lorebook-inspector.css`
- Modify:
  - `public/style.css`: `@import url(css/lorebook-inspector.css);` next to the ux-modes import
  - `public/index.html`: inside `#options .options-content`, after `#option_toggle_logprobs`, add `<a id="option_lorebook_inspector"><i class="fa-lg fa-solid fa-book-open"></i><span data-i18n="Lorebook Inspector">Lorebook Inspector</span></a>`
  - `public/scripts/lorebook-inspector/index.js`: add `openLorebookInspector()`, bound in `init`
- Test: `tests/frontend/LorebookInspector.e2e.js` (`describe('Inspector window')`)

**Interfaces:**
- Consumes:
  - `getChatLog()` (Task 3)
  - `clipText` (Task 1)
  - `Popup` / `POPUP_TYPE.TEXT` from `../popup.js`
  - `t` from `../i18n.js`
- Produces:
  - `renderInspector(log, chatName: string): HTMLElement` in view.js
  - `openLorebookInspector(): Promise<void>` in index.js

**Fixed copy and markup** (tests select on these classes):
- Title: `` t`Lorebook Inspector — ${chatName}` ``
- Empty state: `` t`Nothing sent yet in this chat` ``
- Message group `.lbiMessage`:
  - a header with `` t`Message #${id}` ``, `` t`reply to:` `` and the `replyTo` text in quotes
  - the count `` t`${n} entries` `` (or `` t`1 entry` ``)
  - only the newest group is open; the others are folded
- No record: `.lbiNoRecord` with `` t`No record for this message` ``
- "Continued" blocks: a sub-heading `` t`Continued` ``
- Background and impersonate items: header `` t`Background request` `` or `` t`Impersonate` ``, plus `` t`after message #${afterMessage}` ``
- Entry `.lbiEntry`:
  - `.lbiTitle`: the title, or `` t`Entry ${uid}` ``
  - `.lbiWorld`: the lorebook name
  - `.lbiReason`, by reason:
    - keyword: `` t`keyword: ${keys}` `` or `` t`keywords: ${keys.join(', ')}` ``, plus `` ` + ${secondaryKeys.join(', ')}` `` when secondary keys are present, plus `` t` (via another entry)` `` when `viaRecursion`
    - `` t`always on (constant)` ``
    - `` t`still active (sticky)` ``
    - `` t`@@activate` ``
    - `` t`forced by an extension or command` ``
  - `.lbiPlace`: the position label (before/after character, depth N, author's note top/bottom, example messages, outlet name)
  - `.lbiCheck`: `` ✔ t`in prompt` `` or `` ⚠ t`not found in final prompt` ``
  - `.lbiContent`: `textContent` only, never `innerHTML`, clipped with `clipText`, plus `a.lbiMore` `` t`Show more` ``, which swaps in the full text

- [ ] **Step 1: Write the failing tests.**
  - `menu item opens the inspector`: click `#options_button`, then `#option_lorebook_inspector` → the popup is visible with the title.
  - `empty new chat`: a new chat → `Nothing sent yet in this chat`.
  - `shows entries with keywords and description`: send `'my cat like to run when it rain and storm'`, then open:
    - one `.lbiMessage`
    - 4 `.lbiEntry`
    - the Weather entry's `.lbiReason` reads `keywords: rain, storm`
    - each `.lbiContent` equals the entry's content
    - each entry shows `in prompt`
  - `macro shown as sent`: the `{{char}}` entry shows the real character name.
  - `long description shows more`: a 400-char content → 300 chars plus `Show more`. A click shows all 400.
  - `newest message open, older folded`: two replies → only the first `.lbiMessage` is expanded.
  - `description is shown as plain text` (Review Focus 3): content `'<b>bold</b><img src=x onerror="window.__xss=1">'` → `.lbiContent` textContent includes `<b>bold</b>`, no `img` element inside, and `window.__xss` is undefined.
  - `messages without records show no record` (Review Focus 5): add a reply via `/sendas` or delete `extra` from one message, then open → `.lbiNoRecord` is visible and the console has no errors.
  - `works in every style and on phones`: for `classic`, `enhanced` and `sidebar` at a 375×812 viewport, the popup opens, and `document.documentElement.scrollWidth <= innerWidth`.

- [ ] **Step 2: Run and confirm failure**: the new tests FAIL.

- [ ] **Step 3: Implement** `renderInspector`, `openLorebookInspector`, the menu item and the CSS. Keep the styling minimal and theme-aware with the `--SmartTheme*` variables.

- [ ] **Step 4: Run** the whole file plus `UxModes.e2e.js` and `MultiImport.e2e.js` → all PASS. Then lint:
  ```
  node node_modules/eslint/bin/eslint.js public/scripts/lorebook-inspector/ public/scripts/world-info.js public/script.js tests/frontend/LorebookInspector.e2e.js
  ```
  Expected: no errors.

- [ ] **Step 5: Commit**
  ```bash
  git add public/scripts/lorebook-inspector/ public/css/lorebook-inspector.css public/style.css public/index.html tests/frontend/LorebookInspector.e2e.js
  git commit -m "feat(lorebook-inspector): add menu item and inspector window"
  ```

---

### Task 5: Real-app check

- [ ] **Step 1:** In the running app (port 8123), with a real lorebook:
  - send a few messages
  - open ☰ → Lorebook Inspector
  - switch chats
  - take screenshots in Classic and Sidebar, and one at phone width
- [ ] **Step 2:** Confirm that `git diff upstream/release --stat` lists only the files this plan names, plus the earlier uxplus files.
