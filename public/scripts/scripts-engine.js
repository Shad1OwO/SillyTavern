/**
 * Dedicated JavaScript scripts engine (JanitorAI "Advanced Scripts" style).
 *
 * Scripts are standalone sandboxed JS programs with keyword triggers. They are
 * NOT lorebooks: they live in their own storage (/api/scripts), never appear in
 * the World Info selector, and are scanned by this module independently.
 * Triggered scripts run once per generation in the scripts-sandbox worker and
 * their context mutations become transient per-generation overrides.
 */

import { getRequestHeaders, chat_metadata, saveMetadata } from '../script.js';
import { getContext } from './extensions.js';
import { runAdvancedScripts } from './scripts-sandbox.js';
import { buildScriptContext, parseRegexFromString, world_info_logic } from './world-info.js';
import { escapeRegex } from './utils.js';
import { t } from './i18n.js';

/** Default values for a new script. */
export const DEFAULT_SCRIPT = Object.freeze({
    enabled: true,
    code: '',
    keys: [],
    secondaryKeys: [],
    selectiveLogic: world_info_logic.AND_ANY,
    constant: false,
    probability: 100,
    useProbability: true,
    minMessages: 0,
    scanDepth: null,
    caseSensitive: false,
    matchWholeWords: false,
    group: '',
    groupWeight: 100,
    groupOverride: false,
    useInsertionOrder: false,
    useGroupScoring: false,
    order: 100,
});

/** Default scan depth when a script does not specify one (matches World Info). */
const DEFAULT_SCAN_DEPTH = 2;

/** @type {any[]} */
let scriptsCache = [];
let cacheLoaded = false;

/**
 * Normalizes a script-like object (native, JanitorAI advanced entry or ST entry)
 * into the native script shape.
 * @param {object} input Raw script data
 * @param {string} [fallbackName] Name to use when none is present
 * @returns {object} Native script object
 */
export function normalizeScript(input, fallbackName = '') {
    const src = (input && typeof input === 'object') ? input : {};
    const extensions = (src.extensions && typeof src.extensions === 'object') ? src.extensions : {};
    const toStringArray = (value) => {
        if (Array.isArray(value)) return value.map(x => String(x)).filter(x => x.length > 0);
        if (typeof value === 'string' && value.trim()) return value.split(',').map(x => x.trim()).filter(x => x.length > 0);
        return [];
    };
    const toNumber = (value, fallback) => {
        const num = Number(value);
        return Number.isFinite(num) ? num : fallback;
    };
    const priority = Number(src.priority);
    const order = Number.isFinite(priority) ? Math.max(0, 1000 - (priority - 1) * 10)
        : toNumber(src.insertion_order ?? src.order, DEFAULT_SCRIPT.order);
    const code = typeof src.code === 'string' ? src.code
        : (src.advancedScript || extensions.advanced_script) && typeof src.content === 'string' ? src.content
            : '';

    return {
        name: String(src.name ?? fallbackName ?? ''),
        enabled: src.enabled !== false,
        code,
        keys: toStringArray(src.keys ?? src.key),
        secondaryKeys: toStringArray(src.secondaryKeys ?? src.secondary_keys ?? src.keysecondary),
        selectiveLogic: toNumber(src.selectiveLogic ?? src.selective_logic ?? extensions.selectiveLogic, world_info_logic.AND_ANY),
        constant: Boolean(src.constant) || src.activationMode === 'constant',
        probability: Math.min(100, Math.max(0, toNumber(src.probability, 100))),
        useProbability: src.useProbability ?? src.use_probability ?? extensions.useProbability ?? true,
        minMessages: Math.max(0, toNumber(src.minMessages ?? src.min_messages ?? extensions.min_messages, 0)),
        scanDepth: src.scanDepth ?? src.scan_depth ?? extensions.scan_depth ?? null,
        caseSensitive: src.caseSensitive ?? extensions.case_sensitive ?? false,
        matchWholeWords: src.matchWholeWords ?? extensions.match_whole_words ?? false,
        group: String(src.group ?? src.inclusionGroupRaw ?? extensions.group ?? ''),
        groupWeight: Math.max(0, toNumber(src.groupWeight ?? src.group_weight ?? extensions.group_weight, 100)),
        groupOverride: Boolean(src.groupOverride ?? src.prioritizeInclusion ?? src.prioritize_inclusion ?? extensions.group_override),
        useInsertionOrder: Boolean(src.useInsertionOrder ?? src.use_insertion_order ?? extensions.use_insertion_order),
        useGroupScoring: Boolean(src.useGroupScoring ?? src.prioritizeByMatchedKeys ?? src.use_group_scoring ?? extensions.use_group_scoring),
        order,
    };
}

/**
 * Loads all scripts from the backend into the local cache.
 * @returns {Promise<any[]>} Cached scripts
 */
export async function refreshScriptsCache() {
    try {
        const response = await fetch('/api/scripts/all', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({}),
            cache: 'no-cache',
        });
        if (!response.ok) {
            throw new Error(response.statusText);
        }
        const data = await response.json();
        scriptsCache = Array.isArray(data) ? data.map(s => normalizeScript(s, s?.name)) : [];
    } catch (err) {
        console.error('[Scripts] Failed to load scripts', err);
        scriptsCache = [];
    }
    cacheLoaded = true;
    return scriptsCache;
}

/** @returns {any[]} Cached scripts (call refreshScriptsCache first). */
export function getCachedScripts() {
    return scriptsCache;
}

/**
 * Saves a script to the backend and updates the cache.
 * @param {object} script Native script object
 */
export async function saveScriptToServer(script) {
    const response = await fetch('/api/scripts/save', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ name: script.name, data: script }),
        cache: 'no-cache',
    });
    if (!response.ok) {
        throw new Error(`Save failed: ${response.statusText}`);
    }
    const index = scriptsCache.findIndex(s => s.name === script.name);
    if (index >= 0) {
        scriptsCache[index] = script;
    } else {
        scriptsCache.push(script);
    }
}

/**
 * Deletes a script on the backend and updates the cache.
 * @param {string} name Script name
 */
export async function deleteScriptFromServer(name) {
    const response = await fetch('/api/scripts/delete', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({ name }),
        cache: 'no-cache',
    });
    if (!response.ok && response.status !== 404) {
        throw new Error(`Delete failed: ${response.statusText}`);
    }
    scriptsCache = scriptsCache.filter(s => s.name !== name);
}

/**
 * Builds the text to scan for a script: the last N chat messages.
 * @param {object} script Script
 * @param {any[]} messages Chat messages (chronological)
 * @returns {string}
 */
function getScanText(script, messages) {
    const depth = Math.max(0, toScanDepth(script.scanDepth));
    if (depth === 0) {
        return '';
    }
    return messages.slice(-depth).map(m => String(m?.mes ?? '')).join('\n');
}

function toScanDepth(value) {
    if (value === null || value === undefined || value === '') {
        return DEFAULT_SCAN_DEPTH;
    }
    const num = Number(value);
    return Number.isFinite(num) && num >= 0 ? Math.floor(num) : DEFAULT_SCAN_DEPTH;
}

/**
 * Matches one key against text, mirroring World Info semantics
 * (regex keys, case sensitivity, whole-word boundaries).
 * @param {string} haystack Text to scan
 * @param {string} needle Key
 * @param {object} script Script settings
 * @returns {boolean}
 */
function matchKey(haystack, needle, script) {
    const keyRegex = parseRegexFromString(needle);
    if (keyRegex) {
        return keyRegex.test(haystack);
    }
    const h = script.caseSensitive ? haystack : haystack.toLowerCase();
    const n = script.caseSensitive ? needle : needle.toLowerCase();
    if (!n) {
        return false;
    }
    if (script.matchWholeWords) {
        if (n.split(/\s+/).length > 1) {
            return h.includes(n);
        }
        return new RegExp(`(?:^|\\W)(${escapeRegex(n)})(?:$|\\W)`).test(h);
    }
    return h.includes(n);
}

/**
 * Evaluates secondary-key logic for a script.
 * @param {object} script Script
 * @param {string} text Scan text
 * @returns {boolean}
 */
function secondarySatisfied(script, text) {
    const keys = script.secondaryKeys ?? [];
    if (!keys.length) {
        return true;
    }
    const matches = keys.map(k => matchKey(text, String(k), script));
    const any = matches.some(Boolean);
    const all = matches.every(Boolean);
    switch (Number(script.selectiveLogic)) {
        case world_info_logic.AND_ANY: return any;
        case world_info_logic.AND_ALL: return all;
        case world_info_logic.NOT_ANY: return !any;
        case world_info_logic.NOT_ALL: return !all;
        default: return any;
    }
}

/**
 * Finds scripts whose triggers fire on the current chat.
 * @param {any[]} messages Chat messages (chronological)
 * @returns {{script: object, score: number}[]}
 */
function getActivatedScripts(messages) {
    const chatLength = messages.filter(m => !m?.is_system).length;
    const activated = [];
    for (const script of scriptsCache) {
        if (script.enabled === false) {
            continue;
        }
        if (script.minMessages > 0 && chatLength < script.minMessages) {
            continue;
        }
        if (script.constant) {
            activated.push({ script, score: 0 });
            continue;
        }
        const keys = script.keys ?? [];
        if (!keys.length) {
            continue;
        }
        const text = getScanText(script, messages);
        if (!text) {
            continue;
        }
        const matchedPrimary = keys.filter(k => matchKey(text, String(k), script)).length;
        if (!matchedPrimary) {
            continue;
        }
        if (!secondarySatisfied(script, text)) {
            continue;
        }
        if (script.useProbability !== false && script.probability < 100 && Math.random() * 100 > script.probability) {
            continue;
        }
        const matchedSecondary = (script.secondaryKeys ?? []).filter(k => matchKey(text, String(k), script)).length;
        activated.push({ script, score: matchedPrimary + matchedSecondary });
    }
    return activated;
}

/**
 * Inclusion-group traffic control: only one script per group label speaks.
 * Priority: Prioritize Inclusion > insertion order > key-match scoring + weight.
 * @param {{script: object, score: number}[]} activated Activated scripts
 * @returns {{script: object, score: number}[]} Winners (and ungrouped scripts)
 */
function selectGroupWinners(activated) {
    /** @type {Map<string, {script: object, score: number}[]>} */
    const grouped = new Map();
    for (const item of activated) {
        const labels = String(item.script.group ?? '').split(/,\s*/).filter(x => x);
        for (const label of labels) {
            if (!grouped.has(label)) {
                grouped.set(label, []);
            }
            grouped.get(label).push(item);
        }
    }

    const removed = new Set();
    const byOrder = (a, b) => (Number(b.script.order) || 0) - (Number(a.script.order) || 0);
    for (const [label, members] of grouped) {
        const candidates = members.filter(m => !removed.has(m));
        if (candidates.length <= 1) {
            continue;
        }
        let pool = candidates;
        if (pool.some(m => m.script.useGroupScoring)) {
            const maxScore = Math.max(...pool.map(m => m.score));
            pool = pool.filter(m => !m.script.useGroupScoring || m.score === maxScore);
        }
        const prios = pool.filter(m => m.script.groupOverride).sort(byOrder);
        let winner;
        if (prios.length) {
            winner = prios[0];
        } else if (pool.some(m => m.script.useInsertionOrder)) {
            winner = [...pool].sort(byOrder)[0];
        } else {
            const weight = (m) => Math.max(0, Number(m.script.groupWeight) || 0);
            const total = pool.reduce((acc, m) => acc + weight(m), 0);
            const roll = Math.random() * total;
            let acc = 0;
            winner = pool[pool.length - 1];
            for (const m of pool) {
                acc += weight(m);
                if (roll <= acc) {
                    winner = m;
                    break;
                }
            }
        }
        console.debug(`[Scripts] Group '${label}' winner: ${winner.script.name}`);
        for (const m of candidates) {
            if (m !== winner) {
                removed.add(m);
            }
        }
    }
    return activated.filter(m => !removed.has(m));
}

/**
 * Scans, selects and executes triggered scripts for one generation.
 * @param {object} [options]
 * @param {boolean} [options.isDryRun] Dry runs do not set overrides or persist variables
 * @returns {Promise<{results: any[]}>}
 */
export async function runScriptsForGeneration({ isDryRun = false } = {}) {
    if (!cacheLoaded) {
        await refreshScriptsCache();
    }
    if (!scriptsCache.length) {
        return { results: [] };
    }
    const context = getContext();
    const messages = Array.isArray(context.chat) ? context.chat : [];
    const activated = getActivatedScripts(messages);
    const winners = selectGroupWinners(activated).sort((a, b) => (Number(b.script.order) || 0) - (Number(a.script.order) || 0));
    if (!winners.length) {
        return { results: [] };
    }
    const entries = winners.map(w => ({ world: 'scripts', uid: w.script.name, content: w.script.code, advancedScript: true }));
    const { results, variables } = await runAdvancedScripts(entries, buildScriptContext(), { isDryRun });
    if (variables !== null && !isDryRun) {
        chat_metadata.scriptVariables = variables;
        saveMetadata();
    }
    for (const result of results) {
        if (!result.ok) {
            console.warn(`[Scripts] "${result.uid}" failed: ${result.error}`);
            if (!isDryRun) toastr.error(t`Script "${result.uid}" failed: ${result.error}`, t`Scripts`);
        } else {
            console.debug(`[Scripts] "${result.uid}" executed in ${result.ms}ms`, result.logs);
        }
    }
    return { results };
}

/**
 * Runs one script once against the current chat context, ignoring triggers (dry run).
 * @param {object} script Script object
 * @returns {Promise<{results: any[], overrides: object|null, variables: object|null}>}
 */
export async function testScript(script) {
    const entry = { world: 'scripts', uid: script.name || 'test', content: String(script.code ?? ''), advancedScript: true };
    return await runAdvancedScripts([entry], buildScriptContext(), { isDryRun: true });
}
