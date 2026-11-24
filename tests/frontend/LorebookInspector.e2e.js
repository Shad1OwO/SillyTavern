import { test, expect } from '@playwright/test';
import { testSetup } from './frontent-test-utils.js';

const BOOK = 'LBI_TEST_BOOK';

/**
 * Test lorebook. `keys` are primary keywords; `secondary` uses AND ANY.
 * @type {{ title: string, keys: string[], content: string, constant?: boolean, secondary?: string[] }[]}
 */
const ENTRIES = [
    { title: 'Fruits', keys: ['banana', 'mango'], content: 'Bananas are yellow fruits when fully ripe.' },
    { title: 'Animals', keys: ['cat', 'dog'], content: 'Cats are small furry pets that love to nap in the sun.' },
    { title: 'Weather', keys: ['rain', 'storm'], content: 'Rain falls from grey clouds; storms bring thunder.' },
    { title: 'Activity', keys: ['run', 'walk'], content: 'Running is moving fast on foot; it makes you tired.' },
    { title: 'World rules', keys: [], content: 'The story takes place in a small village.', constant: true },
    { title: 'Ripe Banana', keys: ['banana'], secondary: ['ripe'], content: 'A ripe banana has brown spots.' },
    { title: 'Dog Lover', keys: ['loves'], content: 'Loves every dog.' },
    { title: 'Macro', keys: ['macroword'], content: '{{char}} likes cats' },
    { title: 'Long', keys: ['longword'], content: 'L'.repeat(400) },
    { title: 'Html', keys: ['htmlword'], content: '<b>bold</b><img src=x onerror="window.__xss=1">' },
];

/** localStorage key holding the user's own lorebook settings while a test runs. */
const ORIGINAL_KEY = 'lbi_test_original_wi';

/**
 * Creates the test lorebook and makes it the ONLY active global lorebook, so the user's own
 * lorebooks (and their token budget) cannot affect results. The user's settings are kept in
 * localStorage first, so even a crashed run is restored by the next teardown.
 * @param {import('@playwright/test').Page} page
 * @param {{ depth?: number, recursive?: boolean, wholeWords?: boolean, caseSensitive?: boolean }} [options]
 */
async function setupBook(page, options = {}) {
    await page.evaluate(async ({ book, entries, options, originalKey }) => {
        const wi = await import('./scripts/world-info.js');
        if (!localStorage.getItem(originalKey)) {
            const settings = wi.getWorldInfoSettings();
            localStorage.setItem(originalKey, JSON.stringify({
                selected: wi.selected_world_info.filter(name => name !== book),
                world_info_depth: settings.world_info_depth,
                world_info_recursive: settings.world_info_recursive,
                world_info_match_whole_words: settings.world_info_match_whole_words,
                world_info_case_sensitive: settings.world_info_case_sensitive,
                world_info_min_activations: settings.world_info_min_activations,
                world_info_budget: settings.world_info_budget,
                world_info_budget_cap: settings.world_info_budget_cap,
            }));
        }
        if (wi.world_names.includes(book)) {
            await wi.deleteWorldInfo(book);
        }
        await wi.createNewWorldInfo(book, { interactive: false });
        const data = { entries: {} };
        for (const def of entries) {
            const entry = wi.createWorldInfoEntry(book, data);
            entry.comment = def.title;
            entry.key = def.keys;
            entry.keysecondary = def.secondary ?? [];
            entry.selectiveLogic = wi.world_info_logic.AND_ANY;
            entry.content = def.content;
            entry.constant = Boolean(def.constant);
        }
        await wi.saveWorldInfo(book, data, true);
        wi.updateWorldInfoSettings({
            world_info_depth: options.depth ?? 1,
            world_info_recursive: Boolean(options.recursive),
            world_info_match_whole_words: Boolean(options.wholeWords),
            world_info_case_sensitive: Boolean(options.caseSensitive),
            world_info_min_activations: 0,
            world_info_budget: 100,
            world_info_budget_cap: 0,
        }, [book]);
    }, { book: BOOK, entries: ENTRIES, options, originalKey: ORIGINAL_KEY });
}

/**
 * Removes the test lorebook and restores the user's own lorebook settings.
 * @param {import('@playwright/test').Page} page
 */
async function teardownBook(page) {
    await page.evaluate(async ({ book, originalKey }) => {
        const wi = await import('./scripts/world-info.js');
        const saved = localStorage.getItem(originalKey);
        if (saved) {
            const { selected, ...settings } = JSON.parse(saved);
            wi.updateWorldInfoSettings(settings, selected);
            // The saved selection is copied into world_info only by a delayed save, which would never run
            // after the page closes, so copy it now before saving.
            Object.assign(wi.getWorldInfoSettings().world_info, { globalSelect: selected });
        }
        if (wi.world_names.includes(book)) await wi.deleteWorldInfo(book);
        const { saveSettings } = await import('./script.js');
        await saveSettings();
        localStorage.removeItem(originalKey);
    }, { book: BOOK, originalKey: ORIGINAL_KEY });
}

/**
 * Runs a real (non-dry) lorebook scan and returns the test book's sent entries.
 * @param {import('@playwright/test').Page} page
 * @param {string[]} messages Newest first
 * @returns {Promise<any[]>}
 */
async function scan(page, messages) {
    return page.evaluate(async ({ book, messages }) => {
        const wi = await import('./scripts/world-info.js');
        const result = await wi.checkWorldInfo(messages, 8192, false, { trigger: 'normal' });
        return (result.sentEntries ?? []).filter(e => e.world === book);
    }, { book: BOOK, messages });
}

/**
 * @param {any[]} entries
 * @returns {Record<string, string[]>} title -> matched keys
 */
function keysByTitle(entries) {
    return Object.fromEntries(entries.map(e => [e.title, e.keys]));
}

/**
 * @param {any[]} entries
 * @returns {string[]}
 */
function titles(entries) {
    return entries.map(e => e.title).sort();
}

test.describe('Capture', () => {
    test.beforeEach(async ({ page }) => {
        await testSetup.awaitST({ page });
        await setupBook(page);
    });
    test.afterEach(async ({ page }) => {
        await teardownBook(page).catch(() => { });
    });

    test('one keyword', async ({ page }) => {
        const sent = await scan(page, ['I saw a cat']);
        expect(titles(sent)).toEqual(['Animals', 'World rules']);
        expect(keysByTitle(sent).Animals).toEqual(['cat']);
    });

    test('two entries in one message', async ({ page }) => {
        const sent = await scan(page, ['mango and storm']);
        expect(titles(sent)).toEqual(['Fruits', 'Weather', 'World rules']);
        expect(keysByTitle(sent)).toMatchObject({ Fruits: ['mango'], Weather: ['storm'] });
    });

    test('scan depth 1 ignores older message', async ({ page }) => {
        const sent = await scan(page, ['mango and storm', 'I saw a cat']);
        expect(titles(sent)).toEqual(['Fruits', 'Weather', 'World rules']);
    });

    test('no keywords', async ({ page }) => {
        const sent = await scan(page, ['hello there']);
        expect(titles(sent)).toEqual(['World rules']);
    });

    test('user sentence', async ({ page }) => {
        const sent = await scan(page, ['my cat like to run when it rain']);
        expect(titles(sent)).toEqual(['Activity', 'Animals', 'Weather', 'World rules']);
        expect(keysByTitle(sent)).toMatchObject({ Animals: ['cat'], Activity: ['run'], Weather: ['rain'] });
    });

    test('same entry several keywords', async ({ page }) => {
        const sent = await scan(page, ['the storm brought rain']);
        expect(titles(sent)).toEqual(['Weather', 'World rules']);
        expect(keysByTitle(sent).Weather).toEqual(['rain', 'storm']);
    });

    test('mixed', async ({ page }) => {
        const sent = await scan(page, ['my cat like to run when it rain and storm']);
        expect(sent).toHaveLength(4);
        expect(titles(sent)).toEqual(['Activity', 'Animals', 'Weather', 'World rules']);
        expect(keysByTitle(sent)).toMatchObject({ Animals: ['cat'], Activity: ['run'], Weather: ['rain', 'storm'] });
    });

    test('different keyword per message', async ({ page }) => {
        const first = await scan(page, ['a dog']);
        const second = await scan(page, ['a cat']);
        expect(keysByTitle(first).Animals).toEqual(['dog']);
        expect(keysByTitle(second).Animals).toEqual(['cat']);
    });

    test('secondary keywords', async ({ page }) => {
        const without = await scan(page, ['a banana']);
        expect(titles(without)).not.toContain('Ripe Banana');
        const withBoth = await scan(page, ['a ripe banana']);
        const ripe = withBoth.find(e => e.title === 'Ripe Banana');
        expect(ripe).toBeDefined();
        expect(ripe.keys).toEqual(['banana']);
        expect(ripe.secondaryKeys).toEqual(['ripe']);
    });

    test('recursion', async ({ page }) => {
        await setupBook(page, { recursive: true });
        const sent = await scan(page, ['he loves it']);
        const lover = sent.find(e => e.title === 'Dog Lover');
        const animals = sent.find(e => e.title === 'Animals');
        expect(lover).toMatchObject({ reason: 'keyword', keys: ['loves'], viaRecursion: false });
        expect(animals).toMatchObject({ reason: 'keyword', keys: ['dog'], viaRecursion: true });
    });

    test('case and whole words', async ({ page }) => {
        const upper = await scan(page, ['Mango time']);
        expect(keysByTitle(upper).Fruits).toEqual(['mango']);

        await setupBook(page, { wholeWords: true });
        const whole = await scan(page, ['cats here']);
        expect(titles(whole)).not.toContain('Animals');

        await setupBook(page, { wholeWords: false });
        const partial = await scan(page, ['cats here']);
        expect(keysByTitle(partial).Animals).toEqual(['cat']);
    });

    test('content is final text', async ({ page }) => {
        const sent = await scan(page, ['macroword']);
        const name2 = await page.evaluate(async () => (await import('./script.js')).name2);
        const macro = sent.find(e => e.title === 'Macro');
        expect(macro.content).not.toContain('{{char}}');
        expect(macro.content).toBe(`${name2} likes cats`);
    });

    test('constant reason', async ({ page }) => {
        const sent = await scan(page, ['hello there']);
        expect(sent.find(e => e.title === 'World rules')).toMatchObject({ reason: 'constant', keys: [], content: 'The story takes place in a small village.' });
    });

    test('real prompt hands off, dry run records nothing', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const wi = await import('./scripts/world-info.js');
            const inspector = await import('./scripts/lorebook-inspector/index.js');
            await wi.getWorldInfoPrompt(['a cat'], 8192, false, { trigger: 'normal' });
            const afterReal = inspector.getPendingLorebookRecord();
            await wi.getWorldInfoPrompt(['mango'], 8192, true, { trigger: 'normal' });
            const afterDry = inspector.getPendingLorebookRecord();
            return { afterReal, same: afterReal === afterDry };
        });
        expect(result.afterReal.trigger).toBe('normal');
        expect(result.afterReal.entries.filter(e => e.world === BOOK).map(e => e.title).sort()).toEqual(['Animals', 'World rules']);
        expect(result.same).toBe(true);
    });
});

/** localStorage key holding the user's own API settings while a test runs. */
const ORIGINAL_API_KEY = 'lbi_test_original_api';
const TEST_CHARACTER = 'lbi_test';

/**
 * Fake AI backend state for one page.
 * @typedef {{ bodies: any[], replies: string[], fail: number }} FakeApi
 */

/**
 * Creates a temporary character, switches to Chat Completion and fakes the AI reply with
 * request interception. The user's API settings are kept in localStorage first.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<FakeApi>}
 */
async function setupChat(page) {
    /** @type {FakeApi} */
    const api = { bodies: [], replies: [], fail: 0 };
    await page.route('**/api/backends/chat-completions/status', route => route.fulfill({ json: { data: [{ id: 'gpt-4o' }] } }));
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const body = route.request().postDataJSON();
        api.bodies.push(body);
        if (api.fail > 0) {
            api.fail--;
            return route.fulfill({ status: 500, json: { error: { message: 'Fake failure' } } });
        }
        const text = api.replies.shift() ?? 'Fake reply';
        if (body.stream) {
            const chunk = JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] });
            return route.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream' }, body: `data: ${chunk}\n\ndata: [DONE]\n\n` });
        }
        return route.fulfill({ json: { choices: [{ index: 0, message: { role: 'assistant', content: text } }] } });
    });
    await page.evaluate(async ({ key, avatarName }) => {
        const st = await import('./script.js');
        const { oai_settings } = await import('./scripts/openai.js');
        // @ts-ignore
        window.__st = st;
        if (!localStorage.getItem(key)) {
            const { extension_settings } = await import('./scripts/extensions.js');
            localStorage.setItem(key, JSON.stringify({
                main_api: st.main_api,
                source: oai_settings.chat_completion_source,
                stream: oai_settings.stream_openai,
                maxContext: oai_settings.openai_max_context,
                // Third-party extensions may count the fake requests; keep their settings as they were
                extensionSettings: extension_settings,
            }));
        }
        const headers = st.getRequestHeaders();
        await fetch('/api/characters/delete', { method: 'POST', headers, body: JSON.stringify({ avatar_url: `${avatarName}.png`, delete_chats: true }) });
        const form = new FormData();
        form.append('ch_name', 'LBI Test');
        form.append('first_mes', 'Hello from the test character.');
        form.append('file_name', avatarName);
        const formHeaders = st.getRequestHeaders();
        delete formHeaders['Content-Type'];
        await fetch('/api/characters/create', { method: 'POST', headers: formHeaders, body: form });
        await st.getCharacters();
        await st.selectCharacterById(st.characters.findIndex(c => c.avatar === `${avatarName}.png`));
        $('#main_api').val('openai').trigger('change');
        $('#chat_completion_source').val('openai').trigger('change');
        oai_settings.stream_openai = false;
    }, { key: ORIGINAL_API_KEY, avatarName: TEST_CHARACTER });
    await page.waitForFunction(() => {
        // @ts-ignore
        const st = window.__st;
        if (st.online_status === 'no_connection') st.setOnlineStatus('gpt-4o');
        return st.online_status !== 'no_connection';
    });
    return api;
}

/**
 * Deletes the temporary character with its chats and restores the user's API settings.
 * @param {import('@playwright/test').Page} page
 */
async function teardownChat(page) {
    await page.evaluate(async ({ key, avatarName }) => {
        const st = await import('./script.js');
        const { oai_settings } = await import('./scripts/openai.js');
        const saved = localStorage.getItem(key);
        await fetch('/api/characters/delete', { method: 'POST', headers: st.getRequestHeaders(), body: JSON.stringify({ avatar_url: `${avatarName}.png`, delete_chats: true }) });
        if (saved) {
            const original = JSON.parse(saved);
            $('#chat_completion_source').val(original.source).trigger('change');
            oai_settings.stream_openai = original.stream;
            $('#stream_toggle').prop('checked', original.stream);
            // Switching the source changes the max context, so restore it afterwards
            oai_settings.openai_max_context = original.maxContext;
            $('#openai_max_context').val(original.maxContext);
            $('#openai_max_context_counter').val(original.maxContext);
            $('#main_api').val(original.main_api).trigger('change');
            const { extension_settings } = await import('./scripts/extensions.js');
            for (const key of Object.keys(extension_settings)) delete extension_settings[key];
            Object.assign(extension_settings, original.extensionSettings);
        }
        const { tag_map } = await import('./scripts/tags.js');
        delete tag_map[`${avatarName}.png`];
        await st.saveSettings();
        localStorage.removeItem(key);
    }, { key: ORIGINAL_API_KEY, avatarName: TEST_CHARACTER });
}

/**
 * Waits until no generation is running and the chat has at least `minLength` messages.
 * @param {import('@playwright/test').Page} page
 * @param {number} minLength
 */
async function waitIdle(page, minLength = 0) {
    await page.waitForFunction((n) => {
        // @ts-ignore
        const st = window.__st;
        return st.chat.length >= n && !st.is_send_press && $('#mes_stop').is(':hidden');
    }, minLength, { timeout: 60000 });
}

/**
 * Sends a user message and waits for the reply.
 * @param {import('@playwright/test').Page} page
 * @param {string} text
 */
async function send(page, text) {
    // @ts-ignore
    const before = await page.evaluate(() => window.__st.chat.length);
    await page.fill('#send_textarea', text);
    await page.click('#send_but');
    await waitIdle(page, before + 2);
}

/**
 * Swipes the last message and waits until the swipe (and any generation it starts) has finished.
 * @param {import('@playwright/test').Page} page
 * @param {'left'|'right'} direction
 */
async function swipeAndWait(page, direction) {
    // @ts-ignore
    const before = await page.evaluate(() => ({ id: window.__st.chat.at(-1).swipe_id ?? 0, count: window.__st.chat.at(-1).swipes?.length ?? 1 }));
    const target = direction === 'right' ? before.id + 1 : before.id - 1;
    // A swipe right after a streamed reply can be ignored while the stream is still finishing, so retry it
    for (let attempt = 0; attempt < 10; attempt++) {
        // @ts-ignore
        await page.evaluate(d => window.__st.swipe(null, d), direction);
        // @ts-ignore
        const moved = await page.waitForFunction(n => window.__st.chat.at(-1).swipe_id === n, target, { timeout: 2000 }).then(() => true, () => false);
        if (moved) break;
    }
    await page.waitForFunction((n) => {
        // @ts-ignore
        const message = window.__st.chat.at(-1);
        return message.swipe_id === n && message.mes && message.swipes?.[n] && !window.__st.is_send_press && $('#mes_stop').is(':hidden');
    }, target, { timeout: 60000 });
}

/**
 * The current chat's log, reduced to the test lorebook.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<any[]>}
 */
async function chatLog(page) {
    return page.evaluate(async (book) => {
        const { getChatLog } = await import('./scripts/lorebook-inspector/index.js');
        /** @param {any} record */
        const slim = record => ({
            trigger: record.trigger,
            replyTo: record.replyTo,
            entries: record.entries.filter(e => e.world === book).map(e => ({ title: e.title, keys: e.keys, inPrompt: e.inPrompt, content: e.content })),
        });
        return getChatLog().map(item => item.kind === 'message'
            ? { kind: item.kind, messageId: item.messageId, records: item.records ? item.records.map(slim) : null }
            : { kind: item.kind, afterMessage: item.afterMessage, record: slim(item.record) });
    }, BOOK);
}

/**
 * @param {any[]} log
 * @returns {any[]} Items that carry a record
 */
function withRecords(log) {
    return log.filter(item => item.kind !== 'message' || item.records);
}

/**
 * @param {any} record
 * @returns {string[]}
 */
function recordTitles(record) {
    return record.entries.map(e => e.title).sort();
}

/**
 * Titles and keys of the test lorebook in a stored record list.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{ swipeId: number, current: string[], first: string[], second: string[] }>}
 */
async function swipeRecords(page) {
    return page.evaluate((book) => {
        // @ts-ignore
        const message = window.__st.chat[2];
        /** @param {any} list */
        const pick = list => (list ?? [])[0]?.entries.filter(e => e.world === book).map(e => `${e.title}:${e.keys.join(',')}`).sort();
        return {
            swipeId: message.swipe_id,
            current: pick(message.extra?.lorebook_inspector),
            first: pick(message.swipe_info?.[0]?.extra?.lorebook_inspector),
            second: pick(message.swipe_info?.[1]?.extra?.lorebook_inspector),
        };
    }, BOOK);
}

test.describe('Per chat log', () => {
    /** @type {FakeApi} */
    let api;
    test.describe.configure({ timeout: 90000 });
    test.beforeEach(async ({ page }) => {
        await testSetup.awaitST({ page });
        await setupBook(page);
        api = await setupChat(page);
    });
    test.afterEach(async ({ page }) => {
        await teardownChat(page).catch(() => { });
        await teardownBook(page).catch(() => { });
    });

    test('new chat is empty', async ({ page }) => {
        expect(withRecords(await chatLog(page))).toEqual([]);
    });

    test('records follow each message', async ({ page }) => {
        await send(page, 'I saw a cat');
        await send(page, 'mango and storm');
        const log = await chatLog(page);
        const reply1 = log.find(item => item.messageId === 2);
        const reply2 = log.find(item => item.messageId === 4);
        expect(recordTitles(reply1.records[0])).toEqual(['Animals', 'World rules']);
        expect(reply1.records[0].entries.find(e => e.title === 'Animals').keys).toEqual(['cat']);
        expect(reply1.records[0].replyTo).toBe('I saw a cat');
        expect(recordTitles(reply2.records[0])).toEqual(['Fruits', 'Weather', 'World rules']);
        for (const reply of [reply1, reply2]) {
            for (const entry of reply.records[0].entries) {
                expect(entry.inPrompt).toBe(true);
            }
        }
        const secondRequest = JSON.stringify(api.bodies.at(-1));
        for (const entry of reply2.records[0].entries) {
            expect(secondRequest).toContain(entry.content);
        }
        // Newest message first
        expect(log.findIndex(item => item.messageId === 4)).toBeLessThan(log.findIndex(item => item.messageId === 2));
    });

    test('two chats stay separate', async ({ page }) => {
        await send(page, 'a cat');
        // @ts-ignore
        const chatA = await page.evaluate(() => window.__st.getCurrentChatId());
        const logA = await chatLog(page);
        // @ts-ignore
        await page.evaluate(() => window.__st.doNewChat());
        await waitIdle(page, 1);
        expect(withRecords(await chatLog(page))).toEqual([]);
        await send(page, 'rain');
        const replyB = withRecords(await chatLog(page));
        expect(replyB).toHaveLength(1);
        expect(recordTitles(replyB[0].records[0])).toEqual(['Weather', 'World rules']);
        // @ts-ignore
        await page.evaluate(id => window.__st.openCharacterChat(id), chatA);
        await waitIdle(page, 3);
        expect(await chatLog(page)).toEqual(logA);
    });

    test('survives reload', async ({ page }) => {
        await send(page, 'a cat');
        const before = await chatLog(page);
        await testSetup.awaitST({ page });
        await page.evaluate(async (avatarName) => {
            const st = await import('./script.js');
            // @ts-ignore
            window.__st = st;
            const index = st.characters.findIndex(c => c.avatar === `${avatarName}.png`);
            if (String(st.this_chid) !== String(index)) await st.selectCharacterById(index);
        }, TEST_CHARACTER);
        await waitIdle(page, 3);
        expect(await chatLog(page)).toEqual(before);
    });

    test('swipes keep their own record', async ({ page }) => {
        await send(page, 'a dog');
        await page.evaluate(async () => {
            // @ts-ignore
            const st = window.__st;
            st.chat[1].mes = 'mango';
            await st.saveChatConditional();
        });
        await swipeAndWait(page, 'right');
        const swiped = await swipeRecords(page);
        expect(swiped.swipeId).toBe(1);
        expect(swiped.first).toEqual(['Animals:dog', 'World rules:']);
        expect(swiped.second).toEqual(['Fruits:mango', 'World rules:']);
        expect(swiped.current).toEqual(swiped.second);
        await swipeAndWait(page, 'left');
        const back = await swipeRecords(page);
        expect(back.swipeId).toBe(0);
        expect(back.current).toEqual(['Animals:dog', 'World rules:']);
    });

    test('streamed swipe keeps its own record', async ({ page }) => {
        await page.evaluate(async () => {
            const { oai_settings } = await import('./scripts/openai.js');
            oai_settings.stream_openai = true;
        });
        await send(page, 'a cat');
        await swipeAndWait(page, 'right');
        const swiped = await swipeRecords(page);
        expect(swiped.swipeId).toBe(1);
        expect(swiped.first).toEqual(['Animals:cat', 'World rules:']);
        expect(swiped.second).toEqual(['Animals:cat', 'World rules:']);
    });

    test('continue adds a block', async ({ page }) => {
        await send(page, 'a cat');
        // @ts-ignore
        await page.evaluate(() => window.__st.Generate('continue'));
        await waitIdle(page, 3);
        const reply = (await chatLog(page)).find(item => item.messageId === 2);
        expect(reply.records).toHaveLength(2);
        expect(reply.records[1].trigger).toBe('continue');
    });

    test('background request', async ({ page }) => {
        // The background request scans the newest messages: the reply and 'storm' before it
        await setupBook(page, { depth: 2 });
        await send(page, 'storm');
        // @ts-ignore
        await page.evaluate(() => window.__st.generateQuietPrompt({ quietPrompt: 'Summarize.' }));
        await waitIdle(page, 3);
        const background = (await chatLog(page)).filter(item => item.kind === 'background');
        expect(background).toHaveLength(1);
        expect(background[0].afterMessage).toBe(2);
        expect(recordTitles(background[0].record)).toEqual(['Weather', 'World rules']);
    });

    test('impersonate is logged at chat level', async ({ page }) => {
        await send(page, 'a cat');
        // @ts-ignore
        await page.evaluate(() => window.__st.Generate('impersonate'));
        await waitIdle(page, 3);
        const log = await chatLog(page);
        expect(log.filter(item => item.kind === 'impersonate')).toHaveLength(1);
        expect(log.find(item => item.messageId === 2).records).toHaveLength(1);
    });

    test('dry run adds nothing', async ({ page }) => {
        await send(page, 'a cat');
        const before = await chatLog(page);
        // @ts-ignore
        await page.evaluate(() => window.__st.Generate('normal', {}, true));
        await waitIdle(page, 3);
        expect(await chatLog(page)).toEqual(before);
    });

    test('failed request leaves no record and does not leak', async ({ page }) => {
        api.fail = 1;
        await page.fill('#send_textarea', 'a cat');
        await page.click('#send_but');
        await expect.poll(() => api.bodies.length, { timeout: 60000 }).toBe(1);
        await waitIdle(page, 2);
        expect(api.bodies).toHaveLength(1);
        expect(withRecords(await chatLog(page))).toEqual([]);
        await send(page, 'mango');
        const records = withRecords(await chatLog(page));
        expect(records).toHaveLength(1);
        expect(recordTitles(records[0].records[0])).toEqual(['Fruits', 'World rules']);
    });

    test('stopping a streamed reply keeps its record', async ({ page }) => {
        await send(page, 'a cat');
        // Pressing Stop during streaming: GENERATION_STOPPED fires first, then the partial reply is saved
        const record = await page.evaluate(async () => {
            const st = await import('./script.js');
            const inspector = await import('./scripts/lorebook-inspector/index.js');
            const stopped = [{ world: 'LBI_TEST_BOOK', uid: 99, title: 'Stopped', reason: 'constant', viaRecursion: false, keys: [], secondaryKeys: [], content: 'Stopped text', position: 0, depth: null, role: null, outlet: null }];
            inspector.setPendingLorebookRecord(stopped, 'normal');
            await st.eventSource.emit(st.event_types.GENERATION_STOPPED);
            await st.eventSource.emit(st.event_types.MESSAGE_RECEIVED, 2, 'normal');
            return st.chat[2].extra.lorebook_inspector;
        });
        expect(record).toHaveLength(1);
        expect(record[0].entries.map(e => e.title)).toEqual(['Stopped']);
    });

    test('a new swipe never shows the previous swipe record', async ({ page }) => {
        await send(page, 'a cat');
        const result = await page.evaluate(async () => {
            const st = await import('./script.js');
            // A swipe generation starts; if it is stopped or fails before a reply, nothing replaces the record
            await st.eventSource.emit(st.event_types.GENERATION_STARTED, 'swipe', {}, false);
            return { current: st.chat[2].extra.lorebook_inspector ?? null, kept: Boolean(st.chat[2].swipe_info?.[0]?.extra?.lorebook_inspector) };
        });
        expect(result.current).toBeNull();
        expect(result.kept).toBe(true);
    });

    test('deleting a message removes its record', async ({ page }) => {
        await setupBook(page, { depth: 2 });
        await send(page, 'storm');
        // @ts-ignore
        await page.evaluate(() => window.__st.generateQuietPrompt({ quietPrompt: 'Summarize.' }));
        await waitIdle(page, 3);
        expect((await chatLog(page)).filter(item => item.kind === 'background')).toHaveLength(1);
        // @ts-ignore
        await page.evaluate(() => window.__st.deleteLastMessage());
        const log = await chatLog(page);
        expect(log.find(item => item.messageId === 2)).toBeUndefined();
        expect(log.filter(item => item.kind === 'background')).toEqual([]);
    });
});

/**
 * Opens the inspector from the chat's hamburger menu.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<import('@playwright/test').Locator>}
 */
async function openInspector(page) {
    await page.click('#options_button');
    await page.click('#option_lorebook_inspector');
    const inspector = page.locator('.lbiInspector');
    await expect(inspector).toBeVisible();
    return inspector;
}

/**
 * Closes the inspector popup.
 * @param {import('@playwright/test').Page} page
 */
async function closeInspector(page) {
    await page.keyboard.press('Escape');
    await expect(page.locator('.lbiInspector')).toHaveCount(0);
}

test.describe('Inspector window', () => {
    /** @type {string[]} */
    let pageErrors;
    test.describe.configure({ timeout: 90000 });
    test.beforeEach(async ({ page }) => {
        pageErrors = [];
        page.on('pageerror', error => pageErrors.push(error.message));
        await testSetup.awaitST({ page });
        await setupBook(page);
        await setupChat(page);
    });
    test.afterEach(async ({ page }) => {
        await teardownChat(page).catch(() => { });
        await teardownBook(page).catch(() => { });
    });

    test('menu item opens the inspector', async ({ page }) => {
        const inspector = await openInspector(page);
        await expect(inspector.locator('.lbiHeader')).toContainText('Lorebook Inspector');
    });

    test('empty new chat', async ({ page }) => {
        const inspector = await openInspector(page);
        await expect(inspector.locator('.lbiEmpty')).toHaveText('Nothing sent yet in this chat');
        await expect(inspector.locator('.lbiMessage')).toHaveCount(0);
    });

    test('shows entries with keywords and description', async ({ page }) => {
        await send(page, 'my cat like to run when it rain and storm');
        const inspector = await openInspector(page);
        const group = inspector.locator('.lbiMessage[data-message-id="2"]');
        await expect(group.locator('summary')).toContainText('Message #2');
        await expect(group.locator('summary')).toContainText('my cat like to run when it rain and storm');
        const entries = group.locator(`.lbiEntry[data-world="${BOOK}"]`);
        await expect(entries).toHaveCount(4);
        const weather = entries.filter({ has: page.locator('.lbiTitle', { hasText: 'Weather' }) });
        await expect(weather.locator('.lbiReason')).toHaveText('keywords: rain, storm');
        const animals = entries.filter({ has: page.locator('.lbiTitle', { hasText: 'Animals' }) });
        await expect(animals.locator('.lbiReason')).toHaveText('keyword: cat');
        const rules = entries.filter({ has: page.locator('.lbiTitle', { hasText: 'World rules' }) });
        await expect(rules.locator('.lbiReason')).toHaveText('always on (constant)');
        for (const title of ['Animals', 'Activity', 'Weather', 'World rules']) {
            const entry = entries.filter({ has: page.locator('.lbiTitle', { hasText: title }) });
            const expected = ENTRIES.find(e => e.title === title).content;
            await expect(entry.locator('.lbiContent')).toHaveText(expected);
            await expect(entry.locator('.lbiCheck')).toContainText('in prompt');
            await expect(entry.locator('.lbiWorld')).toHaveText(BOOK);
        }
    });

    test('macro shown as sent', async ({ page }) => {
        await send(page, 'macroword');
        const inspector = await openInspector(page);
        const entry = inspector.locator(`.lbiEntry[data-world="${BOOK}"]`).filter({ has: page.locator('.lbiTitle', { hasText: 'Macro' }) });
        await expect(entry.locator('.lbiContent')).toHaveText('LBI Test likes cats');
    });

    test('long description shows more', async ({ page }) => {
        await send(page, 'longword');
        const inspector = await openInspector(page);
        const entry = inspector.locator(`.lbiEntry[data-world="${BOOK}"]`).filter({ has: page.locator('.lbiTitle', { hasText: 'Long' }) });
        await expect(entry.locator('.lbiContent')).toHaveText('L'.repeat(300));
        await entry.locator('.lbiMore').click();
        await expect(entry.locator('.lbiContent')).toHaveText('L'.repeat(400));
        await expect(entry.locator('.lbiMore')).toHaveCount(0);
    });

    test('newest message open, older folded', async ({ page }) => {
        await send(page, 'a cat');
        await send(page, 'a dog');
        const inspector = await openInspector(page);
        const groups = inspector.locator('.lbiMessage');
        await expect(groups.first()).toHaveAttribute('data-message-id', '4');
        await expect(groups.first()).toHaveAttribute('open', '');
        await expect(inspector.locator('.lbiMessage[data-message-id="2"]')).not.toHaveAttribute('open', '');
    });

    test('description is shown as plain text', async ({ page }) => {
        await send(page, 'htmlword');
        const inspector = await openInspector(page);
        const entry = inspector.locator(`.lbiEntry[data-world="${BOOK}"]`).filter({ has: page.locator('.lbiTitle', { hasText: 'Html' }) });
        await expect(entry.locator('.lbiContent')).toHaveText('<b>bold</b><img src=x onerror="window.__xss=1">');
        await expect(entry.locator('.lbiContent img, .lbiContent b')).toHaveCount(0);
        // @ts-ignore
        expect(await page.evaluate(() => window.__xss)).toBeUndefined();
    });

    test('messages without records show no record', async ({ page }) => {
        await send(page, 'a cat');
        const inspector = await openInspector(page);
        // The greeting was never generated, so it has no record
        await expect(inspector.locator('.lbiMessage[data-message-id="0"] .lbiNoRecord')).toHaveText('No record for this message');
        expect(pageErrors).toEqual([]);
    });

    test('message groups keep their fold arrow', async ({ page }) => {
        await send(page, 'a cat');
        const inspector = await openInspector(page);
        const display = await inspector.locator('.lbiMessage > summary').first().evaluate(node => getComputedStyle(node).display);
        expect(display).toBe('list-item');
    });

    test('an older chat without records lists its messages', async ({ page }) => {
        await send(page, 'a cat');
        // Chats made before the inspector existed have replies but no records
        await page.evaluate(async () => {
            const { chat } = await import('./script.js');
            chat.forEach(message => { delete message.extra?.lorebook_inspector; });
        });
        const inspector = await openInspector(page);
        await expect(inspector.locator('.lbiEmpty')).toHaveCount(0);
        await expect(inspector.locator('.lbiMessage[data-message-id="2"] .lbiNoRecord')).toHaveText('No record for this message');
    });

    test('works in every style and on phones', async ({ page }) => {
        await send(page, 'a cat');
        const original = await page.evaluate(async () => (await import('./scripts/power-user.js')).power_user.ui_style ?? 'classic');
        await page.setViewportSize({ width: 375, height: 812 });
        try {
            for (const style of ['classic', 'enhanced', 'sidebar']) {
                await page.evaluate(async (s) => (await import('./scripts/ux/ux-modes.js')).setUiStyle(s), style);
                await openInspector(page);
                const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
                expect(fits, style).toBe(true);
                await closeInspector(page);
            }
        } finally {
            await page.evaluate(async (s) => (await import('./scripts/ux/ux-modes.js')).setUiStyle(s), original);
        }
    });
});
