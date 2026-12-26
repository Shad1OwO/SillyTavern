/**
 * SillyTavern Macro Engine (v2 + legacy MacrosParser compatibility) and Variable store helpers.
 * Supports core character/persona/chat/time/random/roll/variable macros plus extension registration.
 */

import type { ChatMessage } from '@/types/sillytavern';
import { useCharacterStore } from '@/stores/useCharacterStore';
import { useChatStore } from '@/stores/useChatStore';
import { usePersonaStore } from '@/stores/usePersonaStore';
import { useSettingsStore } from '@/stores/useSettingsStore';

export type MacroHandler = (env: MacroEvalEnv, ...args: string[]) => string;

export interface MacroDefinition {
    name: string;
    description?: string;
    handler: MacroHandler;
}

export interface MacroEvalEnv {
    user: string;
    char: string;
    persona: string;
    description: string;
    personality: string;
    scenario: string;
    mesExamples: string;
    charPrompt: string;
    charInstruction: string;
    creatorNotes: string;
    model: string;
    group: string;
    groupNotMuted: string;
    messages: ChatMessage[];
    pipe?: string;
    extra?: Record<string, string | (() => string)>;
}

const customMacros = new Map<string, MacroDefinition>();

/* ---------- SillyTavern Local & Global Variables ---------- */

function getLocalVarBag(): Record<string, unknown> {
    const meta = useChatStore.getState().metadata;
    const bag = meta.variables;
    if (bag && typeof bag === 'object' && !Array.isArray(bag)) {
        return bag as Record<string, unknown>;
    }
    return {};
}

function setLocalVarBag(next: Record<string, unknown>): void {
    void useChatStore.getState().updateMetadata({ variables: next });
}

function getGlobalVarBag(): Record<string, unknown> {
    const ext = useSettingsStore.getState().extensionSettings;
    const vars = ext.variables as { global?: Record<string, unknown> } | undefined;
    if (vars?.global && typeof vars.global === 'object') {
        return vars.global;
    }
    return {};
}

function setGlobalVarBag(next: Record<string, unknown>): void {
    const settingsStore = useSettingsStore.getState();
    const ext = { ...settingsStore.extensionSettings };
    const existingVars = (ext.variables && typeof ext.variables === 'object' ? ext.variables : {}) as Record<string, unknown>;
    ext.variables = { ...existingVars, global: next };
    settingsStore.patchRawSettings({ extension_settings: ext });
}

export function getLocalVariable(name: string): string {
    const val = getLocalVarBag()[name];
    return val === undefined || val === null ? '' : String(val);
}

export function setLocalVariable(name: string, value: unknown): void {
    const bag = { ...getLocalVarBag(), [name]: value };
    setLocalVarBag(bag);
}

export function deleteLocalVariable(name: string): void {
    const bag = { ...getLocalVarBag() };
    delete bag[name];
    setLocalVarBag(bag);
}

export function addLocalVariable(name: string, increment: string): string {
    const cur = getLocalVarBag()[name];
    const numCur = Number(cur);
    const numInc = Number(increment);
    const next = !Number.isNaN(numCur) && !Number.isNaN(numInc) && cur !== '' && increment !== ''
        ? numCur + numInc
        : `${cur ?? ''}${increment}`;
    setLocalVariable(name, next);
    return String(next);
}

export function incrementLocalVariable(name: string): string {
    return addLocalVariable(name, '1');
}

export function decrementLocalVariable(name: string): string {
    return addLocalVariable(name, '-1');
}

export function existsLocalVariable(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(getLocalVarBag(), name);
}

export function getGlobalVariable(name: string): string {
    const val = getGlobalVarBag()[name];
    return val === undefined || val === null ? '' : String(val);
}

export function setGlobalVariable(name: string, value: unknown): void {
    const bag = { ...getGlobalVarBag(), [name]: value };
    setGlobalVarBag(bag);
}

export function deleteGlobalVariable(name: string): void {
    const bag = { ...getGlobalVarBag() };
    delete bag[name];
    setGlobalVarBag(bag);
}

export function addGlobalVariable(name: string, increment: string): string {
    const cur = getGlobalVarBag()[name];
    const numCur = Number(cur);
    const numInc = Number(increment);
    const next = !Number.isNaN(numCur) && !Number.isNaN(numInc) && cur !== '' && increment !== ''
        ? numCur + numInc
        : `${cur ?? ''}${increment}`;
    setGlobalVariable(name, next);
    return String(next);
}

export function incrementGlobalVariable(name: string): string {
    return addGlobalVariable(name, '1');
}

export function decrementGlobalVariable(name: string): string {
    return addGlobalVariable(name, '-1');
}

export function existsGlobalVariable(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(getGlobalVarBag(), name);
}

/* ---------- Macro Registration (v2 + Legacy) ---------- */

export const macros = {
    register(name: string, def: { handler: (ctx?: unknown, ...args: string[]) => string; description?: string }) {
        const key = name.trim().toLowerCase();
        customMacros.set(key, {
            name: key,
            description: def.description,
            handler: (env, ...args) => def.handler(env, ...args),
        });
    },
    registry: {
        unregisterMacro(name: string) {
            customMacros.delete(name.trim().toLowerCase());
        },
        getAll(): MacroDefinition[] {
            return Array.from(customMacros.values());
        },
    },
};

export const MacrosParser = {
    registerMacro(key: string, value: string | (() => string), description?: string) {
        const normalized = key.trim().toLowerCase();
        customMacros.set(normalized, {
            name: normalized,
            description,
            handler: () => (typeof value === 'function' ? String(value() ?? '') : String(value ?? '')),
        });
    },
    unregisterMacro(key: string) {
        customMacros.delete(key.trim().toLowerCase());
    },
};

/* ---------- Dice & Deterministic Pick Helpers ---------- */

function rollDice(spec: string): string {
    const match = spec.trim().match(/^(\d*)d(\d+)([+-]\d+)?$/i);
    if (!match) {
        const max = Number(spec);
        if (Number.isFinite(max) && max >= 1) {
            return String(Math.floor(Math.random() * Math.floor(max)) + 1);
        }
        return '';
    }
    const count = Math.min(100, Math.max(1, Number(match[1] || 1)));
    const sides = Math.max(1, Number(match[2]));
    const mod = Number(match[3] || 0);
    let total = mod;
    for (let i = 0; i < count; i++) {
        total += Math.floor(Math.random() * sides) + 1;
    }
    return String(total);
}

function stableHash(input: string): number {
    let hash = 2166136261;
    for (let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 16777219);
    }
    return hash >>> 0;
}

/**
 * Builds the default MacroEvalEnv from live SillyTavern Zustand stores.
 */
export function buildLiveMacroEnv(overrides: Partial<MacroEvalEnv> = {}): MacroEvalEnv {
    const charStore = useCharacterStore.getState();
    const chatStore = useChatStore.getState();
    const personaStore = usePersonaStore.getState();
    const settingsStore = useSettingsStore.getState();

    const activeChar = chatStore.characterAvatar
        ? charStore.characters.find((c) => c.avatar === chatStore.characterAvatar) ?? null
        : null;
    const activeGroup = chatStore.groupId
        ? charStore.groups.find((g) => g.id === chatStore.groupId) ?? null
        : null;

    const user = personaStore.getActivePersonaName();
    const personaAvatar = personaStore.getActivePersonaAvatar();
    const personaDesc =
        settingsStore.powerUser.persona_descriptions?.[personaAvatar]?.description ??
        settingsStore.powerUser.persona_description ??
        '';

    const groupMemberNames = activeGroup
        ? activeGroup.members
              .map((av) => charStore.characters.find((c) => c.avatar === av)?.name)
              .filter((n): n is string => Boolean(n))
        : [];
    const disabledSet = new Set(activeGroup?.disabled_members ?? []);
    const activeGroupNames = activeGroup
        ? activeGroup.members
              .filter((av) => !disabledSet.has(av))
              .map((av) => charStore.characters.find((c) => c.avatar === av)?.name)
              .filter((n): n is string => Boolean(n))
        : [];

    const oai = (settingsStore.rawSettings.oai_settings ?? {}) as Record<string, unknown>;
    const activeModel = String(
        oai.openai_model ||
            oai.claude_model ||
            oai.openrouter_model ||
            oai.google_model ||
            oai.custom_model_id ||
            '',
    );

    return {
        user,
        char: activeChar?.name ?? activeGroup?.name ?? 'Character',
        persona: personaDesc,
        description: activeChar?.data?.description ?? activeChar?.description ?? '',
        personality: activeChar?.data?.personality ?? activeChar?.personality ?? '',
        scenario: chatStore.metadata.scenario || activeChar?.data?.scenario || activeChar?.scenario || '',
        mesExamples: chatStore.metadata.mes_example || activeChar?.data?.mes_example || activeChar?.mes_example || '',
        charPrompt: activeChar?.data?.system_prompt ?? '',
        charInstruction: activeChar?.data?.post_history_instructions ?? '',
        creatorNotes: activeChar?.data?.creator_notes ?? activeChar?.creatorcomment ?? '',
        model: activeModel,
        group: groupMemberNames.join(', '),
        groupNotMuted: activeGroupNames.join(', '),
        messages: chatStore.messages,
        ...overrides,
    };
}

/**
 * Evaluates SillyTavern {{...}} macros inside a string.
 */
export function substituteParams(
    content: string,
    overrides: Partial<MacroEvalEnv> = {},
): string {
    if (!content || !content.includes('{{')) {
        return content ?? '';
    }

    const env = buildLiveMacroEnv(overrides);
    const now = new Date();

    const findLast = (predicate: (m: ChatMessage) => boolean): string => {
        for (let i = env.messages.length - 1; i >= 0; i--) {
            const msg = env.messages[i];
            if (!msg.is_system && predicate(msg)) return msg.mes ?? '';
        }
        return '';
    };

    const resolveToken = (rawInner: string): string | null => {
        const trimmed = rawInner.trim();
        if (!trimmed) return null;

        // Comment macro {{// ...}}
        if (trimmed.startsWith('//')) return '';

        // Check caller extra map first
        if (env.extra && Object.hasOwn(env.extra, trimmed)) {
            const val = env.extra[trimmed];
            return typeof val === 'function' ? val() : val;
        }

        // Split macro name & :: or : arguments
        let name = trimmed;
        let args: string[] = [];
        if (trimmed.includes('::')) {
            const parts = trimmed.split('::');
            name = parts[0].trim();
            args = parts.slice(1);
        } else if (trimmed.includes(':')) {
            const colonIdx = trimmed.indexOf(':');
            name = trimmed.slice(0, colonIdx).trim();
            args = [trimmed.slice(colonIdx + 1)];
        }

        const key = name.toLowerCase();

        // Check custom registered macros first (allows extensions like Prompt Cache Optimizer to override {{time}})
        const custom = customMacros.get(key);
        if (custom) {
            try {
                return String(custom.handler(env, ...args) ?? '');
            } catch (error) {
                console.warn(`[Macros] Error executing custom macro {{${name}}}:`, error);
                return '';
            }
        }

        switch (key) {
            case 'user':
                return env.user;
            case 'char':
                return env.char;
            case 'persona':
                return env.persona;
            case 'description':
                return env.description;
            case 'personality':
                return env.personality;
            case 'scenario':
                return env.scenario;
            case 'mesexamples':
            case 'mesexamplesraw':
                return env.mesExamples;
            case 'charprompt':
                return env.charPrompt;
            case 'charinstruction':
                return env.charInstruction;
            case 'creatornotes':
                return env.creatorNotes;
            case 'model':
                return env.model;
            case 'group':
                return env.group || env.char;
            case 'groupnotmuted':
                return env.groupNotMuted || env.char;
            case 'pipe':
                return env.pipe ?? '';
            case 'newline':
                return '\n';
            case 'noop':
                return '';
            case 'trim':
                return '__ST_TRIM_MARKER__';
            case 'time':
                return now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
            case 'date':
                return now.toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric' });
            case 'weekday':
                return now.toLocaleDateString([], { weekday: 'long' });
            case 'isotime':
                return now.toTimeString().slice(0, 5);
            case 'isodate':
                return now.toISOString().slice(0, 10);
            case 'lastmessage':
                return findLast(() => true);
            case 'lastusermessage':
                return findLast((m) => m.is_user);
            case 'lastcharmessage':
                return findLast((m) => !m.is_user);
            case 'lastmessageid':
                return env.messages.length > 0 ? String(env.messages.length - 1) : '';
            case 'random': {
                const choices = args.length > 1 ? args : (args[0] ?? '').split(',');
                if (choices.length === 0) return '';
                return choices[Math.floor(Math.random() * choices.length)] ?? '';
            }
            case 'pick': {
                const choices = args.length > 1 ? args : (args[0] ?? '').split(',');
                if (choices.length === 0) return '';
                const seed = `${useChatStore.getState().chatId ?? ''}:${env.messages.length}:${rawInner}`;
                return choices[stableHash(seed) % choices.length] ?? '';
            }
            case 'roll':
                return rollDice(args[0] ?? '1d6');
            case 'getvar':
                return getLocalVariable(args[0] ?? '');
            case 'setvar':
                setLocalVariable(args[0] ?? '', args[1] ?? '');
                return '';
            case 'addvar':
                addLocalVariable(args[0] ?? '', args[1] ?? '');
                return '';
            case 'incvar':
                return addLocalVariable(args[0] ?? '', '1');
            case 'decvar':
                return addLocalVariable(args[0] ?? '', '-1');
            case 'getglobalvar':
                return getGlobalVariable(args[0] ?? '');
            case 'setglobalvar':
                setGlobalVariable(args[0] ?? '', args[1] ?? '');
                return '';
            case 'addglobalvar':
                addGlobalVariable(args[0] ?? '', args[1] ?? '');
                return '';
            case 'incglobalvar':
                return addGlobalVariable(args[0] ?? '', '1');
            case 'decglobalvar':
                return addGlobalVariable(args[0] ?? '', '-1');
            default:
                return null;
        }
    };

    // Single-pass macro expansion (handles nested inner-first up to 3 passes)
    let output = content;
    for (let pass = 0; pass < 3; pass++) {
        let changed = false;
        output = output.replace(/\{\{([^{}]+)\}\}/g, (full, inner: string) => {
            const resolved = resolveToken(inner);
            if (resolved === null) return full;
            changed = true;
            return resolved;
        });
        if (!changed) break;
    }

    // Apply {{trim}} marker by removing surrounding whitespace/newlines
    if (output.includes('__ST_TRIM_MARKER__')) {
        output = output.replace(/\s*__ST_TRIM_MARKER__\s*/g, '');
    }

    return output;
}

export const BUILTIN_MACRO_LIST = [
    { name: '{{user}}', description: 'Active persona name' },
    { name: '{{char}}', description: 'Active character name' },
    { name: '{{persona}}', description: 'Active persona description' },
    { name: '{{description}}', description: 'Character description' },
    { name: '{{personality}}', description: 'Character personality' },
    { name: '{{scenario}}', description: 'Current scenario' },
    { name: '{{time}}', description: 'Current local time' },
    { name: '{{date}}', description: 'Current local date' },
    { name: '{{lastMessage}}', description: 'Text of the last visible message' },
    { name: '{{random::a::b}}', description: 'Pick a random option' },
    { name: '{{roll::1d20}}', description: 'Roll dice' },
    { name: '{{getvar::name}}', description: 'Read local chat variable' },
    { name: '{{setvar::name::val}}', description: 'Write local chat variable' },
];
