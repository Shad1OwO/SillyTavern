import http from 'node:http';
import { test, expect } from '@playwright/test';
import { testSetup } from './frontent-test-utils.js';
import * as fixtures from './st-test-fixtures.js';
import { send } from './st-test-fixtures.js';

// Assertions compare booleans and numbers only, so a failing test never prints the user's own prompt text.

const BOOK = 'PCO_TEST_BOOK';
const ORIGINAL_KEY = 'pco_test_original_wi';
const ORIGINAL_API_KEY = 'pco_test_original_api';
const TEST_CHARACTER = 'pco_test';

/** @type {import('./st-test-fixtures.js').TestEntry[]} */
const ENTRIES = [
    { title: 'Weather', keys: ['rain', 'storm'], content: 'PCO weather: rain falls from grey clouds.', position: 0 },
    { title: 'Animals', keys: ['cat'], content: 'PCO animals: cats nap in the sun.', position: 1 },
    { title: 'Rules', keys: [], content: 'PCO rules: the story is in a village.', constant: true, position: 0 },
    { title: 'Maybe', keys: [], content: 'PCO maybe: sometimes it snows.', constant: true, position: 0, useProbability: true, probability: 50 },
    { title: 'Deep', keys: ['rain'], content: 'PCO deep: puddles everywhere.', position: 4, depth: 1 },
    { title: 'Note', keys: ['rain'], content: 'PCO note: umbrellas are useful.', position: 3 },
    { title: 'Sticky', keys: ['stormy'], content: 'PCO sticky: the storm lingers.', position: 0, sticky: 10 },
];
/** @param {string} title */
const contentOf = title => ENTRIES.find(entry => entry.title === title).content;

/**
 * @param {import('@playwright/test').Page} page
 * @param {object} settings
 */
async function setPco(page, settings) {
    await page.evaluate(async (settings) => {
        const { extension_settings } = await import('./scripts/extensions.js');
        Object.assign(extension_settings.promptCacheOptimizer, settings);
    }, settings);
}

/** @param {import('@playwright/test').Page} page */
async function chatTexts(page) {
    // @ts-ignore
    return page.evaluate(() => window.__st.chat.map(message => String(message.mes ?? '').trim()).filter(Boolean));
}

/** @param {any} message */
function textOf(message) {
    const content = message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) return content.map(part => part?.text ?? '').join('\n');
    return '';
}

/**
 * @param {any} message
 * @param {string[]} texts
 */
const isHistory = (message, texts) => texts.some(text => textOf(message).includes(text));

/**
 * Text of the request messages before the chat history (the top of the prompt).
 * @param {any} body
 * @param {string[]} texts
 */
function topText(body, texts) {
    const index = body.messages.findIndex(message => isHistory(message, texts));
    return body.messages.slice(0, index < 0 ? body.messages.length : index).map(textOf).join('\n');
}

/**
 * Number of chat-history messages after the message containing `needle`, or -1 if it isn't sent.
 * @param {any} body
 * @param {string[]} texts
 * @param {string} needle
 */
function historyAfter(body, texts, needle) {
    const index = body.messages.findIndex(message => textOf(message).includes(needle));
    if (index < 0) return -1;
    return body.messages.slice(index + 1).filter(message => isHistory(message, texts)).length;
}

/** @param {any} body @param {string} needle */
const sent = (body, needle) => body.messages.some(message => textOf(message).includes(needle));

test.describe('Lorebook move', () => {
    /** @type {import('./st-test-fixtures.js').FakeApi} */
    let api;
    test.describe.configure({ timeout: 90000 });
    test.beforeEach(async ({ page }) => {
        await testSetup.awaitST({ page });
        await fixtures.setupBook(page, { book: BOOK, entries: ENTRIES, originalKey: ORIGINAL_KEY, options: { depth: 2 } });
        api = await fixtures.setupChat(page, { key: ORIGINAL_API_KEY, avatarName: TEST_CHARACTER });
        await setPco(page, { enabled: true, moveLorebookEntries: true, moveDepth: 4 });
    });
    test.afterEach(async ({ page }) => {
        await fixtures.teardownChat(page, { key: ORIGINAL_API_KEY, avatarName: TEST_CHARACTER }).catch(() => { });
        await fixtures.teardownBook(page, { book: BOOK, originalKey: ORIGINAL_KEY }).catch(() => { });
    });

    test('move on keeps the top of the prompt the same', async ({ page }) => {
        // A depth block deeper than the chat history sits at its start, so the chat needs more messages than the depth
        await send(page, 'pco hello');
        await send(page, 'pco hi there');
        await send(page, 'pco it is raining rain');
        await send(page, 'pco a cat');
        const texts = await chatTexts(page);
        const [first, second] = api.bodies.slice(-2);
        expect(topText(first, texts) === topText(second, texts), 'top identical').toBe(true);
        for (const body of [first, second]) {
            const top = topText(body, texts);
            expect(top.includes(contentOf('Weather')), 'Weather on top').toBe(false);
            expect(top.includes(contentOf('Animals')), 'Animals on top').toBe(false);
            expect(top.includes(contentOf('Rules')), 'Rules on top').toBe(true);
        }
        expect(sent(first, contentOf('Weather')), 'Weather sent').toBe(true);
        expect(sent(second, contentOf('Animals')), 'Animals sent').toBe(true);
    });

    test('moved entries go to depth 4', async ({ page }) => {
        await send(page, 'pco hello');
        await send(page, 'pco hi there');
        await send(page, 'pco a cat');
        const texts = await chatTexts(page);
        const body = api.bodies.at(-1);
        const index = body.messages.findIndex(message => textOf(message).includes(contentOf('Animals')));
        expect(index >= 0, 'Animals sent').toBe(true);
        expect(body.messages[index].role).toBe('system');
        expect(historyAfter(body, texts, contentOf('Animals'))).toBe(4);
    });

    test('chance-rolled constant entries move', async ({ page }) => {
        await send(page, 'pco hello');
        await send(page, 'pco hi there');
        await page.evaluate(() => {
            // @ts-ignore
            window.__pcoRandom = Math.random;
            Math.random = () => 0;
        });
        try {
            await send(page, 'pco good day');
        } finally {
            // @ts-ignore
            await page.evaluate(() => { Math.random = window.__pcoRandom; });
        }
        const texts = await chatTexts(page);
        const body = api.bodies.at(-1);
        expect(sent(body, contentOf('Maybe')), 'Maybe sent').toBe(true);
        expect(topText(body, texts).includes(contentOf('Maybe')), 'Maybe on top').toBe(false);
    });

    test('other placements are untouched', async ({ page }) => {
        /** @returns {Promise<{ deep: number, note: boolean }>} */
        const placements = async () => {
            await send(page, 'pco it is raining rain');
            const texts = await chatTexts(page);
            const note = await page.evaluate(async (note) => {
                const { NOTE_MODULE_NAME } = await import('./scripts/authors-note.js');
                const { extension_prompts } = await import('./script.js');
                return String(extension_prompts[NOTE_MODULE_NAME]?.value ?? '').includes(note);
            }, contentOf('Note'));
            return { deep: historyAfter(api.bodies.at(-1), texts, contentOf('Deep')), note };
        };
        const moved = await placements();
        await setPco(page, { moveLorebookEntries: false });
        const unmoved = await placements();
        expect(moved).toEqual({ deep: 1, note: true });
        expect(unmoved).toEqual(moved);
    });

    test('move off leaves entries in place', async ({ page }) => {
        await setPco(page, { moveLorebookEntries: false });
        await send(page, 'pco it is raining rain');
        const texts = await chatTexts(page);
        expect(topText(api.bodies.at(-1), texts).includes(contentOf('Weather')), 'Weather on top').toBe(true);
    });

    test('sticky entries stay sticky', async ({ page }) => {
        await send(page, 'pco stormy');
        await send(page, 'pco hello');
        await send(page, 'pco ok');
        expect(api.bodies.map(body => sent(body, contentOf('Sticky')))).toEqual([true, true, true]);
    });

    test('the inspector shows the new place', async ({ page }) => {
        await send(page, 'pco it is raining rain');
        const weather = await page.evaluate(async ({ book }) => {
            const { getChatLog } = await import('./scripts/lorebook-inspector/index.js');
            const item = getChatLog().find(row => row.kind === 'message' && row.records);
            // @ts-ignore
            const entry = item?.records.at(-1).entries.find(e => e.world === book && e.title === 'Weather');
            return entry ? { position: entry.position, depth: entry.depth } : null;
        }, { book: BOOK });
        expect(weather).toEqual({ position: 4, depth: 4 });
    });

    test('dry runs move too', async ({ page }) => {
        const animals = await page.evaluate(async () => {
            const wi = await import('./scripts/world-info.js');
            const result = await wi.checkWorldInfo(['pco a cat'], 8192, true, { trigger: 'normal' });
            const entry = [...result.allActivatedEntries].find(e => e.comment === 'Animals');
            return entry ? { position: entry.position, depth: entry.depth } : null;
        });
        expect(animals).toEqual({ position: 4, depth: 4 });
    });
});

/** "Maybe" rolls a chance on every request, which would make report results random. */
const REPORT_ENTRIES = ENTRIES.filter(entry => entry.title !== 'Maybe');

/**
 * The last cache report, without any prompt text (the snippet is left out).
 * @param {import('@playwright/test').Page} page
 */
async function lastReport(page) {
    return page.evaluate(async () => {
        const { getLastReport } = await import('./scripts/extensions/third-party/prompt-cache-optimizer/index.js');
        const last = getLastReport();
        if (!last) return null;
        return {
            kind: last.report.kind,
            estimate: last.estimate,
            text: last.text,
            entry: last.report.entry ?? null,
            messageNumber: last.report.messageNumber ?? null,
            usage: last.usage,
        };
    });
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} text
 */
async function panelHas(page, text) {
    return page.evaluate(t => ($('#pco_last_report').text() ?? '').includes(t), text);
}

test.describe('Cache report', () => {
    /** @type {import('./st-test-fixtures.js').FakeApi} */
    let api;
    /** @type {boolean|null} The Summarize extension's own pause setting, restored after each test */
    let summaryFrozen = null;
    test.describe.configure({ timeout: 120000 });
    test.beforeEach(async ({ page }) => {
        await testSetup.awaitST({ page });
        await fixtures.setupBook(page, { book: BOOK, entries: REPORT_ENTRIES, originalKey: ORIGINAL_KEY, options: { depth: 2 } });
        api = await fixtures.setupChat(page, { key: ORIGINAL_API_KEY, avatarName: TEST_CHARACTER });
        await setPco(page, { enabled: true, moveLorebookEntries: true, moveDepth: 4, trackCacheStats: true, showToasts: false });
        // Summarize adds a new summary near the top every few messages, which would be the first change
        summaryFrozen = await page.evaluate(async () => {
            const { extension_settings } = await import('./scripts/extensions.js');
            const memory = extension_settings.memory;
            if (!memory) return null;
            const original = Boolean(memory.memoryFrozen);
            memory.memoryFrozen = true;
            return original;
        });
        await page.evaluate(async () => {
            const { resetCacheReport } = await import('./scripts/extensions/third-party/prompt-cache-optimizer/index.js');
            resetCacheReport();
        });
    });
    test.afterEach(async ({ page }) => {
        if (summaryFrozen !== null) {
            await page.evaluate(async (original) => {
                const { extension_settings } = await import('./scripts/extensions.js');
                extension_settings.memory.memoryFrozen = original;
            }, summaryFrozen).catch(() => { });
        }
        await fixtures.teardownChat(page, { key: ORIGINAL_API_KEY, avatarName: TEST_CHARACTER }).catch(() => { });
        await fixtures.teardownBook(page, { book: BOOK, originalKey: ORIGINAL_KEY }).catch(() => { });
    });

    test('report says only the recent part changed', async ({ page }) => {
        await send(page, 'pco it is raining rain');
        await send(page, 'pco a cat');
        const report = await lastReport(page);
        expect(report.kind).toBe('recent');
        expect(report.estimate > 0, 'estimate above 0').toBe(true);
        expect(await panelHas(page, 'Repeats the previous one:'), 'estimate shown').toBe(true);
        expect(await panelHas(page, 'Only the recent part changed'), 'kind shown').toBe(true);
    });

    test('report names the lorebook entry with the move off', async ({ page }) => {
        await setPco(page, { moveLorebookEntries: false });
        await send(page, 'pco hello');
        await send(page, 'pco a cat');
        const report = await lastReport(page);
        expect(report.kind).toBe('lorebook');
        expect(report.entry).toEqual({ title: 'Animals', world: BOOK, change: 'appeared' });
        expect(await panelHas(page, `Cache broke at: lorebook entry "Animals" (${BOOK}) appeared`), 'cause shown').toBe(true);
    });

    test('report names an edited message', async ({ page }) => {
        await setPco(page, { moveLorebookEntries: false });
        for (const text of ['pco one', 'pco two', 'pco three', 'pco four', 'pco five']) {
            await send(page, text);
        }
        // @ts-ignore
        await page.evaluate(() => { window.__st.chat[1].mes = 'pco one, edited'; });
        await send(page, 'pco six');
        const report = await lastReport(page);
        expect({ kind: report.kind, messageNumber: report.messageNumber }).toEqual({ kind: 'message-edited', messageNumber: 1 });
    });

    test('swipe and continue are recent', async ({ page }) => {
        await send(page, 'pco hello');
        await fixtures.swipeAndWait(page, 'right');
        expect(['none', 'recent']).toContain((await lastReport(page)).kind);
        await page.evaluate(async () => {
            const { getContext } = await import('./scripts/st-context.js');
            await getContext().executeSlashCommandsWithOptions('/continue');
        });
        await fixtures.waitIdle(page);
        expect(['none', 'recent']).toContain((await lastReport(page)).kind);
    });

    test('background requests are not reported', async ({ page }) => {
        await send(page, 'pco hello');
        await send(page, 'pco hi there');
        const before = await lastReport(page);
        await page.evaluate(async () => {
            const { generateQuietPrompt } = await import('./script.js');
            await generateQuietPrompt({ quietPrompt: 'pco quiet request' });
        });
        expect(await lastReport(page)).toEqual(before);
        await send(page, 'pco again');
        // Compared with the send before the quiet request, the new request starts with all of it
        expect((await lastReport(page)).kind).toBe('none');
    });

    test('provider numbers show when reported', async ({ page }) => {
        api.usage = { prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 80 } };
        await send(page, 'pco hello');
        await send(page, 'pco hi there');
        await expect.poll(async () => (await lastReport(page))?.usage ?? null).toMatchObject({ promptTokens: 100, cachedTokens: 80, cacheAware: true });
        expect(await panelHas(page, 'Provider says: 80 / 100 tokens cached (80.0%)'), 'provider numbers shown').toBe(true);
    });

    test('no prompt text is stored', async ({ page }) => {
        await send(page, 'pco it is raining rain');
        await send(page, 'pco a cat');
        const stored = await page.evaluate(async (contents) => {
            const { extension_settings } = await import('./scripts/extensions.js');
            const { chat_metadata } = await import('./script.js');
            const text = JSON.stringify(extension_settings.promptCacheOptimizer) + JSON.stringify(chat_metadata);
            return contents.some(content => text.includes(content));
        }, REPORT_ENTRIES.map(entry => entry.content));
        expect(stored, 'entry text stored').toBe(false);
    });

    test('a failing hook still sends', async ({ page }) => {
        /** @type {string[]} */
        const warnings = [];
        page.on('console', message => {
            if (message.type() === 'warning' && message.text().includes('[PromptCacheOptimizer]')) warnings.push(message.text());
        });
        // @ts-ignore
        await page.evaluate(() => { window.__pcoFailReport = true; });
        try {
            await send(page, 'pco hello');
        } finally {
            // @ts-ignore
            await page.evaluate(() => { window.__pcoFailReport = false; });
        }
        // @ts-ignore
        expect(await page.evaluate(() => window.__st.chat.at(-1).is_user)).toBe(false);
        expect(warnings.length > 0, 'warning logged').toBe(true);
    });

    test('toast and slash command show the cause', async ({ page }) => {
        await setPco(page, { moveLorebookEntries: false, showToasts: true });
        await send(page, 'pco hello');
        await send(page, 'pco a cat');
        await expect.poll(() => page.evaluate(() => $('#toast-container').text().includes('lorebook entry "Animals"'))).toBe(true);
        const report = await lastReport(page);
        const pipe = await page.evaluate(async () => {
            const { getContext } = await import('./scripts/st-context.js');
            const result = await getContext().executeSlashCommandsWithOptions('/prompt-cache-stats');
            return String(result?.pipe ?? '');
        });
        expect(pipe.endsWith(report.text), 'slash command ends with the report').toBe(true);
    });
});

/** What the fake Custom endpoint reports for every request. */
const CUSTOM_USAGE = { prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 64 } };

/**
 * @param {import('@playwright/test').Page} page
 * @param {{ stream?: boolean, includeBody?: string }} options
 */
async function setCustomRequest(page, { stream, includeBody }) {
    await page.evaluate(async ({ stream, includeBody }) => {
        const { oai_settings } = await import('./scripts/openai.js');
        if (stream !== undefined) {
            oai_settings.stream_openai = stream;
            $('#stream_toggle').prop('checked', stream);
        }
        if (includeBody !== undefined) oai_settings.custom_include_body = includeBody;
    }, { stream, includeBody });
}

test.describe('Custom endpoint usage', () => {
    /** @type {import('node:http').Server} */
    let server;
    /** @type {any[]} Bodies the fake endpoint received */
    let received = [];
    let customUrl = '';
    test.describe.configure({ timeout: 120000 });

    test.beforeAll(async () => {
        server = http.createServer((request, response) => {
            if (request.method !== 'POST' || !String(request.url).endsWith('/chat/completions')) {
                response.writeHead(404).end();
                return;
            }
            let raw = '';
            request.on('data', chunk => { raw += chunk; });
            request.on('end', () => {
                const body = JSON.parse(raw || '{}');
                received.push(body);
                if (body.stream) {
                    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
                    response.write(`data: ${JSON.stringify({ object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'Fake reply' } }] })}\n\n`);
                    response.write(`data: ${JSON.stringify({ object: 'chat.completion.chunk', choices: [], usage: CUSTOM_USAGE })}\n\n`);
                    response.end('data: [DONE]\n\n');
                    return;
                }
                response.writeHead(200, { 'Content-Type': 'application/json' });
                response.end(JSON.stringify({ object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: 'Fake reply' }, finish_reason: 'stop' }], usage: CUSTOM_USAGE }));
            });
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(undefined)));
        const address = /** @type {import('node:net').AddressInfo} */ (server.address());
        customUrl = `http://127.0.0.1:${address.port}/v1`;
    });
    test.afterAll(async () => {
        await new Promise(resolve => server.close(() => resolve(undefined)));
    });

    test.beforeEach(async ({ page }) => {
        received = [];
        await testSetup.awaitST({ page });
        await fixtures.setupChat(page, { key: ORIGINAL_API_KEY, avatarName: TEST_CHARACTER, source: 'custom', customUrl, fakeInBrowser: false });
        await setPco(page, { enabled: true, trackCacheStats: true, showToasts: false, forceCustom: false, requestCustomUsage: false });
        await page.evaluate(async () => {
            const { resetCacheReport } = await import('./scripts/extensions/third-party/prompt-cache-optimizer/index.js');
            resetCacheReport();
        });
    });
    test.afterEach(async ({ page }) => {
        await fixtures.teardownChat(page, { key: ORIGINAL_API_KEY, avatarName: TEST_CHARACTER }).catch(() => { });
    });

    test('custom usage switch reaches the provider', async ({ page }) => {
        await setPco(page, { requestCustomUsage: true });
        await setCustomRequest(page, { stream: true });
        await send(page, 'pco hello');
        await send(page, 'pco hi there');
        expect(received.length > 0, 'endpoint called').toBe(true);
        expect(received.at(-1).stream_options?.include_usage).toBe(true);
        await expect.poll(async () => (await lastReport(page))?.usage ?? null).toMatchObject({ promptTokens: 100, cachedTokens: 64 });
    });

    test('custom usage switch off sends nothing extra', async ({ page }) => {
        await setCustomRequest(page, { stream: true });
        await send(page, 'pco hello');
        expect(received.length > 0, 'endpoint called').toBe(true);
        expect(received.at(-1).stream_options).toBeUndefined();
    });

    test('non-streaming requests are left alone', async ({ page }) => {
        await setPco(page, { requestCustomUsage: true });
        await setCustomRequest(page, { stream: false });
        await send(page, 'pco hello');
        expect(received.length > 0, 'endpoint called').toBe(true);
        expect(received.at(-1).stream_options).toBeUndefined();
    });

    test('the user\'s own stream_options wins', async ({ page }) => {
        const own = 'stream_options:\n  include_usage: false';
        await setPco(page, { requestCustomUsage: true });
        await setCustomRequest(page, { stream: true, includeBody: own });
        await send(page, 'pco hello');
        expect(received.length > 0, 'endpoint called').toBe(true);
        expect(received.at(-1).stream_options?.include_usage).toBe(false);
        const saved = await page.evaluate(async () => (await import('./scripts/openai.js')).oai_settings.custom_include_body);
        expect(saved).toBe(own);
    });

    test('old route no longer adds stream_options on Custom', async ({ page }) => {
        await setPco(page, { forceCustom: true, requestCustomUsage: false });
        await setCustomRequest(page, { stream: true });
        /** @type {any[]} */
        const browserBodies = [];
        page.on('request', request => {
            if (request.url().includes('/api/backends/chat-completions/generate')) browserBodies.push(request.postDataJSON());
        });
        await send(page, 'pco hello');
        expect(browserBodies.length > 0, 'request sent').toBe(true);
        expect(browserBodies.at(-1).stream_options).toBeUndefined();
    });
});
