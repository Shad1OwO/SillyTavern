/**
 * SillyTavern 1.20.1 + UX+ World Info (Lorebooks) Engine & Format Converters.
 *
 * Implements:
 * - Full entry schema matching `newWorldInfoEntryDefinition` (preserving unknown fields)
 * - 1.20.1 Character / Tag / Persona filter migration & evaluation (`oneOf`, `required`, `excluded`)
 * - Multi-format converters (Native ST, JanitorAI, RisuAI, NovelAI, Agnai, Character V2 embedded book)
 * - Fast activation scanning with regex keys, selective secondary logic, extra scan fields,
 *   timed effects (`sticky`, `cooldown`, `delay`, skipped on dry runs), recursion loop,
 *   inclusion groups (`useGroupScoring`, `groupOverride`, `useInsertionOrder`, `groupWeight`),
 *   probability rolls, and token budgeting (`world_info_budget` / `world_info_budget_cap`).
 * - Emits standard SillyTavern events (`WORLDINFO_ENTRIES_LOADED`, `WORLDINFO_SCAN_DONE`,
 *   `WORLDINFO_FORCE_ACTIVATE`, `WORLD_INFO_ACTIVATED`) so extensions & Prompt Cache Optimizer
 *   work seamlessly.
 */

import type { CharacterSummary, ChatMessage, ChatMetadataMap } from '@/types/sillytavern';
import { eventSource, event_types } from '@/lib/events';
import { substituteParams } from '@/lib/macros';
import { estimateTokens } from '@/lib/prompt-builder';

export const world_info_position = {
    before: 0,
    after: 1,
    ANTop: 2,
    ANBottom: 3,
    atDepth: 4,
    EMTop: 5,
    EMBottom: 6,
    outlet: 7,
} as const;

export const world_info_logic = {
    AND_ANY: 0,
    NOT_ALL: 1,
    NOT_ANY: 2,
    AND_ALL: 3,
} as const;

export const world_info_insertion_strategy = {
    evenly: 0,
    character_first: 1,
    global_first: 2,
} as const;

export const CHARACTER_FILTER_TYPES = {
    CHARACTER: 'character',
    TAG: 'tag',
    PERSONA: 'persona',
} as const;

export const CHARACTER_FILTER_STATES = {
    ONE_OF: 'oneOf',
    REQUIRED: 'required',
    EXCLUDED: 'excluded',
} as const;

export type CharacterFilterType = (typeof CHARACTER_FILTER_TYPES)[keyof typeof CHARACTER_FILTER_TYPES];
export type CharacterFilterState = (typeof CHARACTER_FILTER_STATES)[keyof typeof CHARACTER_FILTER_STATES];

export interface CharacterFilterItem {
    type: CharacterFilterType;
    name: string;
    state: CharacterFilterState;
}

export interface WorldInfoEntry {
    uid: number;
    key: string[];
    keysecondary: string[];
    comment: string;
    content: string;
    constant: boolean;
    vectorized: boolean;
    selective: boolean;
    selectiveLogic: number;
    addMemo: boolean;
    order: number;
    position: number;
    disable: boolean;
    ignoreBudget: boolean;
    excludeRecursion: boolean;
    preventRecursion: boolean;
    matchPersonaDescription: boolean;
    matchCharacterDescription: boolean;
    matchCharacterPersonality: boolean;
    matchCharacterDepthPrompt: boolean;
    matchScenario: boolean;
    matchCreatorNotes: boolean;
    delayUntilRecursion: number | boolean;
    probability: number;
    useProbability: boolean;
    depth: number;
    outletName: string;
    group: string;
    groupOverride: boolean;
    groupWeight: number;
    useInsertionOrder: boolean;
    advancedScript: boolean;
    scanDepth: number | null;
    caseSensitive: boolean | null;
    matchWholeWords: boolean | null;
    useGroupScoring: boolean | null;
    automationId: string;
    role: number;
    sticky: number | null;
    cooldown: number | null;
    delay: number | null;
    characterFilter?: CharacterFilterItem[] | Record<string, unknown>;
    triggers: string[];
    displayIndex?: number;
    extensions?: Record<string, unknown>;
    /** Runtime metadata attached during scanning */
    world?: string;
    pcoMoved?: boolean;
    [key: string]: unknown;
}

export interface WorldInfoData {
    name?: string;
    entries: Record<string | number, WorldInfoEntry>;
    extensions?: Record<string, unknown>;
    originalData?: unknown;
    [key: string]: unknown;
}

export interface WorldInfoBookMeta {
    file_id: string;
    name: string;
    extensions?: Record<string, unknown>;
}

export interface WorldInfoGlobalSettings {
    globalSelect: string[];
    depth: number;
    budget: number;
    budgetCap: number;
    recursive: boolean;
    maxRecursionSteps: number;
    caseSensitive: boolean;
    matchWholeWords: boolean;
    useGroupScoring: boolean;
    includeNames: boolean;
    characterStrategy: number;
    minActivations: number;
    minActivationsDepthMax: number;
}

export type SentReason = 'keyword' | 'constant' | 'sticky' | 'decorator' | 'forced';

export interface SentLorebookEntry {
    world: string;
    uid: number;
    title: string;
    reason: SentReason;
    viaRecursion: boolean;
    keys: string[];
    secondaryKeys: string[];
    content: string;
    position: number;
    depth: number | null;
    role: number | null;
    outlet: string | null;
    inPrompt?: boolean;
}

export interface WorldInfoScanResult {
    worldInfoBefore: string;
    worldInfoAfter: string;
    worldInfoDepth: Array<{ content: string; depth: number; role: 'system' | 'user' | 'assistant' }>;
    anBefore: string[];
    anAfter: string[];
    emTop: string[];
    emBottom: string[];
    outletEntries: Record<string, string[]>;
    sentEntries: SentLorebookEntry[];
    activatedEntries: WorldInfoEntry[];
    updatedTimedEffects?: Record<string, Record<string, TimedEffectRecord>>;
}

interface TimedEffectRecord {
    hash: number;
    start: number;
    end: number;
    protected: boolean;
}

export const DEFAULT_WI_DEPTH = 4;
export const DEFAULT_WI_WEIGHT = 100;

export function createDefaultEntry(uid: number): WorldInfoEntry {
    return {
        uid,
        key: [],
        keysecondary: [],
        comment: '',
        content: '',
        constant: false,
        vectorized: false,
        selective: true,
        selectiveLogic: world_info_logic.AND_ANY,
        addMemo: true,
        order: 100,
        position: world_info_position.before,
        disable: false,
        ignoreBudget: false,
        excludeRecursion: false,
        preventRecursion: false,
        matchPersonaDescription: false,
        matchCharacterDescription: false,
        matchCharacterPersonality: false,
        matchCharacterDepthPrompt: false,
        matchScenario: false,
        matchCreatorNotes: false,
        delayUntilRecursion: 0,
        probability: 100,
        useProbability: true,
        depth: DEFAULT_WI_DEPTH,
        outletName: '',
        group: '',
        groupOverride: false,
        groupWeight: DEFAULT_WI_WEIGHT,
        useInsertionOrder: false,
        advancedScript: false,
        scanDepth: null,
        caseSensitive: null,
        matchWholeWords: null,
        useGroupScoring: null,
        automationId: '',
        role: 0,
        sticky: null,
        cooldown: null,
        delay: null,
        characterFilter: [],
        triggers: [],
        displayIndex: uid,
    };
}

export function getFreeWorldEntryUid(data: WorldInfoData): number {
    const entries = data?.entries ?? {};
    const used = new Set<number>(
        Object.values(entries)
            .map((e) => Number(e?.uid))
            .filter((n) => Number.isInteger(n) && n >= 0),
    );
    let uid = 0;
    while (used.has(uid)) uid += 1;
    return uid;
}

/* ---------- Regex & String Utilities ---------- */

export function escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseRegexFromString(input: string): RegExp | null {
    if (!input || typeof input !== 'string') return null;
    const match = input.match(/^\/([\w\W]+?)\/([gimsuy]*)$/);
    if (!match) return null;
    try {
        return new RegExp(match[1], match[2]);
    } catch {
        return null;
    }
}

export function getStringHash(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        hash = (hash << 5) - hash + str.charCodeAt(i);
        hash |= 0;
    }
    return hash;
}

/* ---------- 1.20.1 Character / Tag / Persona Filter ---------- */

export function migrateCharacterFilter(entry: WorldInfoEntry): CharacterFilterItem[] {
    const raw = entry.characterFilter;
    if (raw && !Array.isArray(raw) && typeof raw === 'object') {
        const old = raw as { isExclude?: boolean; names?: string[]; tags?: string[] };
        const migrated: CharacterFilterItem[] = [];
        const names = Array.isArray(old.names) ? old.names : [];
        const tags = Array.isArray(old.tags) ? old.tags : [];

        if (old.isExclude) {
            for (const name of names) {
                migrated.push({ type: CHARACTER_FILTER_TYPES.CHARACTER, name, state: CHARACTER_FILTER_STATES.EXCLUDED });
            }
            for (const tag of tags) {
                migrated.push({ type: CHARACTER_FILTER_TYPES.TAG, name: tag, state: CHARACTER_FILTER_STATES.EXCLUDED });
            }
        } else if (names.length > 0 && tags.length > 0) {
            for (const name of names) {
                migrated.push({ type: CHARACTER_FILTER_TYPES.CHARACTER, name, state: CHARACTER_FILTER_STATES.ONE_OF });
            }
            for (const tag of tags) {
                migrated.push({ type: CHARACTER_FILTER_TYPES.TAG, name: tag, state: CHARACTER_FILTER_STATES.REQUIRED });
            }
        } else {
            for (const name of names) {
                migrated.push({ type: CHARACTER_FILTER_TYPES.CHARACTER, name, state: CHARACTER_FILTER_STATES.ONE_OF });
            }
            for (const tag of tags) {
                migrated.push({ type: CHARACTER_FILTER_TYPES.TAG, name: tag, state: CHARACTER_FILTER_STATES.ONE_OF });
            }
        }
        entry.characterFilter = migrated;
        return migrated;
    }

    if (!Array.isArray(raw)) {
        entry.characterFilter = [];
        return [];
    }

    const validStates = new Set<string>(Object.values(CHARACTER_FILTER_STATES));
    const normalized: CharacterFilterItem[] = (raw as unknown[])
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => {
            const state =
                typeof item.state === 'string' && validStates.has(item.state)
                    ? (item.state as CharacterFilterState)
                    : item.exclude
                        ? CHARACTER_FILTER_STATES.EXCLUDED
                        : CHARACTER_FILTER_STATES.ONE_OF;
            const type =
                item.type === CHARACTER_FILTER_TYPES.TAG || item.type === CHARACTER_FILTER_TYPES.PERSONA
                    ? item.type
                    : CHARACTER_FILTER_TYPES.CHARACTER;
            return { type, name: String(item.name ?? ''), state };
        })
        .filter((item) => item.name.length > 0);

    entry.characterFilter = normalized;
    return normalized;
}

export function evaluateCharacterFilter(
    filter: CharacterFilterItem[],
    current: { character?: string; tags?: string[]; persona?: string } = {},
): { pass: boolean; reason: string } {
    if (!Array.isArray(filter) || filter.length === 0) {
        return { pass: true, reason: '' };
    }
    const charName = current.character ?? '';
    const tags = current.tags ?? [];
    const persona = current.persona ?? '';

    const matchesItem = (item: CharacterFilterItem): boolean => {
        switch (item.type) {
            case CHARACTER_FILTER_TYPES.CHARACTER:
                return Boolean(charName) && item.name === charName;
            case CHARACTER_FILTER_TYPES.TAG:
                return tags.includes(item.name);
            case CHARACTER_FILTER_TYPES.PERSONA:
                return Boolean(persona) && item.name === persona;
            default:
                return false;
        }
    };

    const excluded = filter.filter((i) => i.state === CHARACTER_FILTER_STATES.EXCLUDED);
    if (excluded.some(matchesItem)) return { pass: false, reason: 'excluded item matched' };

    const required = filter.filter((i) => i.state === CHARACTER_FILTER_STATES.REQUIRED);
    if (!required.every(matchesItem)) return { pass: false, reason: 'required item not matched' };

    const oneOf = filter.filter((i) => i.state === CHARACTER_FILTER_STATES.ONE_OF);
    if (oneOf.length > 0 && !oneOf.some(matchesItem)) return { pass: false, reason: 'no oneOf item matched' };

    return { pass: true, reason: '' };
}

/* ---------- Lorebook Format Converters ---------- */

function toStringArray(value: unknown): string[] {
    if (Array.isArray(value)) return value.map((x) => String(x).trim()).filter(Boolean);
    if (typeof value === 'string' && value.trim()) {
        return value
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean);
    }
    return [];
}

function toFiniteNumber(value: unknown, fallback: number): number {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

export function convertAgnaiMemoryBook(inputObj: { entries: Array<Record<string, unknown>> }): WorldInfoData {
    const entries: Record<number, WorldInfoEntry> = {};
    inputObj.entries.forEach((entry, index) => {
        entries[index] = {
            ...createDefaultEntry(index),
            key: toStringArray(entry.keywords),
            comment: String(entry.name ?? ''),
            content: String(entry.entry ?? ''),
            selective: false,
            order: toFiniteNumber(entry.weight, 100),
            disable: entry.enabled === false,
            addMemo: Boolean(entry.name),
            displayIndex: index,
        };
    });
    return { entries };
}

export function convertRisuLorebook(inputObj: { data: Array<Record<string, unknown>> }): WorldInfoData {
    const entries: Record<number, WorldInfoEntry> = {};
    inputObj.data.forEach((entry, index) => {
        entries[index] = {
            ...createDefaultEntry(index),
            key: toStringArray(entry.key),
            keysecondary: toStringArray(entry.secondkey),
            comment: String(entry.comment ?? ''),
            content: String(entry.content ?? ''),
            constant: Boolean(entry.alwaysActive),
            selective: Boolean(entry.selective),
            order: toFiniteNumber(entry.insertorder, 100),
            position: world_info_position.before,
            probability: toFiniteNumber(entry.activationPercent, 100),
            useProbability: entry.activationPercent !== undefined ? Boolean(entry.activationPercent) : true,
            displayIndex: index,
        };
    });
    return { entries };
}

export function convertNovelLorebook(inputObj: { entries: Array<Record<string, unknown>> }): WorldInfoData {
    const entries: Record<number, WorldInfoEntry> = {};
    inputObj.entries.forEach((entry, index) => {
        const displayName = String(entry.displayName ?? '');
        const ctxCfg = (entry.contextConfig as { budgetPriority?: number } | undefined) ?? {};
        entries[index] = {
            ...createDefaultEntry(index),
            key: toStringArray(entry.keys),
            comment: displayName,
            content: String(entry.text ?? ''),
            selective: false,
            order: toFiniteNumber(ctxCfg.budgetPriority, 0),
            disable: entry.enabled === false,
            addMemo: displayName.trim().length > 0,
            displayIndex: index,
        };
    });
    return { entries };
}

export function convertCharacterBook(characterBook: { entries?: Array<Record<string, unknown>> }): WorldInfoData {
    const entries: Record<number, WorldInfoEntry> = {};
    const list = Array.isArray(characterBook?.entries) ? characterBook.entries : [];
    list.forEach((entry, index) => {
        const uid = typeof entry.id === 'number' && Number.isInteger(entry.id) ? entry.id : index;
        const ext = (entry.extensions && typeof entry.extensions === 'object'
            ? entry.extensions
            : {}) as Record<string, unknown>;
        entries[uid] = {
            ...createDefaultEntry(uid),
            key: toStringArray(entry.keys),
            keysecondary: toStringArray(entry.secondary_keys),
            comment: String(entry.comment ?? ''),
            content: String(entry.content ?? ''),
            constant: Boolean(entry.constant),
            selective: Boolean(entry.selective),
            order: toFiniteNumber(entry.insertion_order, 100),
            position:
                typeof ext.position === 'number'
                    ? ext.position
                    : entry.position === 'before_char'
                        ? world_info_position.before
                        : world_info_position.after,
            excludeRecursion: Boolean(ext.exclude_recursion),
            preventRecursion: Boolean(ext.prevent_recursion),
            delayUntilRecursion: (ext.delay_until_recursion as number | boolean) ?? 0,
            disable: entry.enabled === false,
            addMemo: Boolean(entry.comment),
            displayIndex: toFiniteNumber(ext.display_index, index),
            probability: toFiniteNumber(ext.probability, 100),
            useProbability: ext.useProbability !== undefined ? Boolean(ext.useProbability) : true,
            depth: toFiniteNumber(ext.depth, DEFAULT_WI_DEPTH),
            selectiveLogic: toFiniteNumber(ext.selectiveLogic, world_info_logic.AND_ANY),
            outletName: String(ext.outlet_name ?? ''),
            group: String(ext.group ?? ''),
            groupOverride: Boolean(ext.group_override),
            groupWeight: toFiniteNumber(ext.group_weight, DEFAULT_WI_WEIGHT),
            useInsertionOrder: Boolean(ext.use_insertion_order),
            advancedScript: Boolean(ext.advanced_script),
            scanDepth: ext.scan_depth != null ? toFiniteNumber(ext.scan_depth, 2) : null,
            caseSensitive: ext.case_sensitive != null ? Boolean(ext.case_sensitive) : null,
            matchWholeWords: ext.match_whole_words != null ? Boolean(ext.match_whole_words) : null,
            useGroupScoring: ext.use_group_scoring != null ? Boolean(ext.use_group_scoring) : null,
            automationId: String(ext.automation_id ?? ''),
            role: toFiniteNumber(ext.role, 0),
            vectorized: Boolean(ext.vectorized),
            sticky: ext.sticky != null ? toFiniteNumber(ext.sticky, 0) : null,
            cooldown: ext.cooldown != null ? toFiniteNumber(ext.cooldown, 0) : null,
            delay: ext.delay != null ? toFiniteNumber(ext.delay, 0) : null,
            matchPersonaDescription: Boolean(ext.match_persona_description),
            matchCharacterDescription: Boolean(ext.match_character_description),
            matchCharacterPersonality: Boolean(ext.match_character_personality),
            matchCharacterDepthPrompt: Boolean(ext.match_character_depth_prompt),
            matchScenario: Boolean(ext.match_scenario),
            matchCreatorNotes: Boolean(ext.match_creator_notes),
            triggers: Array.isArray(ext.triggers) ? ext.triggers.map(String) : [],
            ignoreBudget: Boolean(ext.ignore_budget),
            extensions: ext,
        };
    });
    return { entries, originalData: characterBook };
}

export function convertJanitorScript(input: unknown): WorldInfoData {
    const rawList = Array.isArray(input)
        ? input
        : input && typeof input === 'object' && Array.isArray((input as { entries?: unknown[] }).entries)
            ? (input as { entries: unknown[] }).entries
            : [];
    const entries: Record<number, WorldInfoEntry> = {};

    rawList.forEach((raw, index) => {
        if (!raw || typeof raw !== 'object') return;
        const entry = raw as Record<string, unknown>;
        const uid = typeof entry.id === 'number' && Number.isInteger(entry.id) ? entry.id : index;
        const ext = (entry.extensions && typeof entry.extensions === 'object'
            ? entry.extensions
            : {}) as Record<string, unknown>;
        const priority = Number(entry.priority);
        const insertionOrder = Number(entry.insertion_order);
        const order = Number.isFinite(priority)
            ? Math.max(0, 1000 - (priority - 1) * 10)
            : Number.isFinite(insertionOrder)
                ? insertionOrder
                : toFiniteNumber(entry.order, 100);
        const minMessages = toFiniteNumber(entry.minMessages ?? entry.min_messages ?? ext.min_messages, 0);

        entries[uid] = {
            ...createDefaultEntry(uid),
            key: toStringArray(entry.keys ?? entry.key),
            keysecondary: toStringArray(entry.secondary_keys ?? entry.keysecondary),
            comment: String(entry.comment || entry.name || ''),
            content: String(entry.content ?? ''),
            constant: Boolean(entry.constant) || entry.activationMode === 'constant',
            vectorized: entry.activationMode === 'vectorized',
            selective: entry.selective !== undefined ? Boolean(entry.selective) : true,
            selectiveLogic: toFiniteNumber(
                entry.selectiveLogic ?? entry.selective_logic ?? ext.selectiveLogic,
                world_info_logic.AND_ANY,
            ),
            disable: entry.enabled === false,
            addMemo: Boolean(entry.comment || entry.name),
            displayIndex: index,
            order,
            probability: Math.min(100, Math.max(0, toFiniteNumber(entry.probability, 100))),
            useProbability:
                entry.useProbability !== undefined
                    ? Boolean(entry.useProbability)
                    : entry.use_probability !== undefined
                        ? Boolean(entry.use_probability)
                        : ext.useProbability !== undefined
                            ? Boolean(ext.useProbability)
                            : true,
            delay: minMessages > 0 ? minMessages : ext.delay != null ? toFiniteNumber(ext.delay, 0) : null,
            group: String(entry.inclusionGroupRaw ?? entry.group ?? ext.group ?? ''),
            groupWeight: Math.max(
                0,
                toFiniteNumber(entry.groupWeight ?? entry.group_weight ?? ext.group_weight, DEFAULT_WI_WEIGHT),
            ),
            groupOverride: Boolean(entry.prioritizeInclusion ?? entry.prioritize_inclusion ?? ext.group_override),
            useInsertionOrder: Boolean(entry.useInsertionOrder ?? entry.use_insertion_order ?? ext.use_insertion_order),
            useGroupScoring:
                entry.prioritizeByMatchedKeys != null
                    ? Boolean(entry.prioritizeByMatchedKeys)
                    : entry.use_group_scoring != null
                        ? Boolean(entry.use_group_scoring)
                        : ext.use_group_scoring != null
                            ? Boolean(ext.use_group_scoring)
                            : null,
            caseSensitive:
                entry.caseSensitive != null
                    ? Boolean(entry.caseSensitive)
                    : ext.case_sensitive != null
                        ? Boolean(ext.case_sensitive)
                        : null,
            matchWholeWords:
                entry.matchWholeWords != null
                    ? Boolean(entry.matchWholeWords)
                    : ext.match_whole_words != null
                        ? Boolean(ext.match_whole_words)
                        : null,
            scanDepth:
                entry.scanDepth != null
                    ? toFiniteNumber(entry.scanDepth, 2)
                    : entry.depth != null
                        ? toFiniteNumber(entry.depth, 2)
                        : ext.scan_depth != null
                            ? toFiniteNumber(ext.scan_depth, 2)
                            : null,
            advancedScript: Boolean(entry.advancedScript ?? ext.advanced_script),
            extensions: ext,
        };
    });

    return { entries };
}

/**
 * Auto-detects format (Native ST, NovelAI, RisuAI, Agnai, JanitorAI/array) and converts to ST WorldInfoData.
 */
export function detectAndConvertLorebook(raw: unknown): WorldInfoData | null {
    if (!raw || typeof raw !== 'object') return null;

    // Bare array of entries (JanitorAI or pasted ST array)
    if (Array.isArray(raw)) {
        return convertJanitorScript(raw);
    }

    const obj = raw as Record<string, unknown>;

    // RisuAI lorebook: { type: 'risu', data: [...] }
    if (obj.type === 'risu' && Array.isArray(obj.data)) {
        return convertRisuLorebook({ data: obj.data as Array<Record<string, unknown>> });
    }

    // NovelAI lorebook: { lorebookVersion: ..., entries: [{ text, keys, ... }] }
    if ('lorebookVersion' in obj && Array.isArray(obj.entries)) {
        return convertNovelLorebook({ entries: obj.entries as Array<Record<string, unknown>> });
    }

    // Agnai memory book: { entries: [{ keywords, entry, ... }] }
    if (
        Array.isArray(obj.entries) &&
        obj.entries.length > 0 &&
        typeof (obj.entries[0] as Record<string, unknown>)?.entry === 'string' &&
        Array.isArray((obj.entries[0] as Record<string, unknown>)?.keywords)
    ) {
        return convertAgnaiMemoryBook({ entries: obj.entries as Array<Record<string, unknown>> });
    }

    // JanitorAI / Character Book array entries
    if (Array.isArray(obj.entries)) {
        return convertJanitorScript(obj);
    }

    // Native SillyTavern `{ entries: { "0": {...}, ... } }`
    if (obj.entries && typeof obj.entries === 'object') {
        return obj as WorldInfoData;
    }

    return null;
}

/* ---------- Activation Scan Engine ---------- */

export interface ScanWorldInfoParams {
    books: {
        global: Array<{ name: string; data: WorldInfoData }>;
        character: Array<{ name: string; data: WorldInfoData }>;
        persona: Array<{ name: string; data: WorldInfoData }>;
        chat: Array<{ name: string; data: WorldInfoData }>;
    };
    settings: WorldInfoGlobalSettings;
    messages: ChatMessage[];
    metadata: ChatMetadataMap;
    character: CharacterSummary | null;
    characterTags: string[];
    personaAvatar: string;
    personaDescription: string;
    trigger: string;
    maxContext: number;
    isDryRun: boolean;
}

function matchSingleKey(haystack: string, rawKey: string, caseSensitive: boolean, matchWholeWords: boolean): boolean {
    const trimmed = substituteParams(rawKey).trim();
    if (!trimmed) return false;
    const regex = parseRegexFromString(trimmed);
    if (regex) {
        return regex.test(haystack);
    }
    const h = caseSensitive ? haystack : haystack.toLowerCase();
    const n = caseSensitive ? trimmed : trimmed.toLowerCase();
    if (matchWholeWords) {
        if (n.split(/\s+/).length > 1) {
            return h.includes(n);
        }
        return new RegExp(`(?:^|\\W)(${escapeRegex(n)})(?:$|\\W)`).test(h);
    }
    return h.includes(n);
}

function extractDecorators(content: string): { decorators: string[]; cleanContent: string } {
    const decorators: string[] = [];
    const lines = content.split('\n');
    const kept: string[] = [];
    for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed === '@@activate' || trimmed === '@@dont_activate') {
            decorators.push(trimmed);
        } else {
            kept.push(line);
        }
    }
    return { decorators, cleanContent: kept.join('\n') };
}

function roleNumToRole(roleNum: number | null | undefined): 'system' | 'user' | 'assistant' {
    if (roleNum === 1) return 'user';
    if (roleNum === 2) return 'assistant';
    return 'system';
}

export async function scanWorldInfo(params: ScanWorldInfoParams): Promise<WorldInfoScanResult> {
    const {
        books,
        settings,
        messages,
        metadata,
        character,
        characterTags,
        personaAvatar,
        personaDescription,
        trigger,
        maxContext,
        isDryRun,
    } = params;

    const flattenBook = (list: Array<{ name: string; data: WorldInfoData }>): WorldInfoEntry[] => {
        const out: WorldInfoEntry[] = [];
        for (const book of list) {
            const entriesObj = book.data?.entries ?? {};
            for (const rawEntry of Object.values(entriesObj)) {
                if (!rawEntry || typeof rawEntry !== 'object') continue;
                const copy: WorldInfoEntry = { ...createDefaultEntry(Number(rawEntry.uid ?? 0)), ...rawEntry, world: book.name };
                migrateCharacterFilter(copy);
                out.push(copy);
            }
        }
        return out;
    };

    const globalLore = flattenBook(books.global);
    const characterLore = flattenBook(books.character);
    const personaLore = flattenBook(books.persona);
    const chatLore = flattenBook(books.chat);

    await eventSource.emit(event_types.WORLDINFO_ENTRIES_LOADED, {
        globalLore,
        characterLore,
        chatLore,
        personaLore,
    });

    const sortByOrderDesc = (a: WorldInfoEntry, b: WorldInfoEntry) => (Number(b.order) || 0) - (Number(a.order) || 0);

    let orderedEntries: WorldInfoEntry[];
    if (settings.characterStrategy === world_info_insertion_strategy.character_first) {
        orderedEntries = [
            ...chatLore.sort(sortByOrderDesc),
            ...personaLore.sort(sortByOrderDesc),
            ...characterLore.sort(sortByOrderDesc),
            ...globalLore.sort(sortByOrderDesc),
        ];
    } else if (settings.characterStrategy === world_info_insertion_strategy.global_first) {
        orderedEntries = [
            ...globalLore.sort(sortByOrderDesc),
            ...chatLore.sort(sortByOrderDesc),
            ...personaLore.sort(sortByOrderDesc),
            ...characterLore.sort(sortByOrderDesc),
        ];
    } else {
        orderedEntries = [...chatLore, ...personaLore, ...characterLore, ...globalLore].sort(sortByOrderDesc);
    }

    // Prepare visible chat messages for scanning
    const visibleMessages = messages.filter((m) => !m.is_system);
    const chatLength = visibleMessages.length;
    const messageLines = visibleMessages.map((m) =>
        settings.includeNames && m.name ? `${m.name}: ${m.mes ?? ''}` : String(m.mes ?? ''),
    );

    const charFileName = character?.avatar ? character.avatar.replace(/\.[^.]+$/, '') : '';
    const charData = character?.data;
    const globalScanFields = {
        personaDescription: personaDescription || '',
        characterDescription: charData?.description ?? character?.description ?? '',
        characterPersonality: charData?.personality ?? character?.personality ?? '',
        characterDepthPrompt: charData?.extensions?.depth_prompt?.prompt ?? '',
        scenario: metadata.scenario || charData?.scenario || character?.scenario || '',
        creatorNotes: charData?.creator_notes ?? character?.creatorcomment ?? '',
    };

    // Timed effects persisted per chat (skipped from mutation on dry run!)
    const timedRoot: Record<string, Record<string, TimedEffectRecord>> = structuredClone(
        (metadata.timedWorldInfo as Record<string, Record<string, TimedEffectRecord>> | undefined) ?? {
            sticky: {},
            cooldown: {},
        },
    );
    if (!timedRoot.sticky) timedRoot.sticky = {};
    if (!timedRoot.cooldown) timedRoot.cooldown = {};

    const entryHashOf = (e: WorldInfoEntry) =>
        getStringHash(`${e.world ?? ''}.${e.uid}.${e.comment ?? ''}.${e.content ?? ''}`);
    const entryKeyOf = (e: WorldInfoEntry) => `${e.world ?? ''}.${e.uid}`;

    const isEffectActive = (kind: 'sticky' | 'cooldown', entry: WorldInfoEntry): boolean => {
        const key = entryKeyOf(entry);
        const rec = timedRoot[kind]?.[key];
        if (!rec) return false;
        if (rec.end <= chatLength) {
            delete timedRoot[kind][key];
            return false;
        }
        return true;
    };

    // Budget calculation
    const pctBudget = Math.floor((maxContext * Math.max(0, settings.budget)) / 100);
    const tokenBudget = settings.budgetCap > 0 ? Math.min(pctBudget, settings.budgetCap) : pctBudget;

    const activatedMap = new Map<string, WorldInfoEntry>();
    const metaByKey = new Map<
        string,
        { reason: SentReason; viaRecursion: boolean; matchedKeys: string[]; matchedSecondary: string[]; score: number }
    >();

    // Allow extensions to force-activate entries
    const forcedEntries: WorldInfoEntry[] = [];
    await eventSource.emit(event_types.WORLDINFO_FORCE_ACTIVATE, {
        entries: orderedEntries,
        activated: forcedEntries,
        isDryRun,
    });
    const forcedSet = new Set(forcedEntries.map(entryKeyOf));

    const maxSteps = settings.recursive ? Math.max(1, settings.maxRecursionSteps || 5) : 1;
    let recurseBuffer = '';
    let usedTokens = 0;

    for (let step = 0; step < maxSteps; step++) {
        const isRecursion = step > 0;
        const stepCandidates: Array<{
            entry: WorldInfoEntry;
            key: string;
            reason: SentReason;
            matchedKeys: string[];
            matchedSecondary: string[];
            score: number;
        }> = [];

        for (const entry of orderedEntries) {
            const key = entryKeyOf(entry);
            if (activatedMap.has(key)) continue;
            if (entry.disable) continue;
            if (entry.advancedScript) continue; // Standalone JS scripts run via scripts-engine

            // Trigger type filter
            if (Array.isArray(entry.triggers) && entry.triggers.length > 0 && !entry.triggers.includes(trigger)) {
                continue;
            }

            // 1.20.1 Character / Tag / Persona filter
            const cf = Array.isArray(entry.characterFilter) ? entry.characterFilter : [];
            if (cf.length > 0) {
                const filterRes = evaluateCharacterFilter(cf, {
                    character: charFileName,
                    tags: characterTags,
                    persona: personaAvatar,
                });
                if (!filterRes.pass) continue;
            }

            // Delay & Cooldown filters
            if (typeof entry.delay === 'number' && entry.delay > 0 && chatLength < entry.delay) {
                continue;
            }
            if (isEffectActive('cooldown', entry)) {
                continue;
            }

            // Recursion flags
            if (isRecursion && entry.excludeRecursion) continue;
            const delayRecLevel =
                typeof entry.delayUntilRecursion === 'number'
                    ? entry.delayUntilRecursion
                    : entry.delayUntilRecursion
                        ? 1
                        : 0;
            if (!isRecursion && delayRecLevel > 0) continue;
            if (isRecursion && delayRecLevel > step) continue;

            // Decorators
            const { decorators } = extractDecorators(entry.content ?? '');
            if (decorators.includes('@@dont_activate')) continue;

            // Activation reason check
            let reason: SentReason | null = null;
            let matchedKeys: string[] = [];
            let matchedSecondary: string[] = [];

            if (forcedSet.has(key)) {
                reason = 'forced';
            } else if (decorators.includes('@@activate')) {
                reason = 'decorator';
            } else if (isEffectActive('sticky', entry)) {
                reason = 'sticky';
            } else if (entry.constant) {
                reason = 'constant';
            } else if (Array.isArray(entry.key) && entry.key.length > 0) {
                const depth = entry.scanDepth != null ? Math.max(0, entry.scanDepth) : Math.max(0, settings.depth);
                const caseSens = entry.caseSensitive != null ? entry.caseSensitive : settings.caseSensitive;
                const wholeWords = entry.matchWholeWords != null ? entry.matchWholeWords : settings.matchWholeWords;

                const parts: string[] = [];
                if (!isRecursion) {
                    if (depth > 0) parts.push(...messageLines.slice(-depth));
                    if (entry.matchPersonaDescription) parts.push(globalScanFields.personaDescription);
                    if (entry.matchCharacterDescription) parts.push(globalScanFields.characterDescription);
                    if (entry.matchCharacterPersonality) parts.push(globalScanFields.characterPersonality);
                    if (entry.matchCharacterDepthPrompt) parts.push(globalScanFields.characterDepthPrompt);
                    if (entry.matchScenario) parts.push(globalScanFields.scenario);
                    if (entry.matchCreatorNotes) parts.push(globalScanFields.creatorNotes);
                } else if (recurseBuffer) {
                    parts.push(recurseBuffer);
                }

                const haystack = parts.filter(Boolean).join('\n');
                if (haystack) {
                    matchedKeys = entry.key.filter((k) => matchSingleKey(haystack, k, caseSens, wholeWords));
                    if (matchedKeys.length > 0) {
                        let secondaryOk = true;
                        const secKeys = Array.isArray(entry.keysecondary) ? entry.keysecondary.filter(Boolean) : [];
                        if (entry.selective && secKeys.length > 0) {
                            const secMatches = secKeys.filter((k) => matchSingleKey(haystack, k, caseSens, wholeWords));
                            const any = secMatches.length > 0;
                            const all = secMatches.length === secKeys.length;
                            switch (Number(entry.selectiveLogic)) {
                                case world_info_logic.AND_ANY:
                                    secondaryOk = any;
                                    matchedSecondary = secMatches;
                                    break;
                                case world_info_logic.AND_ALL:
                                    secondaryOk = all;
                                    matchedSecondary = secMatches;
                                    break;
                                case world_info_logic.NOT_ANY:
                                    secondaryOk = !any;
                                    break;
                                case world_info_logic.NOT_ALL:
                                    secondaryOk = !all;
                                    break;
                                default:
                                    secondaryOk = any;
                                    matchedSecondary = secMatches;
                            }
                        }
                        if (secondaryOk) {
                            reason = 'keyword';
                        }
                    }
                }
            }

            if (!reason) continue;
            stepCandidates.push({
                entry,
                key,
                reason,
                matchedKeys,
                matchedSecondary,
                score: matchedKeys.length + matchedSecondary.length,
            });
        }

        if (stepCandidates.length === 0) break;

        // Inclusion group resolution (runs BEFORE probability roll & token budget!)
        const grouped = new Map<string, typeof stepCandidates>();
        for (const cand of stepCandidates) {
            const labels = String(cand.entry.group ?? '')
                .split(/,\s*/)
                .map((s) => s.trim())
                .filter(Boolean);
            for (const label of labels) {
                const list = grouped.get(label) ?? [];
                list.push(cand);
                grouped.set(label, list);
            }
        }

        const removed = new Set<string>();
        const byOrderDesc = (a: (typeof stepCandidates)[number], b: (typeof stepCandidates)[number]) =>
            (Number(b.entry.order) || 0) - (Number(a.entry.order) || 0);

        for (const members of grouped.values()) {
            const active = members.filter((m) => !removed.has(m.key));
            if (active.length <= 1) continue;

            let pool = active;
            const useScoring = pool.some((m) =>
                m.entry.useGroupScoring != null ? m.entry.useGroupScoring : settings.useGroupScoring,
            );
            if (useScoring) {
                const maxScore = Math.max(...pool.map((m) => m.score));
                pool = pool.filter((m) => {
                    const scored = m.entry.useGroupScoring != null ? m.entry.useGroupScoring : settings.useGroupScoring;
                    return !scored || m.score === maxScore;
                });
            }

            const prios = pool.filter((m) => m.entry.groupOverride).sort(byOrderDesc);
            let winner: (typeof stepCandidates)[number];
            if (prios.length > 0) {
                winner = prios[0];
            } else if (pool.some((m) => m.entry.useInsertionOrder)) {
                winner = [...pool].sort(byOrderDesc)[0];
            } else {
                const weightOf = (m: (typeof stepCandidates)[number]) => Math.max(0, Number(m.entry.groupWeight) || 0);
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

            for (const m of active) {
                if (m.key !== winner.key) removed.add(m.key);
            }
        }

        const newlyAddedRecurse: string[] = [];
        for (const cand of stepCandidates) {
            if (removed.has(cand.key)) continue;

            // Probability roll (sticky entries skip re-roll)
            if (
                cand.reason !== 'sticky' &&
                cand.entry.useProbability !== false &&
                cand.entry.probability < 100 &&
                Math.random() * 100 > cand.entry.probability
            ) {
                continue;
            }

            const { cleanContent } = extractDecorators(cand.entry.content ?? '');
            const resolvedContent = substituteParams(cleanContent).trim();
            if (!resolvedContent) continue;

            const cost = estimateTokens(resolvedContent);
            if (!cand.entry.ignoreBudget && tokenBudget > 0 && usedTokens + cost > tokenBudget) {
                continue;
            }

            usedTokens += cost;
            activatedMap.set(cand.key, { ...cand.entry, content: resolvedContent });
            metaByKey.set(cand.key, {
                reason: cand.reason,
                viaRecursion: isRecursion,
                matchedKeys: cand.matchedKeys,
                matchedSecondary: cand.matchedSecondary,
                score: cand.score,
            });

            if (!cand.entry.preventRecursion) {
                newlyAddedRecurse.push(resolvedContent);
            }

            // Record timed effects on real generations
            if (!isDryRun) {
                if (typeof cand.entry.sticky === 'number' && cand.entry.sticky > 0 && !isEffectActive('sticky', cand.entry)) {
                    timedRoot.sticky[cand.key] = {
                        hash: entryHashOf(cand.entry),
                        start: chatLength,
                        end: chatLength + cand.entry.sticky,
                        protected: true,
                    };
                }
                if (typeof cand.entry.cooldown === 'number' && cand.entry.cooldown > 0) {
                    timedRoot.cooldown[cand.key] = {
                        hash: entryHashOf(cand.entry),
                        start: chatLength,
                        end: chatLength + cand.entry.cooldown,
                        protected: true,
                    };
                }
            }
        }

        if (!settings.recursive || newlyAddedRecurse.length === 0) break;
        recurseBuffer = newlyAddedRecurse.join('\n');
    }

    // Emit WORLDINFO_SCAN_DONE so Prompt Cache Optimizer can relocate non-constant before/after entries to @D!
    await eventSource.emit(event_types.WORLDINFO_SCAN_DONE, {
        activated: { entries: activatedMap },
        isDryRun,
    });

    const finalEntries = Array.from(activatedMap.values());
    await eventSource.emit(event_types.WORLD_INFO_ACTIVATED, finalEntries);

    // Partition final entries into their prompt slots
    const beforeParts: string[] = [];
    const afterParts: string[] = [];
    const depthParts: Array<{ content: string; depth: number; role: 'system' | 'user' | 'assistant' }> = [];
    const anBefore: string[] = [];
    const anAfter: string[] = [];
    const emTop: string[] = [];
    const emBottom: string[] = [];
    const outletEntries: Record<string, string[]> = {};
    const sentEntries: SentLorebookEntry[] = [];

    for (const [key, entry] of activatedMap.entries()) {
        const content = String(entry.content ?? '').trim();
        if (!content) continue;
        const meta = metaByKey.get(key);

        if (entry.position !== world_info_position.outlet || entry.outletName) {
            sentEntries.push({
                world: entry.world ?? '',
                uid: entry.uid,
                title: entry.comment ?? '',
                reason: meta?.reason ?? 'keyword',
                viaRecursion: Boolean(meta?.viaRecursion),
                keys: meta?.matchedKeys ?? [],
                secondaryKeys: meta?.matchedSecondary ?? [],
                content,
                position: entry.position,
                depth: entry.position === world_info_position.atDepth ? (entry.depth ?? DEFAULT_WI_DEPTH) : null,
                role: entry.position === world_info_position.atDepth ? (entry.role ?? 0) : null,
                outlet: entry.position === world_info_position.outlet ? (entry.outletName || null) : null,
            });
        }

        switch (entry.position) {
            case world_info_position.before:
                beforeParts.push(content);
                break;
            case world_info_position.after:
                afterParts.push(content);
                break;
            case world_info_position.ANTop:
                anBefore.push(content);
                break;
            case world_info_position.ANBottom:
                anAfter.push(content);
                break;
            case world_info_position.EMTop:
                emTop.push(content);
                break;
            case world_info_position.EMBottom:
                emBottom.push(content);
                break;
            case world_info_position.atDepth:
                depthParts.push({
                    content,
                    depth: typeof entry.depth === 'number' ? entry.depth : DEFAULT_WI_DEPTH,
                    role: roleNumToRole(entry.role),
                });
                break;
            case world_info_position.outlet:
                if (entry.outletName) {
                    const list = outletEntries[entry.outletName] ?? [];
                    list.push(content);
                    outletEntries[entry.outletName] = list;
                }
                break;
            default:
                beforeParts.push(content);
                break;
        }
    }

    return {
        worldInfoBefore: beforeParts.join('\n'),
        worldInfoAfter: afterParts.join('\n'),
        worldInfoDepth: depthParts,
        anBefore,
        anAfter,
        emTop,
        emBottom,
        outletEntries,
        sentEntries,
        activatedEntries: finalEntries,
        updatedTimedEffects: isDryRun ? undefined : timedRoot,
    };
}
