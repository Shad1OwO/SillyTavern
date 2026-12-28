/**
 * STscript Slash Command Registry, Pipe Parser & Executor.
 * Supports pipe chains (`cmd1 | cmd2`), `{{pipe}}` substitution, named args (`key=value`),
 * quoted args, autocomplete lookup, and SillyTavern context compatibility.
 */

import {
    addGlobalVariable,
    addLocalVariable,
    deleteLocalVariable,
    getGlobalVariable,
    getLocalVariable,
    setGlobalVariable,
    setLocalVariable,
    substituteParams,
} from '@/lib/macros';
import { useCharacterStore } from '@/stores/useCharacterStore';
import { useChatStore } from '@/stores/useChatStore';
import { usePersonaStore } from '@/stores/usePersonaStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

export type SlashCommandCallback = (
    namedArgs: Record<string, string>,
    unnamedArgs: string,
) => string | void | Promise<string | void>;

export interface SlashCommandDef {
    name: string;
    aliases?: string[];
    helpString?: string;
    callback: SlashCommandCallback;
}

const commandRegistry = new Map<string, SlashCommandDef>();
const canonicalCommands = new Map<string, SlashCommandDef>();

let generationTriggerHook: ((mode: 'normal' | 'continue' | 'regenerate' | 'impersonate', prompt?: string) => Promise<string | void>) | null = null;

export function registerGenerationCommandHook(
    hook: (mode: 'normal' | 'continue' | 'regenerate' | 'impersonate', prompt?: string) => Promise<string | void>,
): void {
    generationTriggerHook = hook;
}

export const SlashCommandParser = {
    addCommandObject(def: SlashCommandDef): void {
        const primary = def.name.trim().toLowerCase();
        canonicalCommands.set(primary, { ...def, name: primary });
        commandRegistry.set(primary, { ...def, name: primary });
        for (const alias of def.aliases ?? []) {
            commandRegistry.set(alias.trim().toLowerCase(), { ...def, name: primary });
        }
    },
    getCommands(): SlashCommandDef[] {
        return Array.from(canonicalCommands.values()).sort((a, b) => a.name.localeCompare(b.name));
    },
};

/**
 * Splits a command line on unquoted `|` pipe operators.
 */
function splitPipes(script: string): string[] {
    const parts: string[] = [];
    let current = '';
    let quote: '"' | "'" | null = null;
    let escaped = false;

    for (let i = 0; i < script.length; i++) {
        const ch = script[i];
        if (escaped) {
            current += ch;
            escaped = false;
            continue;
        }
        if (ch === '\\') {
            escaped = true;
            current += ch;
            continue;
        }
        if (quote) {
            if (ch === quote) quote = null;
            current += ch;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            current += ch;
            continue;
        }
        if (ch === '|' && script[i + 1] !== '|') {
            parts.push(current.trim());
            current = '';
            continue;
        }
        current += ch;
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
}

/**
 * Parses `/cmd key=val key2="hello world" remaining unnamed args`.
 */
function parseCommandSegment(segment: string): {
    command: string;
    namedArgs: Record<string, string>;
    unnamedArgs: string;
} | null {
    const trimmed = segment.trim();
    if (!trimmed.startsWith('/')) return null;

    const firstSpace = trimmed.search(/\s/);
    const command = (firstSpace === -1 ? trimmed.slice(1) : trimmed.slice(1, firstSpace)).toLowerCase();
    let rest = firstSpace === -1 ? '' : trimmed.slice(firstSpace + 1).trim();

    const namedArgs: Record<string, string> = {};
    const namedPattern = /^([a-zA-Z_][\w-]*)=(?:"([^"]*)"|'([^']*)'|(\S+))\s*/;
    while (rest.length > 0) {
        const match = rest.match(namedPattern);
        if (!match) break;
        const key = match[1];
        const value = match[2] ?? match[3] ?? match[4] ?? '';
        namedArgs[key] = value;
        rest = rest.slice(match[0].length);
    }

    return { command, namedArgs, unnamedArgs: rest.trim() };
}

export interface SlashExecutionResult {
    isError: boolean;
    pipe: string;
    errorMessage?: string;
}

/**
 * Executes an STscript slash command pipeline (e.g., `/setvar key=mood happy | /echo Mood is {{getvar::mood}}`).
 */
export async function executeSlashCommands(script: string): Promise<SlashExecutionResult> {
    initBuiltinSlashCommands();
    const segments = splitPipes(script);
    let pipe = '';

    for (const rawSeg of segments) {
        const expanded = substituteParams(rawSeg, { pipe });
        const parsed = parseCommandSegment(expanded);
        if (!parsed) {
            pipe = expanded;
            continue;
        }

        const def = commandRegistry.get(parsed.command);
        if (!def) {
            const msg = `Unknown slash command: /${parsed.command}`;
            useUiStore.getState().pushToast('warning', msg, 'STscript');
            return { isError: true, pipe, errorMessage: msg };
        }

        try {
            const unnamed = parsed.unnamedArgs || (segments.length > 1 ? pipe : '');
            const result = await def.callback(parsed.namedArgs, unnamed);
            if (typeof result === 'string') {
                pipe = result;
            }
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, `/${parsed.command}`);
            return { isError: true, pipe, errorMessage: msg };
        }
    }

    return { isError: false, pipe };
}

/**
 * Returns slash command suggestions matching a composer prefix like `/ui` or `/`.
 */
export function getSlashCommandCompletions(input: string): SlashCommandDef[] {
    initBuiltinSlashCommands();
    const trimmed = input.trimStart();
    if (!trimmed.startsWith('/')) return [];
    const firstWord = trimmed.slice(1).split(/\s/)[0].toLowerCase();
    // Only suggest while typing the command name (no space yet)
    if (trimmed.includes(' ')) return [];
    return SlashCommandParser.getCommands().filter((cmd) =>
        cmd.name.startsWith(firstWord) || (cmd.aliases ?? []).some((a) => a.startsWith(firstWord)),
    );
}

let builtinsRegistered = false;

export function initBuiltinSlashCommands(): void {
    if (builtinsRegistered) return;
    builtinsRegistered = true;

    SlashCommandParser.addCommandObject({
        name: 'echo',
        helpString: 'Shows a toast notification with the given text.',
        callback: (args, text) => {
            const severity = (args.severity as 'info' | 'success' | 'warning' | 'error') || 'info';
            useUiStore.getState().pushToast(severity, text || '(empty)', args.title || 'Echo');
            return text;
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'pass',
        helpString: 'Passes text into the next piped command.',
        callback: (_args, text) => text,
    });

    SlashCommandParser.addCommandObject({
        name: 'send',
        helpString: 'Sends a user message into the active chat without triggering generation.',
        callback: async (_args, text) => {
            if (!text.trim()) return '';
            await useChatStore.getState().sendUserMessage(text);
            return text;
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'sendas',
        helpString: 'Sends a message as a named character (usage: /sendas name="Alice" Hello!).',
        callback: async (args, text) => {
            const speaker = args.name || 'Character';
            if (!text.trim()) return '';
            await useChatStore.getState().appendAssistantMessage(speaker, text);
            return text;
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'sys',
        aliases: ['comment'],
        helpString: 'Adds a system narrator note to the chat.',
        callback: async (_args, text) => {
            if (!text.trim()) return '';
            await useChatStore.getState().appendAssistantMessage('System', text, { isSmallSys: true });
            return text;
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'trigger',
        aliases: ['gen'],
        helpString: 'Triggers an AI reply in the current chat.',
        callback: async (_args, text) => {
            if (!generationTriggerHook) {
                useUiStore.getState().pushToast('warning', 'Generation engine not initialized.', 'STscript');
                return '';
            }
            const res = await generationTriggerHook('normal', text);
            return typeof res === 'string' ? res : '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'continue',
        aliases: ['cont'],
        helpString: 'Continues the last assistant message.',
        callback: async () => {
            if (!generationTriggerHook) return '';
            const res = await generationTriggerHook('continue');
            return typeof res === 'string' ? res : '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'impersonate',
        aliases: ['imp'],
        helpString: 'Generates a reply written as your active persona.',
        callback: async (_args, text) => {
            if (!generationTriggerHook) return '';
            const res = await generationTriggerHook('impersonate', text);
            return typeof res === 'string' ? res : '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'regenerate',
        aliases: ['regen'],
        helpString: 'Regenerates the last assistant reply as a new swipe.',
        callback: async () => {
            if (!generationTriggerHook) return '';
            const res = await generationTriggerHook('regenerate');
            return typeof res === 'string' ? res : '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'swipe',
        helpString: 'Swipes the last message left, right, or to a specific number.',
        callback: async (_args, text) => {
            const chat = useChatStore.getState();
            const lastIdx = chat.messages.length - 1;
            if (lastIdx < 0) return '';
            const target = text.trim().toLowerCase();
            if (target === 'left' || target === 'prev') {
                await chat.swipeMessage(lastIdx, 'left');
            } else if (target === 'right' || target === 'next' || !target) {
                await chat.swipeMessage(lastIdx, 'right');
            } else if (!Number.isNaN(Number(target))) {
                await chat.swipeMessage(lastIdx, Number(target));
            }
            return '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'del',
        helpString: 'Deletes the last N messages (default 1).',
        callback: async (_args, text) => {
            const count = Math.max(1, Number(text.trim() || 1));
            const chat = useChatStore.getState();
            for (let i = 0; i < count; i++) {
                const len = useChatStore.getState().messages.length;
                if (len === 0) break;
                await chat.deleteMessage(len - 1, false);
            }
            return '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'hide',
        helpString: 'Hides message at index (or last message) from prompts.',
        callback: async (_args, text) => {
            const chat = useChatStore.getState();
            const idx = text.trim() !== '' ? Number(text.trim()) : chat.messages.length - 1;
            if (idx >= 0 && idx < chat.messages.length && !chat.messages[idx].is_system) {
                await chat.toggleHideMessage(idx);
            }
            return '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'unhide',
        helpString: 'Unhides message at index (or last message) so it is sent in prompts.',
        callback: async (_args, text) => {
            const chat = useChatStore.getState();
            const idx = text.trim() !== '' ? Number(text.trim()) : chat.messages.length - 1;
            if (idx >= 0 && idx < chat.messages.length && chat.messages[idx].is_system) {
                await chat.toggleHideMessage(idx);
            }
            return '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'newchat',
        helpString: 'Starts a new chat with the current character or group.',
        callback: async () => {
            await useChatStore.getState().startNewChat();
            return '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'branch-create',
        aliases: ['branch'],
        helpString: 'Creates and opens a branch at the given message index (default: last).',
        callback: async (_args, text) => {
            const chat = useChatStore.getState();
            const idx = text.trim() !== '' ? Number(text.trim()) : chat.messages.length - 1;
            if (idx < 0) return '';
            return (await chat.createBranchAt(idx, true)) ?? '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'checkpoint-create',
        aliases: ['checkpoint'],
        helpString: 'Saves a checkpoint at the given message index without leaving the current chat.',
        callback: async (_args, text) => {
            const chat = useChatStore.getState();
            const idx = text.trim() !== '' ? Number(text.trim()) : chat.messages.length - 1;
            if (idx < 0) return '';
            return (await chat.createBranchAt(idx, false)) ?? '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'setvar',
        helpString: 'Sets a local chat variable (usage: /setvar key=name value).',
        callback: (args, text) => {
            const key = args.key || text.split(/\s+/)[0] || '';
            const val = args.key ? text : text.slice(key.length).trim();
            if (key) setLocalVariable(key, val);
            return val;
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'getvar',
        helpString: 'Reads a local chat variable.',
        callback: (args, text) => getLocalVariable(args.key || text.trim()),
    });

    SlashCommandParser.addCommandObject({
        name: 'addvar',
        helpString: 'Adds a number or string to a local variable.',
        callback: (args, text) => {
            const key = args.key || text.split(/\s+/)[0] || '';
            const val = args.key ? text : text.slice(key.length).trim();
            return key ? addLocalVariable(key, val) : '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'flushvar',
        aliases: ['delvar'],
        helpString: 'Deletes a local chat variable.',
        callback: (args, text) => {
            const key = args.key || text.trim();
            if (key) deleteLocalVariable(key);
            return '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'setglobalvar',
        helpString: 'Sets a global variable persisted in settings.',
        callback: (args, text) => {
            const key = args.key || text.split(/\s+/)[0] || '';
            const val = args.key ? text : text.slice(key.length).trim();
            if (key) setGlobalVariable(key, val);
            return val;
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'getglobalvar',
        helpString: 'Reads a global variable.',
        callback: (args, text) => getGlobalVariable(args.key || text.trim()),
    });

    SlashCommandParser.addCommandObject({
        name: 'addglobalvar',
        helpString: 'Adds a number or string to a global variable.',
        callback: (args, text) => {
            const key = args.key || text.split(/\s+/)[0] || '';
            const val = args.key ? text : text.slice(key.length).trim();
            return key ? addGlobalVariable(key, val) : '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'ui-style',
        helpString: 'Switch interface style (classic, enhanced, sidebar, or mobile).',
        callback: (_args, text) => {
            const val = text.trim().toLowerCase();
            if (val === 'classic' || val === 'enhanced' || val === 'sidebar' || val === 'mobile') {
                useSettingsStore.getState().setUiStyle(val);
                useUiStore.getState().pushToast('info', `Interface style set to ${val}.`, 'UX+');
                return val;
            }
            return useSettingsStore.getState().powerUser.ui_style ?? 'classic';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'basic-mode',
        helpString: 'UX+: Toggle basic settings mode (on, off, or toggle).',
        callback: (_args, text) => {
            const store = useSettingsStore.getState();
            const val = text.trim().toLowerCase();
            const cur = Boolean(store.powerUser.ui_basic_settings);
            const next = val === 'on' || val === 'true' ? true : val === 'off' || val === 'false' ? false : !cur;
            store.setBasicMode(next);
            useUiStore.getState().pushToast('info', next ? 'Basic settings enabled.' : 'Advanced settings enabled.', 'UX+');
            return String(next);
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'theme',
        helpString: 'Applies a UI theme preset by name.',
        callback: (_args, text) => {
            const name = text.trim();
            if (!name) return useSettingsStore.getState().powerUser.theme ?? '';
            useSettingsStore.getState().applyThemePreset(name);
            return name;
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'go',
        helpString: 'Opens a character chat by character name.',
        callback: async (_args, text) => {
            const query = text.trim().toLowerCase();
            if (!query) return '';
            const char = useCharacterStore.getState().characters.find((c) => c.name.toLowerCase() === query)
                ?? useCharacterStore.getState().characters.find((c) => c.name.toLowerCase().includes(query));
            if (!char) {
                useUiStore.getState().pushToast('warning', `Character "${text}" not found.`, '/go');
                return '';
            }
            await useChatStore.getState().openCharacterChat(char.avatar);
            return char.name;
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'persona',
        helpString: 'Switches active persona by display name.',
        callback: (_args, text) => {
            const query = text.trim().toLowerCase();
            if (!query) return usePersonaStore.getState().getActivePersonaName();
            const list = usePersonaStore.getState().getPersonas();
            const match = list.find((p) => p.name.toLowerCase() === query)
                ?? list.find((p) => p.name.toLowerCase().includes(query));
            if (!match) {
                useUiStore.getState().pushToast('warning', `Persona "${text}" not found.`, '/persona');
                return '';
            }
            usePersonaStore.getState().selectPersona(match.avatar);
            return match.name;
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'help',
        helpString: 'Lists available slash commands.',
        callback: () => {
            const list = SlashCommandParser.getCommands().map((c) => `/${c.name}`).join(', ');
            useUiStore.getState().pushToast('info', list, 'Slash Commands');
            return list;
        },
    });
}
