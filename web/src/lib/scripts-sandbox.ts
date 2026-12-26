/**
 * Isolated Web Worker sandbox runner for UX+ Dedicated JavaScript Scripts
 * (JanitorAI "Advanced Scripts" compatible).
 *
 * Scripts mutate a plain `context` object (`context.character.*`, `context.variables`)
 * inside a dedicated Web Worker with network, storage, and nested worker APIs removed.
 * Mutations apply only as transient per-generation overrides; character cards are never modified.
 */

const SCRIPT_TIMEOUT_MS = 2000;
const MAX_SCRIPTS_PER_SCAN = 20;
const MAX_FIELD_LENGTH = 200000;
const MAX_VARIABLES_SIZE = 512 * 1024;
const MUTABLE_CHARACTER_FIELDS = [
    'description',
    'personality',
    'scenario',
    'mes_example',
    'creator_notes',
] as const;

export type MutableCharacterField = (typeof MUTABLE_CHARACTER_FIELDS)[number];

export interface ScriptExecutionContext {
    character: {
        name: string;
        description: string;
        personality: string;
        scenario: string;
        mes_example: string;
        creator_notes: string;
    };
    persona: {
        name: string;
        description: string;
    };
    chat: {
        length: number;
        messages: Array<{ role: 'user' | 'assistant' | 'system'; name: string; content: string }>;
    };
    variables: Record<string, unknown>;
}

export interface SandboxScriptInput {
    world: string;
    uid: string | number;
    content: string;
}

export interface ScriptRunResult {
    world: string;
    uid: string | number;
    ok: boolean;
    error: string | null;
    logs: Array<[string, string]>;
    ms: number;
}

export interface ScriptOverrides {
    character: Partial<Record<MutableCharacterField, string>>;
}

export interface RunScriptsOutput {
    results: ScriptRunResult[];
    overrides: ScriptOverrides | null;
    variables: Record<string, unknown> | null;
}

let lastScriptOverrides: ScriptOverrides | null = null;

export function getScriptOverrides(): ScriptOverrides | null {
    return lastScriptOverrides;
}

export function clearScriptOverrides(): void {
    lastScriptOverrides = null;
}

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

interface WorkerOutcome {
    id?: string;
    ok: boolean;
    timedOut?: boolean;
    workerError?: boolean;
    error?: string;
    logs?: Array<[string, string]>;
    ms?: number;
    context?: {
        character?: Partial<Record<MutableCharacterField, string>>;
        variables?: Record<string, unknown>;
    };
}

function createSandboxWorker(): Worker {
    const blob = new Blob([WORKER_SOURCE], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    return worker;
}

function runOneScript(
    worker: Worker,
    entry: SandboxScriptInput,
    context: ScriptExecutionContext,
    id: string,
): Promise<WorkerOutcome> {
    return new Promise((resolve) => {
        let settled = false;
        const finish = (result: WorkerOutcome) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            worker.onmessage = null;
            worker.onerror = null;
            resolve(result);
        };
        const timer = setTimeout(() => {
            finish({
                ok: false,
                timedOut: true,
                error: `Timed out after ${SCRIPT_TIMEOUT_MS} ms`,
                logs: [],
                ms: SCRIPT_TIMEOUT_MS,
            });
        }, SCRIPT_TIMEOUT_MS);

        worker.onmessage = (e: MessageEvent<WorkerOutcome>) => {
            const data = e.data;
            if (!data || data.id !== id) return;
            finish(data);
        };
        worker.onerror = (e: ErrorEvent) => {
            finish({
                ok: false,
                workerError: true,
                error: String(e.message || 'Worker error'),
                logs: [],
                ms: 0,
            });
        };
        worker.postMessage({ id, code: String(entry.content ?? ''), context });
    });
}

export async function runAdvancedScripts(
    scriptEntries: SandboxScriptInput[],
    baseContext: ScriptExecutionContext,
    { isDryRun = false }: { isDryRun?: boolean } = {},
): Promise<RunScriptsOutput> {
    const results: ScriptRunResult[] = [];
    const entries = scriptEntries.slice(0, MAX_SCRIPTS_PER_SCAN);
    if (entries.length === 0) {
        return { results, overrides: null, variables: null };
    }

    if (typeof Worker === 'undefined') {
        return {
            results: entries.map((e) => ({
                world: e.world,
                uid: e.uid,
                ok: false,
                error: 'Web Worker sandbox unavailable in this environment',
                logs: [],
                ms: 0,
            })),
            overrides: null,
            variables: null,
        };
    }

    let worker: Worker;
    try {
        worker = createSandboxWorker();
    } catch (err) {
        console.error('[Scripts] Failed to create sandbox worker:', err);
        return {
            results: entries.map((e) => ({
                world: e.world,
                uid: e.uid,
                ok: false,
                error: 'Sandbox unavailable',
                logs: [],
                ms: 0,
            })),
            overrides: null,
            variables: null,
        };
    }

    const context: ScriptExecutionContext = structuredClone(baseContext);
    const overrides: ScriptOverrides = { character: {} };
    let finalVariables: Record<string, unknown> | null = null;

    try {
        for (const entry of entries) {
            const id = `${entry.world}.${entry.uid}.${Date.now()}.${Math.random()}`;
            let outcome: WorkerOutcome;
            try {
                outcome = await runOneScript(worker, entry, context, id);
            } catch (err) {
                outcome = {
                    ok: false,
                    error: err instanceof Error ? err.message : String(err),
                    logs: [],
                    ms: 0,
                };
            }

            results.push({
                world: entry.world,
                uid: entry.uid,
                ok: Boolean(outcome.ok),
                error: outcome.error ?? null,
                logs: outcome.logs ?? [],
                ms: outcome.ms ?? 0,
            });

            if (outcome.timedOut || outcome.workerError) {
                worker.terminate();
                try {
                    worker = createSandboxWorker();
                } catch {
                    break;
                }
            }

            if (!outcome.ok) continue;

            for (const field of MUTABLE_CHARACTER_FIELDS) {
                const value = outcome.context?.character?.[field];
                if (typeof value === 'string' && value !== context.character[field]) {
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
        lastScriptOverrides = overrides;
    }

    return {
        results,
        overrides: hasOverrides ? overrides : null,
        variables: finalVariables,
    };
}
