/**
 * Dedicated JavaScript Scripts panel (JanitorAI "Advanced Scripts" style).
 *
 * Manages standalone sandboxed JS scripts with keyword triggers. Scripts have
 * their own storage and never appear in the World Info selector; lorebooks are
 * intentionally NOT listed here.
 */

import {
    DEFAULT_SCRIPT,
    refreshScriptsCache,
    getCachedScripts,
    saveScriptToServer,
    deleteScriptFromServer,
    normalizeScript,
    testScript,
} from './scripts-engine.js';
import { download } from './utils.js';
import { Popup, POPUP_RESULT } from './popup.js';
import { t } from './i18n.js';

/** Starter code for new scripts (JanitorAI ES5 template). */
const TEMPLATE_CODE = `// ES5 style: use var and regular functions (no let/const or arrow functions)
// Runs once per generation when your keys trigger. Changes last for this message only.

if (!context.character) context.character = {};
if (!context.character.personality) context.character.personality = "";
if (!context.character.scenario) context.character.scenario = "";

// Whisper to personality
context.character.personality += "\\n\\nbecomes more relaxed around books and reading";

// Whisper to scenario
context.character.scenario += "\\n\\nSunlight streams through tall windows, illuminating countless book spines.";
`;

/** @type {object|null} Script object being edited (unsaved working copy). */
let editing = null;
/** @type {string|null} Original name of the edited script (for renames). */
let originalName = null;

/**
 * Splits a comma-separated key string into a trimmed string array.
 * @param {string} value Raw input
 * @returns {string[]}
 */
function splitKeys(value) {
    return String(value ?? '').split(',').map(x => x.trim()).filter(x => x.length > 0);
}

/**
 * Finds a free script name based on a suggestion.
 * @param {string} base Desired name
 * @returns {string} Unique name
 */
function uniqueName(base) {
    const names = new Set(getCachedScripts().map(s => s.name));
    if (!names.has(base)) {
        return base;
    }
    let i = 2;
    while (names.has(`${base} ${i}`)) {
        i++;
    }
    return `${base} ${i}`;
}

/** Renders the dedicated script list. */
function renderScriptList() {
    const list = $('#scripts_list');
    list.empty();
    const scripts = getCachedScripts();

    if (!scripts.length) {
        list.append($('<div class="opacity50p"></div>').text(t`No scripts yet. Create or import a JavaScript script to get started.`));
        return;
    }

    for (const script of scripts) {
        const row = $('<div class="flex-container alignitemscenter gap5px"></div>');
        const enabled = $('<input type="checkbox">')
            .prop('checked', script.enabled !== false)
            .attr('title', t`Enabled`)
            .on('change', async function () {
                script.enabled = $(this).prop('checked');
                try {
                    await saveScriptToServer(script);
                } catch (err) {
                    toastr.error(String(err?.message ?? err));
                }
            });
        const label = $('<div class="flex1 textOverflowEllipsis"></div>').text(script.name);
        const badges = [];
        if (script.constant) badges.push('🔵');
        if (script.keys?.length) badges.push(script.keys[0]);
        if (script.useProbability !== false && script.probability < 100) badges.push(`${script.probability}%`);
        if (script.minMessages > 0) badges.push(`min ${script.minMessages}`);
        if (script.group) badges.push(script.group);
        const badge = $('<small class="opacity50p"></small>').text(badges.join(' · '));
        const editBtn = $('<div class="menu_button fa-solid fa-pen" title="Edit script"></div>').on('click', () => openEditor(script));
        const exportBtn = $('<div class="menu_button fa-solid fa-file-export" title="Export script"></div>').on('click', () => exportScript(script));
        const deleteBtn = $('<div class="menu_button fa-solid fa-trash" title="Delete script"></div>').on('click', () => deleteScript(script.name));
        row.append(enabled, label, badge, editBtn, exportBtn, deleteBtn);
        list.append(row);
    }
}

/**
 * Opens the script editor.
 * @param {object|null} script Script to edit, or null to create a new one
 */
function openEditor(script) {
    editing = script ? structuredClone(script) : { ...structuredClone(DEFAULT_SCRIPT), name: '', code: TEMPLATE_CODE };
    originalName = script?.name ?? null;
    fillForm(editing);
    $('#script_testresult').text('');
    $('#scripts_list, #scripts_toolbar, #script_source_view').addClass('displayNone');
    $('#script_editor').removeClass('displayNone');
}

/** Returns to the script list, discarding unsaved edits. */
function backToList() {
    editing = null;
    originalName = null;
    $('#script_editor, #script_source_view').addClass('displayNone');
    $('#scripts_list, #scripts_toolbar').removeClass('displayNone');
    renderScriptList();
}

/**
 * Fills the editor form from a script object.
 * @param {object} script Script
 */
function fillForm(script) {
    $('#script_name').val(script.name ?? '');
    $('#script_keys').val((script.keys ?? []).join(', '));
    $('#script_keysecondary').val((script.secondaryKeys ?? []).join(', '));
    $('#script_logic').val(String(script.selectiveLogic ?? 0));
    $('#script_code').val(script.code ?? '');
    $('#script_probability').val(script.probability ?? 100);
    $('#script_minmessages').val(script.minMessages ?? 0);
    $('#script_scandepth').val(script.scanDepth ?? '');
    $('#script_order').val(script.order ?? 100);
    $('#script_groupweight').val(script.groupWeight ?? 100);
    $('#script_group').val(script.group ?? '');
    $('#script_use_probability').prop('checked', script.useProbability !== false);
    $('#script_constant').prop('checked', !!script.constant);
    $('#script_useinsertionorder').prop('checked', !!script.useInsertionOrder);
    $('#script_groupscoring').prop('checked', !!script.useGroupScoring);
    $('#script_groupoverride').prop('checked', !!script.groupOverride);
    $('#script_casesensitive').prop('checked', !!script.caseSensitive);
    $('#script_wholewords').prop('checked', !!script.matchWholeWords);
}

/**
 * Reads the editor form into a script object.
 * @returns {object} Script
 */
function readForm() {
    const scanDepthRaw = String($('#script_scandepth').val() ?? '').trim();
    const scanDepthNum = Number(scanDepthRaw);
    return {
        name: String($('#script_name').val() ?? '').trim(),
        enabled: editing?.enabled !== false,
        code: String($('#script_code').val() ?? ''),
        keys: splitKeys($('#script_keys').val()),
        secondaryKeys: splitKeys($('#script_keysecondary').val()),
        selectiveLogic: Number($('#script_logic').val()) || 0,
        constant: $('#script_constant').prop('checked'),
        probability: Math.min(100, Math.max(0, Number($('#script_probability').val()) || 0)),
        useProbability: $('#script_use_probability').prop('checked'),
        minMessages: Math.max(0, Math.floor(Number($('#script_minmessages').val()) || 0)),
        scanDepth: scanDepthRaw !== '' && Number.isFinite(scanDepthNum) && scanDepthNum >= 0 ? Math.floor(scanDepthNum) : null,
        caseSensitive: $('#script_casesensitive').prop('checked'),
        matchWholeWords: $('#script_wholewords').prop('checked'),
        group: String($('#script_group').val() ?? '').trim(),
        groupWeight: Math.max(0, Number($('#script_groupweight').val()) || 100),
        groupOverride: $('#script_groupoverride').prop('checked'),
        useInsertionOrder: $('#script_useinsertionorder').prop('checked'),
        useGroupScoring: $('#script_groupscoring').prop('checked'),
        order: Number($('#script_order').val()) || 0,
    };
}

/** Validates and saves the edited script. */
async function saveEditor() {
    const script = readForm();
    if (!script.name) {
        toastr.error(t`Please give the script a name`);
        return;
    }
    if (!script.code.trim()) {
        toastr.error(t`Script code is empty`);
        return;
    }
    if (script.name !== originalName && getCachedScripts().some(s => s.name === script.name)) {
        toastr.error(t`A script named "${script.name}" already exists`);
        return;
    }
    try {
        if (originalName && script.name !== originalName) {
            await deleteScriptFromServer(originalName);
        }
        await saveScriptToServer(script);
        toastr.success(t`Script "${script.name}" saved`);
        backToList();
    } catch (err) {
        toastr.error(String(err?.message ?? err));
    }
}

/**
 * Deletes a script after confirmation.
 * @param {string} name Script name
 */
async function deleteScript(name) {
    const result = await Popup.show.confirm(t`Delete script "${name}"?`, t`Delete Script`);
    if (result !== POPUP_RESULT.AFFIRMATIVE) {
        return;
    }
    try {
        await deleteScriptFromServer(name);
        renderScriptList();
    } catch (err) {
        toastr.error(String(err?.message ?? err));
    }
}

/**
 * Exports a script as a JanitorAI-compatible advanced entry JSON.
 * @param {object} script Script
 */
function exportScript(script) {
    const payload = {
        name: script.name,
        keys: script.keys ?? [],
        secondary_keys: script.secondaryKeys ?? [],
        comment: script.name,
        content: script.code ?? '',
        advancedScript: true,
        constant: !!script.constant,
        enabled: script.enabled !== false,
        insertion_order: script.order ?? 100,
        probability: script.probability ?? 100,
        useProbability: script.useProbability !== false,
        minMessages: script.minMessages ?? 0,
        scanDepth: script.scanDepth ?? null,
        inclusionGroupRaw: script.group ?? '',
        groupWeight: script.groupWeight ?? 100,
        prioritizeInclusion: !!script.groupOverride,
        useInsertionOrder: !!script.useInsertionOrder,
        prioritizeByMatchedKeys: !!script.useGroupScoring,
        caseSensitive: !!script.caseSensitive,
        matchWholeWords: !!script.matchWholeWords,
        selectiveLogic: script.selectiveLogic ?? 0,
        extensions: { advanced_script: true },
    };
    download(JSON.stringify(payload, null, 2), `${script.name}.json`, 'application/json');
}

/** Opens the JSON source view of the edited script. */
function openSourceView() {
    $('#script_source_text').val(JSON.stringify(readForm(), null, 2));
    $('#script_editor').addClass('displayNone');
    $('#script_source_view').removeClass('displayNone');
}

/** Applies pasted JSON into the editor form (save happens on Save). */
function applySourceView() {
    let parsed;
    try {
        parsed = JSON.parse(String($('#script_source_text').val()));
    } catch (err) {
        toastr.error(t`Invalid JSON: ${err.message}`);
        return;
    }
    const normalized = normalizeScript(parsed, editing?.name ?? '');
    if (!normalized.code.trim()) {
        toastr.error(t`No script code found. Expected a script object with "code", or an Advanced (JavaScript) entry with "content" + "advancedScript": true.`);
        return;
    }
    editing = normalized;
    fillForm(editing);
    $('#script_source_view').addClass('displayNone');
    $('#script_editor').removeClass('displayNone');
    toastr.info(t`Loaded into the editor. Review and press Save.`);
}

/** Runs the edited script once against the current chat (dry run). */
async function testRun() {
    const script = readForm();
    $('#script_testresult').text(t`Running...`);
    const { results, overrides } = await testScript(script);
    const result = results[0];
    const lines = [];
    if (!result?.ok) {
        lines.push(`ERROR: ${result?.error ?? 'unknown'}`);
    } else {
        lines.push(`OK in ${result.ms} ms`);
        if (overrides?.character) {
            for (const [field, value] of Object.entries(overrides.character)) {
                lines.push(`character.${field} => ${String(value).slice(0, 300)}`);
            }
        } else {
            lines.push(t`(no character fields were changed)`);
        }
    }
    for (const [level, message] of result?.logs ?? []) {
        lines.push(`console.${level}: ${message}`);
    }
    $('#script_testresult').text(lines.join('\n'));
}

/**
 * Imports .js files and JanitorAI advanced-script JSON.
 * Lorebook text entries are rejected: they belong in World Info.
 * @param {FileList|File[]} files Selected files
 */
async function importFiles(files) {
    let imported = 0;
    let skippedText = 0;
    for (const file of files) {
        try {
            const baseName = file.name.replace(/\.[^.]+$/, '');
            if (/\.js$/i.test(file.name)) {
                const code = await file.text();
                const script = { ...structuredClone(DEFAULT_SCRIPT), name: uniqueName(baseName), code };
                await saveScriptToServer(script);
                imported++;
                continue;
            }
            const parsed = JSON.parse(await file.text());
            const entries = Array.isArray(parsed) ? parsed
                : Array.isArray(parsed?.entries) ? parsed.entries
                    : [parsed];
            for (let i = 0; i < entries.length; i++) {
                const entry = entries[i];
                const isJs = entry && typeof entry === 'object'
                    && (typeof entry.code === 'string' || entry.advancedScript === true || entry.extensions?.advanced_script === true);
                if (!isJs) {
                    skippedText++;
                    continue;
                }
                const suggested = String(entry.name || entry.comment || `${baseName} ${i + 1}`);
                const script = normalizeScript({ ...entry, name: uniqueName(suggested) }, suggested);
                if (!script.code.trim()) {
                    skippedText++;
                    continue;
                }
                await saveScriptToServer(script);
                imported++;
            }
        } catch (err) {
            console.error('Error importing script:', err);
            toastr.error(String(err?.message ?? err), t`Could not import "${file.name}"`);
        }
    }
    if (imported) {
        toastr.success(t`Imported ${imported} script(s)`);
    }
    if (skippedText) {
        toastr.warning(t`Skipped ${skippedText} non-JavaScript entr(ies). Lorebook text entries belong in World Info.`);
    }
    if (!imported && !skippedText) {
        toastr.error(t`No JavaScript scripts found in the selected file(s)`);
    }
    renderScriptList();
}

/** Initializes the Scripts panel and all of its event handlers. */
export function initScriptsPanel() {
    if (!$('#ScriptsPanel').length) {
        return;
    }

    $('#ScriptsDrawerIcon').on('click', () => {
        refreshScriptsCache().then(() => renderScriptList());
    });
    $('#scripts_refresh').on('click', () => refreshScriptsCache().then(() => renderScriptList()));

    $('#scripts_create').on('click', async () => {
        const name = await Popup.show.input(t`Create a new Script`, t`Enter a name for the script:`, '');
        if (!name) {
            return;
        }
        openEditor({ ...structuredClone(DEFAULT_SCRIPT), name: uniqueName(name), code: TEMPLATE_CODE });
    });

    $('#scripts_import').on('click', () => $('#scripts_import_file').trigger('click'));
    $('#scripts_import_file').on('change', async function (e) {
        if (!(e.target instanceof HTMLInputElement)) {
            return;
        }
        await importFiles(e.target.files);
        e.target.value = '';
    });

    $('#script_back').on('click', () => backToList());
    $('#script_save').on('click', () => saveEditor());
    $('#script_cancel').on('click', () => backToList());
    $('#script_testrun').on('click', () => testRun());
    $('#script_export').on('click', () => editing && exportScript(readForm()));
    $('#script_source_toggle').on('click', () => openSourceView());
    $('#script_source_close').on('click', () => {
        $('#script_source_view').addClass('displayNone');
        $('#script_editor').removeClass('displayNone');
    });
    $('#script_source_apply').on('click', () => applySourceView());
    $('#script_source_copy').on('click', async () => {
        try {
            await navigator.clipboard.writeText(String($('#script_source_text').val()));
            toastr.success(t`Copied to clipboard`);
        } catch {
            toastr.error(t`Could not copy to clipboard`);
        }
    });

    refreshScriptsCache().then(() => renderScriptList());
}
