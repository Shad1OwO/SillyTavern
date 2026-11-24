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
