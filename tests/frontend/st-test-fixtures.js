/**
 * Shared fixtures for e2e tests that need a test lorebook, a temporary character and a fake AI reply.
 * Every fixture keeps the user's own settings in localStorage first and puts them back in teardown,
 * so even a crashed run is restored by the next teardown.
 */

/**
 * Test lorebook entry. `keys` are primary keywords; `secondary` uses AND ANY.
 * @typedef {object} TestEntry
 * @property {string} title
 * @property {string[]} keys
 * @property {string} content
 * @property {boolean} [constant]
 * @property {string[]} [secondary]
 * @property {number} [position] world_info_position
 * @property {number} [depth]
 * @property {boolean} [useProbability]
 * @property {number} [probability]
 * @property {number} [sticky]
 */

/**
 * Creates the test lorebook and makes it the ONLY active global lorebook, so the user's own
 * lorebooks (and their token budget) cannot affect results.
 * @param {import('@playwright/test').Page} page
 * @param {{ book: string, entries: TestEntry[], originalKey: string, options?: { depth?: number, recursive?: boolean, wholeWords?: boolean, caseSensitive?: boolean } }} setup
 */
export async function setupBook(page, { book, entries, originalKey, options = {} }) {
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
            for (const field of ['position', 'depth', 'useProbability', 'probability', 'sticky']) {
                if (def[field] !== undefined) entry[field] = def[field];
            }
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
    }, { book, entries, options, originalKey });
}

/**
 * Removes the test lorebook and restores the user's own lorebook settings.
 * @param {import('@playwright/test').Page} page
 * @param {{ book: string, originalKey: string }} setup
 */
export async function teardownBook(page, { book, originalKey }) {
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
    }, { book, originalKey });
}

/**
 * Fake AI backend state for one page.
 * @typedef {{ bodies: any[], replies: string[], fail: number, usage: any }} FakeApi
 */

/**
 * Creates a temporary character, switches to Chat Completion and, unless `fakeInBrowser` is false,
 * fakes the AI reply with request interception. The user's API settings are kept in localStorage first.
 * @param {import('@playwright/test').Page} page
 * @param {{ key: string, avatarName: string, source?: string, customUrl?: string, fakeInBrowser?: boolean }} setup
 * @returns {Promise<FakeApi>}
 */
export async function setupChat(page, { key, avatarName, source = 'openai', customUrl = '', fakeInBrowser = true }) {
    /** @type {FakeApi} */
    const api = { bodies: [], replies: [], fail: 0, usage: null };
    await page.route('**/api/backends/chat-completions/status', route => route.fulfill({ json: { data: [{ id: 'gpt-4o' }] } }));
    if (fakeInBrowser) {
        await page.route('**/api/backends/chat-completions/generate', async route => {
            const body = route.request().postDataJSON();
            api.bodies.push(body);
            if (api.fail > 0) {
                api.fail--;
                return route.fulfill({ status: 500, json: { error: { message: 'Fake failure' } } });
            }
            const text = api.replies.shift() ?? 'Fake reply';
            const usage = api.usage ? { usage: api.usage } : {};
            if (body.stream) {
                const chunk = JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] });
                const usageChunk = api.usage ? `data: ${JSON.stringify({ choices: [], ...usage })}\n\n` : '';
                return route.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream' }, body: `data: ${chunk}\n\n${usageChunk}data: [DONE]\n\n` });
            }
            return route.fulfill({ json: { choices: [{ index: 0, message: { role: 'assistant', content: text } }], ...usage } });
        });
    }
    await page.evaluate(async ({ key, avatarName, source, customUrl }) => {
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
                customUrl: oai_settings.custom_url,
                customModel: oai_settings.custom_model,
                customIncludeBody: oai_settings.custom_include_body,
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
        $('#chat_completion_source').val(source).trigger('change');
        if (source === 'custom') {
            oai_settings.custom_url = customUrl;
            $('#custom_api_url_text').val(customUrl);
            oai_settings.custom_model = 'fake-model';
            $('#custom_model_id').val('fake-model');
            oai_settings.custom_include_body = '';
        }
        oai_settings.stream_openai = false;
    }, { key, avatarName, source, customUrl });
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
 * @param {{ key: string, avatarName: string }} setup
 */
export async function teardownChat(page, { key, avatarName }) {
    await page.evaluate(async ({ key, avatarName }) => {
        const st = await import('./script.js');
        const { oai_settings } = await import('./scripts/openai.js');
        const saved = localStorage.getItem(key);
        // A chat save still running would bring the deleted chat back
        for (let i = 0; i < 100 && (st.streamingProcessor || st.isChatSaving); i++) await new Promise(resolve => setTimeout(resolve, 100));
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
            if (original.customUrl !== undefined) {
                oai_settings.custom_url = original.customUrl;
                $('#custom_api_url_text').val(original.customUrl);
                oai_settings.custom_model = original.customModel;
                $('#custom_model_id').val(original.customModel);
                oai_settings.custom_include_body = original.customIncludeBody;
                $('#custom_include_body').val(original.customIncludeBody);
            }
            $('#main_api').val(original.main_api).trigger('change');
            const { extension_settings } = await import('./scripts/extensions.js');
            for (const name of Object.keys(extension_settings)) delete extension_settings[name];
            Object.assign(extension_settings, original.extensionSettings);
        }
        const { tag_map } = await import('./scripts/tags.js');
        delete tag_map[`${avatarName}.png`];
        await st.saveSettings();
        localStorage.removeItem(key);
    }, { key, avatarName });
}

/**
 * Waits until no generation is running and the chat has at least `minLength` messages.
 * @param {import('@playwright/test').Page} page
 * @param {number} minLength
 */
export async function waitIdle(page, minLength = 0) {
    await page.waitForFunction((n) => {
        // @ts-ignore
        const st = window.__st;
        // A streamed reply unlocks the UI before its last chat save; until then SillyTavern ignores the
        // send button, and the save would bring back a chat the teardown deleted
        return st.chat.length >= n && !st.is_send_press && $('#mes_stop').is(':hidden') && !st.streamingProcessor && !st.isChatSaving;
    }, minLength, { timeout: 60000 });
}

/**
 * Sends a user message and waits for the reply.
 * @param {import('@playwright/test').Page} page
 * @param {string} text
 */
export async function send(page, text) {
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
export async function swipeAndWait(page, direction) {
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
