# Lorebook Inspector — design

Date: 2026-11-24 · Branch: `uxplus` · Status: draft for review

## Why

Today you can't see which lorebook (World Info) entries SillyTavern actually put into a request. Looking at an entry's settings, such as "constant", doesn't answer that: entries also turn on through keywords, sticky, recursion, decorators and extensions. They can then still be dropped by the probability roll, the token budget or inclusion groups. The user wants a log of **what was really sent**, for each message, kept separately for each chat.

## What the user sees

- A new item, **Lorebook Inspector**, in the chat's ☰ (hamburger) menu (`#options`).
- It opens a window showing the log for the **current chat only**:
  - A new chat shows an empty state ("Nothing sent yet in this chat").
  - Switching chats shows that chat's own log. Nothing is mixed across chats.
- The log is grouped **per message**, newest first. Older messages are folded and open on click.

```
Lorebook Inspector — Chat: "Forest trip"
▼ Message #3 — reply to: "I ate a banana…"            2 entries
    🍌 Banana  (fruits)   keyword: banana     ✔ in prompt
       banana is a fruit having yellow color when it is fully ripe
    🔒 World rules  (setting)   always on (constant)   ✔ in prompt
       …
▼ Message #2 — reply to: "my cat like to run when it rain and storm"   4 entries
    🐱 Animals   (world)   keyword: cat              ✔ in prompt
       Cats are small furry pets that love to nap in the sun.
    🏃 Activity  (world)   keyword: run              ✔ in prompt
       Running is moving fast on foot; it makes you tired.
    🌧 Weather   (world)   keywords: rain, storm     ✔ in prompt
       Rain falls from grey clouds; storms bring thunder.
    🔒 World rules  (setting)   always on (constant)   ✔ in prompt
       The story takes place in a small village.
▶ Message #1 — reply to: "Hi there"                    1 entry
▶ Background request (Summarize) — after message #3    1 entry
```

For each entry it shows:
- the entry title (comment) and its lorebook name
- **why it was sent**: the matched keyword(s), or constant, sticky, `@@activate`, forced by an extension or command, or found through another entry's text (recursion)
- **the entry's description**: its content text, shown in full under the entry line, after macros and regex, exactly as it went into the prompt. For example, `{{char}}` shows as the real name. Text longer than about 300 characters is clipped with a "Show more" link (my call), and the full text is always kept in the record.
- where it was placed (before/after character, at depth N, author's note, outlet)
- ✔ "in prompt" when the text is found in the final request, or ⚠ "not found in final prompt" when it isn't. For example, the prompt manager may have the World Info block turned off.

Messages sent before this feature existed show "No record for this message".

## Goals

- Log only entries that actually went into a real request.
- Record the true reason for each one, captured at the moment of the scan and never guessed afterwards.
- One log per chat, grouped per message, saved with the chat.
- Works with every API and provider. It doesn't depend on anything the provider sends back.

## Non-goals

- Showing entries that matched but were dropped by budget, probability or inclusion groups. The user chose to show only what was sent.
- Editing entries from the inspector.
- A combined view across chats.

## Anti-goals (these would count as failure)

- Showing an entry as "sent" because of its settings rather than because it was in the request.
- Logging dry runs: token counting, prompt previews and the itemizer all run the lorebook scan with `isDryRun = true`.
- Records from one chat appearing in another.
- Changing which entries get activated, or their order. The hooks only observe.

## Approaches considered

1. **Record inside the lorebook scan (chosen).** Small hooks in `checkWorldInfo` (`public/scripts/world-info.js`) record, for each entry, the reason it was activated. This happens at each activation branch: sticky, `@@activate`, external, constant, primary/secondary key match. Each record also notes whether the entry was found during a recursion pass. Only entries that reach `allActivatedEntries` are kept. Then the final request is checked for each entry's text. This is the only way to know the real keyword. Cost: a small change in a core file that upstream updates also touch.
2. **Listen to the existing `WORLD_INFO_ACTIVATED` event only.** No core change, but it doesn't say *why* an entry fired. Getting the keyword would mean re-matching the chat afterwards, which is a guess. Rejected.
3. **Search the final prompt for entry text only.** Confirms presence but gives no reasons. Kept only as the "in prompt" check inside approach 1.

## How it works (decided)

### Capture
- In `checkWorldInfo`, keep a `Map` from entry key (`world.uid`) to `{ reason, keys[] }` alongside the existing scan. Fill it at each branch where an entry is added to `activatedNow`:
  - sticky
  - `@@activate`
  - external (extension or `/wi-…` command)
  - constant
  - primary key, plus the secondary keys that satisfied the selective logic
- **Show every matched keyword, not just the first.** SillyTavern stops at the first primary keyword that matches (`entry.key.find(...)`). For an entry that is going to be recorded, the inspector separately checks the rest of its primary keywords against the same scanned text, using the same `buffer.matchKeys`. It lists all of them, in the entry's own keyword order. This extra check only runs for entries already activated by a key match. It never changes which entries activate or their order.
- Mark the reason `recursion` when it happened during `scan_state.RECURSION`. The matched keyword is still shown.
- Min-activations depth passes are just more key-match scans; record the matched keyword as normal.
- After the build-prompt step, build the record from `allActivatedEntries`, so entries dropped by budget, probability or groups are naturally left out. Skip advanced-script entries, because they inject no text. Skip entries whose content is empty after regex, because they aren't added either.
- Each record stores: world, uid, title, reason, matched keys, the final content (post-macro, post-regex, as added), and position/depth/role/outlet.
- When `isDryRun` is true, record nothing.
- The scan hands its record to a small new module, `public/scripts/lorebook-inspector.js`. The module holds it as the **pending record** for the generation in progress.

### "In prompt" check
- On `GENERATE_AFTER_DATA` (not dry run), the module looks for each pending entry's content in the outgoing request: `generate_data.prompt` for text completion, or the joined `messages[].content` for chat completion. It sets `inPrompt` true or false for each entry.

### Attach to the message
- When the reply is saved (`MESSAGE_RECEIVED`) for the types normal, swipe, regenerate, continue and group, the pending record is written to `chat[id].extra.lorebook_inspector`. It is also written to `swipe_info[swipe_id].extra`, so each swipe keeps its own record.
  - Swiping shows the record of the swipe on screen, because SillyTavern already swaps `extra` per swipe.
  - The record also stores the preceding user message's first ~80 characters for the "reply to" label.
- **Continue:** append a second block to that message's record, labelled "Continued". The text sent for the continuation can differ from the original reply's.
- **Impersonate:** there is no AI message, so attach it as a chat-level entry labelled "Impersonate", the same way as background requests.
- **Quiet / background requests** (Summarize and other extensions, `type === 'quiet'`): stored in `chat_metadata.lorebook_inspector_background[]` with the message index they happened after. They are saved with the chat and capped at the last 50.
- If the generation is stopped or fails before a reply is saved (`GENERATION_STOPPED`, or nothing received), the pending record is dropped. It is also dropped on `CHAT_CHANGED`, so a reply can never land in a different chat's log.
- **Group chats:** each character's reply runs its own scan, so each reply gets its own record like any other message.
- **Deleted messages** take their record with them, because it lives in `extra`. Background entries that point past the end of the chat are hidden.

### UI
- Add a menu item `#option_lorebook_inspector` (book icon, i18n text "Lorebook Inspector") to `#options` in `public/index.html`. Wire it in the new module's `init` function, called from `script.js` near the other inits.
- Show the log in a `Popup` (`public/scripts/popup.js`), rebuilt each time it opens.
- Styles go in a new `public/css/lorebook-inspector.css`, imported from `style.css`. It works in every UI style (Classic, Enhanced, Sidebar) and on phones.
- All user-facing text goes through `t```.

## Constraints

- No change to activation behaviour. The hooks only read and record.
- Keep the diff in `world-info.js` small and clearly marked, so future upstream merges stay easy.
- Chat files grow by the text of the sent entries. This was accepted.

## Calls I made (please check)

- The inspector is a popup window that refreshes when opened, not a panel that stays open beside the chat.
- Continue gets its own "Continued" block on the same message.
- Impersonate and background requests are listed in the same timeline as chat-level entries. Background requests are capped at 50 per chat.
- The "in prompt" check is a plain text search. If a later step rewrites the text (for example squashed system messages that keep it intact), it still matches. If an extension edits the prompt and changes the text, it shows ⚠.

## Left to the builder

- Exact placement of the hooks inside `checkWorldInfo`, and how the record leaves it: a return field, or a module-level setter.
- The exact moment to write into `swipe_info`. The streaming path and `saveReply` snapshot `swipe_info` at different points relative to `MESSAGE_RECEIVED`.
- Tests:
  - unit tests for building the record and for the reasons
  - a Playwright e2e test that fakes the AI reply with request interception. It must use many keywords and entries, not one word. The cases below are the minimum, and each one checks both what is listed and what is *not* listed:
    - **Several entries with several keywords each:** for example Fruits (`banana`, `mango`), Animals (`cat`, `dog`), Weather (`rain`, `storm`) and Activity (`run`, `walk`). Plus one constant entry.
    - **Many keywords in one sentence:** "my cat like to run when it rain" logs Animals (`cat`), Activity (`run`) and Weather (`rain`) as three separate entries, each with its own keyword. Fruits is not logged.
    - **Several keywords of the same entry in one message:** "the storm brought rain" logs Weather once, showing `keywords: rain, storm`. It is not listed twice.
    - **Mixed:** "my cat like to run when it rain and storm" logs Animals (`cat`), Activity (`run`), Weather (`rain, storm`) and the constant entry. There are exactly four entries, and none is repeated.
    - **Message 1** mentions only `cat`: Animals is logged with keyword `cat`. Fruits and Weather are not logged, and the constant entry is.
    - **Message 2** mentions `mango` and `storm` together: Fruits (`mango`) and Weather (`storm`) are logged. Animals is not, because message 1 is outside the scan depth (set scan depth to 1 for the test).
    - **Message 3** mentions none of the keywords: only the constant entry is logged.
    - **The same entry matched by different keywords** (`dog` in one message, `cat` in another): each message shows the keyword that actually matched in it.
    - **Secondary keywords:** an entry with primary `banana` and secondary `ripe` (AND ANY) is logged only when both appear.
    - **Recursion:** an entry whose text mentions `dog` pulls in Animals, logged as found through recursion.
    - **Case and whole words:** `Mango` matches when case-insensitive; `cats` vs `cat` follows the whole-word setting.
    - **Description shown:** every logged entry shows its description text in the inspector, and the text equals what was in the faked request.
    - **Macros in the description:** an entry whose text contains `{{char}}` shows the character's real name, the same as was sent.
    - **Long description:** text over ~300 characters is clipped with "Show more", and clicking it reveals the full text.
    - **Two chats:** chat B starts empty and shows only its own messages; chat A's log is unchanged after switching back.
    - **Swipes:** two swipes of one reply that match different keywords each keep their own record.
    - **Dry run:** opening the prompt itemizer or counting tokens adds nothing to the log.
