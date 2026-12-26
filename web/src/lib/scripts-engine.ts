/**
 * Dedicated JavaScript Scripts trigger & execution engine (UX+ feature).
 *
 * Scripts live in `/api/scripts` separately from World Info lorebooks, trigger via keywords /
 * constant / inclusion-group logic, execute sequentially in the Web Worker sandbox, and apply
 * transient character overrides + persisted `chat_metadata.scriptVariables`.
 */

import type { CharacterSummary, ChatMessage, ChatMetadataMap } from '@/types/sillytavern';
import {
    runAdvancedScripts,
    type RunScriptsOutput,
    type ScriptExecutionContext,
} from '@/lib/scripts-sandbox';
import {
    escapeRegex,
    parseRegexFromString,
    world_info_logic,
} from '@/lib/world-info-engine';

export interface DedicatedScript {
    name: string;
    enabled: boolean;
    code: string;
    keys: string[];
    secondaryKeys: string[];
    selectiveLogic: number;
    constant: boolean;
    probability: number;
    useProbability: boolean;
    minMessages: number;
    scanDepth: number | null;
    caseSensitive: boolean;
    matchWholeWords: boolean;
    group: string;
    groupWeight: number;
    groupOverride: boolean;
    useInsertionOrder: boolean;
    useGroupScoring: boolean;
    order: number;
}

export const DEFAULT_SCRIPT: DedicatedScript = {
    name: '',
    enabled: true,
    code: '// Mutate context.character.personality or context.variables\n',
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
};

const DEFAULT_SCAN_DEPTH = 2;

export function normalizeScript(input: unknown, fallbackName = ''): DedicatedScript {
    const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const ext = (src.extensions && typeof src.extensions === 'object' ? src.extensions : {}) as Record<string, unknown>;

    const toStringArray = (val: unknown): string[] => {
        if (Array.isArray(val)) return val.map((x) => String(x).trim()).filter(Boolean);
        if (typeof val === 'string' && val.trim()) {
            return val
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean);
        }
        return [];
    };
    const toNum = (val: unknown, fallback: number): number => {
        const n = Number(val);
        return Number.isFinite(n) ? n : fallback;
    };

    const priority = Number(src.priority);
    const order = Number.isFinite(priority)
        ? Math.max(0, 1000 - (priority - 1) * 10)
        : toNum(src.insertion_order ?? src.order, DEFAULT_SCRIPT.order);

    const code =
        typeof src.code === 'string'
            ? src.code
            : (src.advancedScript || ext.advanced_script) && typeof src.content === 'string'
                ? src.content
                : '';

    const rawScanDepth = src.scanDepth ?? src.scan_depth ?? ext.scan_depth ?? null;
    const scanDepth =
        rawScanDepth === null || rawScanDepth === '' || rawScanDepth === undefined
            ? null
            : Math.max(0, Math.floor(toNum(rawScanDepth, DEFAULT_SCAN_DEPTH)));

    return {
        name: String(src.name ?? fallbackName ?? ''),
        enabled: src.enabled !== false,
        code,
        keys: toStringArray(src.keys ?? src.key),
        secondaryKeys: toStringArray(src.secondaryKeys ?? src.secondary_keys ?? src.keysecondary),
        selectiveLogic: toNum(src.selectiveLogic ?? src.selective_logic ?? ext.selectiveLogic, world_info_logic.AND_ANY),
        constant: Boolean(src.constant) || src.activationMode === 'constant',
        probability: Math.min(100, Math.max(0, toNum(src.probability, 100))),
        useProbability:
            src.useProbability !== undefined
                ? Boolean(src.useProbability)
                : src.use_probability !== undefined
                    ? Boolean(src.use_probability)
                    : ext.useProbability !== undefined
                        ? Boolean(ext.useProbability)
                        : true,
        minMessages: Math.max(0, toNum(src.minMessages ?? src.min_messages ?? ext.min_messages, 0)),
        scanDepth,
        caseSensitive: Boolean(src.caseSensitive ?? ext.case_sensitive ?? false),
        matchWholeWords: Boolean(src.matchWholeWords ?? ext.match_whole_words ?? false),
        group: String(src.group ?? src.inclusionGroupRaw ?? ext.group ?? ''),
        groupWeight: Math.max(0, toNum(src.groupWeight ?? src.group_weight ?? ext.group_weight, 100)),
        groupOverride: Boolean(src.groupOverride ?? src.prioritizeInclusion ?? src.prioritize_inclusion ?? ext.group_override),
        useInsertionOrder: Boolean(src.useInsertionOrder ?? src.use_insertion_order ?? ext.use_insertion_order),
        useGroupScoring: Boolean(
            src.useGroupScoring ?? src.prioritizeByMatchedKeys ?? src.use_group_scoring ?? ext.use_group_scoring,
        ),
        order,
    };
}

export function buildScriptContext(params: {
    character: CharacterSummary | null;
    messages: ChatMessage[];
    metadata: ChatMetadataMap;
    userName: string;
    personaDescription: string;
}): ScriptExecutionContext {
    const { character, messages, metadata, userName, personaDescription } = params;
    const data = character?.data;
    return {
        character: {
            name: String(character?.name ?? ''),
            description: String(data?.description ?? character?.description ?? ''),
            personality: String(data?.personality ?? character?.personality ?? ''),
            scenario: String(metadata.scenario || data?.scenario || character?.scenario || ''),
            mes_example: String(metadata.mes_example || data?.mes_example || character?.mes_example || ''),
            creator_notes: String(data?.creator_notes ?? character?.creatorcomment ?? ''),
        },
        persona: {
            name: String(userName ?? ''),
            description: String(personaDescription ?? ''),
        },
        chat: {
            length: messages.length,
            messages: messages.slice(-30).map((m) => ({
                role: m.is_user ? 'user' : m.is_system ? 'system' : 'assistant',
                name: String(m.name ?? ''),
                content: String(m.mes ?? ''),
            })),
        },
        variables: structuredClone((metadata.scriptVariables as Record<string, unknown> | undefined) ?? {}),
    };
}

function matchScriptKey(haystack: string, needle: string, script: DedicatedScript): boolean {
    const regex = parseRegexFromString(needle);
    if (regex) return regex.test(haystack);
    const h = script.caseSensitive ? haystack : haystack.toLowerCase();
    const n = script.caseSensitive ? needle : needle.toLowerCase();
    if (!n) return false;
    if (script.matchWholeWords) {
        if (n.split(/\s+/).length > 1) return h.includes(n);
        return new RegExp(`(?:^|\\W)(${escapeRegex(n)})(?:$|\\W)`).test(h);
    }
    return h.includes(n);
}

function secondarySatisfied(script: DedicatedScript, text: string): boolean {
    const keys = script.secondaryKeys ?? [];
    if (keys.length === 0) return true;
    const matches = keys.map((k) => matchScriptKey(text, k, script));
    const any = matches.some(Boolean);
    const all = matches.every(Boolean);
    switch (Number(script.selectiveLogic)) {
        case world_info_logic.AND_ANY:
            return any;
        case world_info_logic.AND_ALL:
            return all;
        case world_info_logic.NOT_ANY:
            return !any;
        case world_info_logic.NOT_ALL:
            return !all;
        default:
            return any;
    }
}

export function selectActivatedScripts(scripts: DedicatedScript[], messages: ChatMessage[]): DedicatedScript[] {
    const chatLength = messages.filter((m) => !m.is_system).length;
    const activated: Array<{ script: DedicatedScript; score: number }> = [];

    for (const script of scripts) {
        if (script.enabled === false) continue;
        if (script.minMessages > 0 && chatLength < script.minMessages) continue;
        if (script.constant) {
            activated.push({ script, score: 0 });
            continue;
        }
        const keys = script.keys ?? [];
        if (keys.length === 0) continue;

        const depth = script.scanDepth !== null ? Math.max(0, script.scanDepth) : DEFAULT_SCAN_DEPTH;
        if (depth === 0) continue;
        const text = messages
            .slice(-depth)
            .map((m) => String(m.mes ?? ''))
            .join('\n');
        if (!text) continue;

        const matchedPrimary = keys.filter((k) => matchScriptKey(text, k, script)).length;
        if (matchedPrimary === 0) continue;
        if (!secondarySatisfied(script, text)) continue;
        if (script.useProbability !== false && script.probability < 100 && Math.random() * 100 > script.probability) {
            continue;
        }
        const matchedSecondary = (script.secondaryKeys ?? []).filter((k) => matchScriptKey(text, k, script)).length;
        activated.push({ script, score: matchedPrimary + matchedSecondary });
    }

    // Inclusion groups
    const grouped = new Map<string, Array<{ script: DedicatedScript; score: number }>>();
    for (const item of activated) {
        const labels = String(item.script.group ?? '')
            .split(/,\s*/)
            .map((s) => s.trim())
            .filter(Boolean);
        for (const label of labels) {
            const list = grouped.get(label) ?? [];
            list.push(item);
            grouped.set(label, list);
        }
    }

    const removed = new Set<(typeof activated)[number]>();
    const byOrderDesc = (a: (typeof activated)[number], b: (typeof activated)[number]) =>
        (Number(b.script.order) || 0) - (Number(a.script.order) || 0);

    for (const members of grouped.values()) {
        const candidates = members.filter((m) => !removed.has(m));
        if (candidates.length <= 1) continue;

        let pool = candidates;
        if (pool.some((m) => m.script.useGroupScoring)) {
            const maxScore = Math.max(...pool.map((m) => m.score));
            pool = pool.filter((m) => !m.script.useGroupScoring || m.score === maxScore);
        }

        const prios = pool.filter((m) => m.script.groupOverride).sort(byOrderDesc);
        let winner: (typeof activated)[number];
        if (prios.length > 0) {
            winner = prios[0];
        } else if (pool.some((m) => m.script.useInsertionOrder)) {
            winner = [...pool].sort(byOrderDesc)[0];
        } else {
            const weightOf = (m: (typeof activated)[number]) => Math.max(0, Number(m.script.groupWeight) || 0);
            const total = pool.reduce((sum, m) => sum + weightOf(m), 0);
            const roll = Math.random() * total;
            let acc = 0;
            winner = pool[pool.length - 1];
            for (const m of pool) {
                acc += weightOf(m);
                if (roll <= acc) {
                    winner = m;
                    break;
                }
            }
        }

        for (const m of candidates) {
            if (m !== winner) removed.add(m);
        }
    }

    return activated
        .filter((m) => !removed.has(m))
        .sort(byOrderDesc)
        .map((m) => m.script);
}

export async function runTriggeredScripts(
    scripts: DedicatedScript[],
    context: ScriptExecutionContext,
    messages: ChatMessage[],
    isDryRun = false,
): Promise<RunScriptsOutput> {
    const winners = selectActivatedScripts(scripts, messages);
    if (winners.length === 0) {
        return { results: [], overrides: null, variables: null };
    }
    const entries = winners.map((s) => ({
        world: 'scripts',
        uid: s.name,
        content: s.code,
    }));
    return runAdvancedScripts(entries, context, { isDryRun });
}

export async function testSingleScript(
    script: DedicatedScript,
    context: ScriptExecutionContext,
): Promise<RunScriptsOutput> {
    return runAdvancedScripts(
        [{ world: 'scripts', uid: script.name || 'test', content: script.code }],
        context,
        { isDryRun: true },
    );
}
