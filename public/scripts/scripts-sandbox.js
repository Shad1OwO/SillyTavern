/**
 * Sandboxed runner for JanitorAI-style "Advanced Scripts".
 *
 * Advanced scripts are user-authored JavaScript entries that mutate a plain
 * `context` object (e.g. context.character.personality) instead of injecting
 * lore text. They run once per generation inside a dedicated Web Worker with
 * network, storage and DOM capabilities disabled. Their mutations are applied
 * as transient per-generation overrides only; nothing is written to the
 * character card.
 */

/** Per-script execution timeout in milliseconds. */
const SCRIPT_TIMEOUT_MS = 2000;
/** Hard cap of scripts executed per scan. */
const MAX_SCRIPTS_PER_SCAN = 20;
/** Maximum length of a mutated character field. */
const MAX_FIELD_LENGTH = 200000;
/** Maximum serialized size of the variables bag. */
const MAX_VARIABLES_SIZE = 512 * 1024;
/** Character fields scripts are allowed to mutate. */
const MUTABLE_CHARACTER_FIELDS = ['description', 'personality', 'scenario', 'mes_example', 'creator_notes'];

/** @type {{character: Record<string, string>}|null} Transient overrides for the current generation. */
let scriptOverrides = null;

/**
 * Gets the transient character-field overrides produced by advanced scripts.
 * @returns {{character: Record<string, string>}|null}
 */
export function getScriptOverrides() {
    return scriptOverrides;
}

/**
 * Clears the transient overrides (called at generation start and end).
 */
export function clearScriptOverrides() {
    scriptOverrides = null;
}

/**
 * Worker bootstrap: disables host capabilities, captures console output and
 * evaluates one script against the provided context per message.
 * Kept in ES5 style so it runs in any classic worker.
 */
const WORKER_SOURCE = `
'use strict';
var blocked = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'Worker', 'SharedWorker', 'ServiceWorker', 'importScripts', 'indexedDB', 'caches', 'localStorage', 'sessionStorage', 'openDatabase', 'Notification'];
for (var bi = 0; bi < blocked.length; bi++) {
    try { Object.defineProperty(self, blocked[bi], { value: undefined, writable: false, configurable: false }); } catch (e) { /* ignore */ }
}
var logs = [];
function capLog(v) { try { return String(v).slice(0, 2000); } catch (e) { return '[unprintable]'; } }
function pushLog(level, args) { logs.push([level, Array.prototype.map.call(args, capLog).join(' ')]); if (logs.length > 200) { logs.shift(); } }
self.console = {
    log: function () { pushLog('log', arguments); },
    info: function () { pushLog('info', arguments); },
    warn: function () { pushLog('warn', arguments); },
    error: function () { pushLog('error', arguments); },
    debug: function () { pushLog('debug', arguments); }
};
function sanitize(ctx) {
    var out = {};
    if (!ctx || typeof ctx !== 'object') { return out; }
    if (ctx.character && typeof ctx.character === 'object') {
        out.character = {};
        var fields = ['description', 'personality', 'scenario', 'mes_example', 'creator_notes'];
        for (var fi = 0; fi < fields.length; fi++) {
            var k = fields[fi];
            if (typeof ctx.character[k] === 'string') { out.character[k] = ctx.character[k].slice(0, ${MAX_FIELD_LENGTH}); }
        }
    }
    if (ctx.variables && typeof ctx.variables === 'object') {
        try {
            var json = JSON.stringify(ctx.variables);
            if (typeof json === 'string' && json.length <= ${MAX_VARIABLES_SIZE}) { out.variables = JSON.parse(json); }
        } catch (e) { /* unserializable variables are dropped */ }
    }
    return out;
}
self.onmessage = function (e) {
    var data = e.data || {};
    var started = Date.now();
    try {
        var fn = new Function('context', '"use strict";' + String(data.code));
        fn(data.context);
        self.postMessage({ id: data.id, ok: true, context: sanitize(data.context), logs: logs.splice(0), ms: Date.now() - started });
    } catch (err) {
        self.postMessage({ id: data.id, ok: false, error: capLog(err && err.message ? err.message : err), logs: logs.splice(0), ms: Date.now() - started });
    }
};
`;

/**
 * Creates a fresh sandbox worker from the bootstrap source.
 * @returns {Worker}
 */
function createSandboxWorker() {
    const blob = new Blob([WORKER_SOURCE], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    return worker;
}

/**
 * Runs one script in the worker with a hard timeout.
 * @param {Worker} worker Sandbox worker
 * @param {object} entry Script entry (content = code)
 * @param {object} context Shared context (cloned by postMessage)
 * @param {string} id Correlation id
 * @returns {Promise<object>} Outcome message
 */
function runOneScript(worker, entry, context, id) {
    return new Promise((resolve) => {
        let settled = false;
        const finish = (result) => {
            if (settled) { return; }
            settled = true;
            clearTimeout(timer);
            worker.onmessage = null;
            worker.onerror = null;
            resolve(result);
        };
        const timer = setTimeout(() => {
            finish({ ok: false, timedOut: true, error: `timed out after ${SCRIPT_TIMEOUT_MS} ms`, logs: [], ms: SCRIPT_TIMEOUT_MS });
        }, SCRIPT_TIMEOUT_MS);
        worker.onmessage = (e) => {
            const data = e.data;
            if (!data || data.id !== id) { return; }
            finish(data);
        };
        worker.onerror = (e) => {
            finish({ ok: false, workerError: true, error: String(e.message || 'worker error'), logs: [], ms: 0 });
        };
        worker.postMessage({ id, code: String(entry.content ?? ''), context });
    });
}

/**
 * Runs activated advanced-script entries sequentially in an isolated worker.
 * Scripts share one evolving context, so later scripts see earlier mutations.
 * @param {any[]} scriptEntries Activated entries with advancedScript=true, sorted by order
 * @param {object} baseContext Plain context object built from the current chat/character
 * @param {object} [options]
 * @param {boolean} [options.isDryRun] Dry runs do not set global overrides
 * @returns {Promise<{results: any[], overrides: object|null, variables: object|null}>}
 */
export async function runAdvancedScripts(scriptEntries, baseContext, { isDryRun = false } = {}) {
    const results = [];
    const entries = scriptEntries.slice(0, MAX_SCRIPTS_PER_SCAN);
    if (scriptEntries.length > entries.length) {
        console.warn(`[Scripts] Too many activated scripts (${scriptEntries.length}); running only the first ${MAX_SCRIPTS_PER_SCAN}`);
    }
    if (!entries.length) {
        return { results, overrides: null, variables: null };
    }

    let worker;
    try {
        worker = createSandboxWorker();
    } catch (err) {
        console.error('[Scripts] Failed to create sandbox worker', err);
        const failed = entries.map(e => ({ world: e.world, uid: e.uid, ok: false, error: 'sandbox unavailable', logs: [], ms: 0 }));
        return { results: failed, overrides: null, variables: null };
    }

    const context = structuredClone(baseContext);
    const overrides = { character: {} };
    let finalVariables = null;

    try {
        for (const entry of entries) {
            const id = `${entry.world}.${entry.uid}.${Date.now()}.${Math.random()}`;
            let outcome;
            try {
                outcome = await runOneScript(worker, entry, context, id);
            } catch (err) {
                outcome = { ok: false, error: String(err?.message ?? err), logs: [], ms: 0 };
            }
            results.push({ world: entry.world, uid: entry.uid, ok: !!outcome.ok, error: outcome.error ?? null, logs: outcome.logs ?? [], ms: outcome.ms ?? 0 });

            if (outcome.timedOut || outcome.workerError) {
                // The worker may be hung or dead: replace it for the remaining scripts
                worker.terminate();
                try {
                    worker = createSandboxWorker();
                } catch {
                    break;
                }
            }
            if (!outcome.ok) { continue; }

            for (const field of MUTABLE_CHARACTER_FIELDS) {
                const value = outcome.context?.character?.[field];
                if (typeof value === 'string' && value !== context.character?.[field]) {
                    context.character[field] = value;
                    overrides.character[field] = value;
                }
            }
            if (outcome.context?.variables !== undefined) {
                const before = JSON.stringify(context.variables ?? {});
                const after = JSON.stringify(outcome.context.variables);
                if (before !== after) {
                    context.variables = outcome.context.variables;
                    finalVariables = outcome.context.variables;
                }
            }
        }
    } finally {
        worker.terminate();
    }

    const hasOverrides = Object.keys(overrides.character).length > 0;
    if (hasOverrides && !isDryRun) {
        scriptOverrides = overrides;
    }
    return { results, overrides: hasOverrides ? overrides : null, variables: finalVariables };
}
