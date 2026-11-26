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
