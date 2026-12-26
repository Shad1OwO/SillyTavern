/**
 * Built-in Extension #1: Regex Engine (Global + Character-Scoped).
 *
 * Compatible with SillyTavern's `extension_settings.regex` and character
 * `data.extensions.regex_scripts` formats, with an LRU compiled RegExp cache
 * so hundreds of regex rules stay fast on both displayed text and outgoing prompts.
 */

import type { CharacterSummary } from '@/types/sillytavern';
import { substituteParams } from '@/lib/macros';
import { escapeRegex, parseRegexFromString } from '@/lib/world-info-engine';
import { useSettingsStore } from '@/stores/useSettingsStore';

export const regex_placement = {
    MD_DISPLAY: 0,
    USER_INPUT: 1,
    AI_OUTPUT: 2,
    SLASH_COMMAND: 3,
    WORLD_INFO: 5,
    REASONING: 6,
} as const;

export const substitute_find_regex = {
    NONE: 0,
    RAW: 1,
    ESCAPED: 2,
} as const;

export interface RegexScript {
    id: string;
    scriptName: string;
    findRegex: string;
    replaceString: string;
    trimStrings: string[];
    placement: number[];
    disabled: boolean;
    markdownOnly: boolean;
    promptOnly: boolean;
    runOnEdit: boolean;
    substituteRegex: number;
    minDepth: number | null;
    maxDepth: number | null;
}

const regexCache = new Map<string, RegExp>();
const MAX_REGEX_CACHE = 1000;

function getCachedRegex(pattern: string): RegExp | null {
    if (!pattern) return null;
    const existing = regexCache.get(pattern);
    if (existing) {
        regexCache.delete(pattern);
        regexCache.set(pattern, existing);
        existing.lastIndex = 0;
        return existing;
    }
    const compiled = parseRegexFromString(pattern) ?? (() => {
        try {
            return new RegExp(pattern, 'g');
        } catch {
            return null;
        }
    })();
    if (!compiled) return null;
    if (regexCache.size >= MAX_REGEX_CACHE) {
        const oldest = regexCache.keys().next().value;
        if (oldest !== undefined) regexCache.delete(oldest);
    }
    regexCache.set(pattern, compiled);
    return compiled;
}

export function createDefaultRegexScript(name = 'New Regex Script'): RegexScript {
    const id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `regex-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    return {
        id,
        scriptName: name,
        findRegex: '',
        replaceString: '',
        trimStrings: [],
        placement: [regex_placement.AI_OUTPUT],
        disabled: false,
        markdownOnly: false,
        promptOnly: false,
        runOnEdit: false,
        substituteRegex: substitute_find_regex.NONE,
        minDepth: null,
        maxDepth: null,
    };
}

export function getGlobalRegexScripts(): RegexScript[] {
    const ext = useSettingsStore.getState().extensionSettings;
    const raw = ext.regex;
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is RegexScript => Boolean(item && typeof item === 'object'));
}

export function saveGlobalRegexScripts(scripts: RegexScript[]): void {
    useSettingsStore.getState().updateExtensionSettings({ regex: scripts });
}

export function addGlobalRegexScript(script?: Partial<RegexScript>): RegexScript {
    const next = { ...createDefaultRegexScript(script?.scriptName), ...script };
    const all = [...getGlobalRegexScripts(), next];
    saveGlobalRegexScripts(all);
    return next;
}

export function updateGlobalRegexScript(id: string, patch: Partial<RegexScript>): void {
    const all = getGlobalRegexScripts().map((s) => (s.id === id ? { ...s, ...patch, id } : s));
    saveGlobalRegexScripts(all);
}

export function deleteGlobalRegexScript(id: string): void {
    const all = getGlobalRegexScripts().filter((s) => s.id !== id);
    saveGlobalRegexScripts(all);
}

export function runSingleRegexScript(script: RegexScript, rawString: string): string {
    if (!script || script.disabled || !script.findRegex || !rawString) return rawString;

    let pattern = script.findRegex;
    if (script.substituteRegex === substitute_find_regex.RAW) {
        pattern = substituteParams(pattern);
    } else if (script.substituteRegex === substitute_find_regex.ESCAPED) {
        pattern = escapeRegex(substituteParams(pattern));
    }

    const regex = getCachedRegex(pattern);
    if (!regex) return rawString;

    const trimList = Array.isArray(script.trimStrings)
        ? script.trimStrings.map((t) => substituteParams(String(t))).filter(Boolean)
        : [];

    const replaceTemplate = String(script.replaceString ?? '');
    return rawString.replace(regex, (fullMatch, ...args) => {
        let matchText = fullMatch;
        for (const trim of trimList) {
            matchText = matchText.split(trim).join('');
        }
        let replaced = replaceTemplate.replace(/\{\{match\}\}/gi, matchText);
        // Support $1..$9 capture groups
        replaced = replaced.replace(/\$(\d+)/g, (_m, idxStr: string) => {
            const groupIdx = Number(idxStr) - 1;
            const val = args[groupIdx];
            return typeof val === 'string' ? val : '';
        });
        return substituteParams(replaced);
    });
}

export function applyRegexScripts(
    text: string,
    placement: number,
    options: {
        isMarkdown?: boolean;
        isPrompt?: boolean;
        isEdit?: boolean;
        depth?: number;
        character?: CharacterSummary | null;
    } = {},
): string {
    if (!text) return text;
    const { isMarkdown = false, isPrompt = false, isEdit = false, depth = 0, character = null } = options;

    const globalScripts = getGlobalRegexScripts();
    const charExt = character?.data?.extensions as { regex_scripts?: RegexScript[] } | undefined;
    const scopedScripts = Array.isArray(charExt?.regex_scripts) ? charExt.regex_scripts : [];
    const scripts = [...globalScripts, ...scopedScripts];

    let result = text;
    for (const script of scripts) {
        if (!script || script.disabled || !script.findRegex) continue;
        if (!Array.isArray(script.placement) || !script.placement.includes(placement)) continue;

        if (isEdit && !script.runOnEdit) continue;
        if (script.markdownOnly && !isMarkdown) continue;
        if (script.promptOnly && !isPrompt) continue;
        if (!script.markdownOnly && !script.promptOnly && isMarkdown && isPrompt) {
            // standard applies to both
        }
        if (typeof script.minDepth === 'number' && depth < script.minDepth) continue;
        if (typeof script.maxDepth === 'number' && depth > script.maxDepth) continue;

        result = runSingleRegexScript(script, result);
    }

    return result;
}
