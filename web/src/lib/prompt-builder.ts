/**
 * Modular SillyTavern Prompt Manager & Prompt Builder.
 * Supports BOTH:
 * 1. Chat Completion message arrays (OpenAI, Claude, Gemini, OpenRouter, DeepSeek, Custom, etc.)
 *    following SillyTavern's Prompt Manager `prompts[]` and `prompt_order[]` identifiers.
 * 2. Text Completion strings using Context Templates, Instruct Mode, and System Prompt templates.
 */

import type { CharacterSummary, ChatMessage, ChatMetadataMap } from '@/types/sillytavern';
import { applyRegexScripts, regex_placement } from '@/lib/extensions/regex-engine';
import { substituteParams, type MacroEvalEnv } from '@/lib/macros';

export interface PromptManagerEntry {
    identifier: string;
    name: string;
    role: 'system' | 'user' | 'assistant';
    content: string;
    system_prompt?: boolean;
    marker?: boolean;
    enabled?: boolean;
    injection_position?: number;
    injection_depth?: number;
    forbid_overrides?: boolean;
}

export interface PromptOrderItem {
    identifier: string;
    enabled: boolean;
}

export interface ChatCompletionMessage {
    role: 'system' | 'user' | 'assistant';
    content: string;
    name?: string;
}

export interface InstructTemplate {
    name?: string;
    input_sequence?: string;
    output_sequence?: string;
    system_sequence?: string;
    stop_sequence?: string;
    input_suffix?: string;
    output_suffix?: string;
    system_suffix?: string;
    wrap?: boolean;
    [key: string]: unknown;
}

export interface ContextTemplate {
    name?: string;
    story_string?: string;
    example_separator?: string;
    chat_start?: string;
    [key: string]: unknown;
}

export interface PromptBuildInput {
    type: 'normal' | 'continue' | 'regenerate' | 'impersonate' | 'quiet';
    character: CharacterSummary | null;
    messages: ChatMessage[];
    metadata: ChatMetadataMap;
    userName: string;
    charName: string;
    personaDescription: string;
    prompts: PromptManagerEntry[];
    promptOrder: PromptOrderItem[];
    maxContext: number;
    maxResponseTokens: number;
    worldInfoBefore?: string;
    worldInfoAfter?: string;
    worldInfoDepth?: Array<{ content: string; depth: number; role: 'system' | 'user' | 'assistant' }>;
    anBefore?: string[];
    anAfter?: string[];
    emTop?: string[];
    emBottom?: string[];
    outletEntries?: Record<string, string[]>;
    extensionPrompts?: Array<{ id: string; value: string; position: number; depth: number; role: 'system' | 'user' | 'assistant' }>;
    impersonatePrompt?: string;
    quietPrompt?: string;
    instruct?: InstructTemplate | null;
    contextTemplate?: ContextTemplate | null;
    systemPromptContent?: string;
    useInstruct?: boolean;
}

export interface PromptBuildOutput {
    chatMessages: ChatCompletionMessage[];
    textPrompt: string;
    estimatedTokens: number;
    includedMessageCount: number;
    sections: Array<{ label: string; role: string; chars: number; preview: string; content: string }>;
}

export const DEFAULT_PROMPT_ENTRIES: PromptManagerEntry[] = [
    {
        identifier: 'main',
        name: 'Main Prompt',
        role: 'system',
        system_prompt: true,
        content: "Write {{char}}'s next reply in a fictional chat between {{char}} and {{user}}.",
    },
    { identifier: 'worldInfoBefore', name: 'World Info (before)', role: 'system', marker: true, content: '' },
    { identifier: 'personaDescription', name: 'Persona Description', role: 'system', marker: true, content: '' },
    { identifier: 'charDescription', name: 'Char Description', role: 'system', marker: true, content: '' },
    { identifier: 'charPersonality', name: 'Char Personality', role: 'system', marker: true, content: '' },
    { identifier: 'scenario', name: 'Scenario', role: 'system', marker: true, content: '' },
    { identifier: 'worldInfoAfter', name: 'World Info (after)', role: 'system', marker: true, content: '' },
    { identifier: 'dialogueExamples', name: 'Chat Examples', role: 'system', marker: true, content: '' },
    { identifier: 'chatHistory', name: 'Chat History', role: 'system', marker: true, content: '' },
    {
        identifier: 'jailbreak',
        name: 'Post-History Instructions',
        role: 'system',
        system_prompt: true,
        content: '',
    },
];

export const DEFAULT_PROMPT_ORDER: PromptOrderItem[] = DEFAULT_PROMPT_ENTRIES.map((p) => ({
    identifier: p.identifier,
    enabled: true,
}));

export function estimateTokens(text: string): number {
    if (!text) return 0;
    return Math.ceil(text.length / 3.6);
}

/**
 * Builds Chat Completion messages & Text Completion string with full Prompt Manager ordering,
 * character V2 overrides, Author's Note / depth prompt injections, and token budgeting.
 */
export function buildPrompt(input: PromptBuildInput): PromptBuildOutput {
    const envOverrides: Partial<MacroEvalEnv> = {
        user: input.userName,
        char: input.charName,
        persona: input.personaDescription,
        messages: input.messages,
    };

    const outlets = input.outletEntries ?? {};
    const sub = (text: string) => {
        const substituted = substituteParams(text, envOverrides);
        if (!substituted.includes('{{outlet::')) return substituted;
        return substituted.replace(/\{\{outlet::([^}]+)\}\}/gi, (_m, name: string) => {
            const list = outlets[name.trim()];
            return Array.isArray(list) ? list.join('\n') : '';
        });
    };
    const charData = input.character?.data;

    const charDescription = sub(charData?.description ?? input.character?.description ?? '');
    const charPersonality = sub(charData?.personality ?? input.character?.personality ?? '');
    const scenario = sub(input.metadata.scenario || charData?.scenario || input.character?.scenario || '');
    const rawExamples = sub(input.metadata.mes_example || charData?.mes_example || input.character?.mes_example || '');
    const mesExamples = [...(input.emTop ?? []), rawExamples, ...(input.emBottom ?? [])]
        .map((s) => s.trim())
        .filter(Boolean)
        .join('\n');
    const persona = sub(input.personaDescription ?? '');
    const charSystemOverride = sub(charData?.system_prompt ?? '');
    const charPostHistoryOverride = sub(charData?.post_history_instructions ?? '');

    const promptMap = new Map<string, PromptManagerEntry>();
    for (const entry of input.prompts) {
        promptMap.set(entry.identifier, entry);
    }

    // Collect visible chat messages (excluding hidden is_system === true)
    const visibleHistory = input.messages.filter((m) => !m.is_system);

    // Depth injections: Author's Note (+ WI ANTop/ANBottom) + Character Depth Prompt + WI Depth + Extension Prompts
    const depthInjections: Array<{ content: string; depth: number; role: 'system' | 'user' | 'assistant'; label: string }> = [];

    const combinedAn = [
        ...(input.anBefore ?? []),
        input.metadata.note_prompt?.trim() ?? '',
        ...(input.anAfter ?? []),
    ]
        .map((s) => s.trim())
        .filter(Boolean)
        .join('\n');

    if (combinedAn) {
        const roleNum = input.metadata.note_role ?? 0;
        const role: 'system' | 'user' | 'assistant' = roleNum === 1 ? 'user' : roleNum === 2 ? 'assistant' : 'system';
        depthInjections.push({
            content: sub(combinedAn),
            depth: typeof input.metadata.note_depth === 'number' ? input.metadata.note_depth : 4,
            role,
            label: "Author's Note",
        });
    }

    const charDepthPrompt = charData?.extensions?.depth_prompt;
    if (charDepthPrompt?.prompt?.trim()) {
        const rawRole = charDepthPrompt.role;
        const role: 'system' | 'user' | 'assistant' =
            rawRole === 'user' || rawRole === 'assistant' ? rawRole : 'system';
        depthInjections.push({
            content: sub(charDepthPrompt.prompt.trim()),
            depth: typeof charDepthPrompt.depth === 'number' ? charDepthPrompt.depth : 4,
            role,
            label: 'Character Note',
        });
    }

    for (const wi of input.worldInfoDepth ?? []) {
        if (wi.content.trim()) {
            depthInjections.push({ ...wi, content: sub(wi.content), label: 'World Info (depth)' });
        }
    }

    for (const ext of input.extensionPrompts ?? []) {
        if (ext.value.trim()) {
            depthInjections.push({
                content: sub(ext.value),
                depth: ext.depth,
                role: ext.role,
                label: `Extension (${ext.id})`,
            });
        }
    }

    // Resolve non-history sections first so we know remaining token budget for chat history
    const preHistoryMessages: Array<ChatCompletionMessage & { _label: string }> = [];
    const postHistoryMessages: Array<ChatCompletionMessage & { _label: string }> = [];
    let seenHistory = false;

    const order = input.promptOrder.length > 0 ? input.promptOrder : DEFAULT_PROMPT_ORDER;

    for (const item of order) {
        if (!item.enabled) continue;
        const entry = promptMap.get(item.identifier);
        if (!entry) continue;

        if (entry.identifier === 'chatHistory') {
            seenHistory = true;
            continue;
        }

        const bucket = seenHistory ? postHistoryMessages : preHistoryMessages;
        let text = '';
        let role: 'system' | 'user' | 'assistant' = entry.role || 'system';

        switch (entry.identifier) {
            case 'main':
                text = !entry.forbid_overrides && charSystemOverride
                    ? charSystemOverride.replace(/\{\{original\}\}/gi, sub(entry.content))
                    : sub(entry.content);
                break;
            case 'jailbreak':
                text = !entry.forbid_overrides && charPostHistoryOverride
                    ? charPostHistoryOverride.replace(/\{\{original\}\}/gi, sub(entry.content))
                    : sub(entry.content);
                break;
            case 'worldInfoBefore':
                text = input.worldInfoBefore ? sub(input.worldInfoBefore) : '';
                break;
            case 'worldInfoAfter':
                text = input.worldInfoAfter ? sub(input.worldInfoAfter) : '';
                break;
            case 'personaDescription':
                text = persona;
                break;
            case 'charDescription':
                text = charDescription;
                break;
            case 'charPersonality':
                text = charPersonality ? `${input.charName}'s personality: ${charPersonality}` : '';
                break;
            case 'scenario':
                text = scenario ? `Scenario: ${scenario}` : '';
                break;
            case 'dialogueExamples':
                text = mesExamples;
                break;
            default:
                if (entry.injection_position === 1 && typeof entry.injection_depth === 'number') {
                    const injected = sub(entry.content);
                    if (injected.trim()) {
                        depthInjections.push({
                            content: injected.trim(),
                            depth: entry.injection_depth,
                            role,
                            label: entry.name || entry.identifier,
                        });
                    }
                    continue;
                }
                text = sub(entry.content);
                role = entry.role || 'system';
                break;
        }

        if (text.trim()) {
            bucket.push({ role, content: text.trim(), _label: entry.name || entry.identifier });
        }
    }

    // Reserve budget for fixed sections + max response tokens
    const fixedTokens = [...preHistoryMessages, ...postHistoryMessages, ...depthInjections].reduce(
        (sum, item) => sum + estimateTokens(item.content) + 4,
        0,
    );
    const historyBudget = Math.max(256, input.maxContext - input.maxResponseTokens - fixedTokens);

    // Pack chat history from newest to oldest within budget
    const chosenHistory: Array<ChatCompletionMessage & { _label: string }> = [];
    let usedHistoryTokens = 0;

    for (let i = visibleHistory.length - 1; i >= 0; i--) {
        const msg = visibleHistory[i];
        const depth = visibleHistory.length - 1 - i;
        const msgText = applyRegexScripts(
            sub(msg.mes ?? ''),
            msg.is_user ? regex_placement.USER_INPUT : regex_placement.AI_OUTPUT,
            { isPrompt: true, depth, character: input.character },
        );
        const msgTokens = estimateTokens(msgText) + 4;
        if (chosenHistory.length > 0 && usedHistoryTokens + msgTokens > historyBudget) {
            break;
        }
        chosenHistory.unshift({
            role: msg.is_user ? 'user' : 'assistant',
            content: msgText,
            name: msg.name ? msg.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) : undefined,
            _label: `${msg.name} (#${i})`,
        });
        usedHistoryTokens += msgTokens;
    }

    // Splice depth injections into chosenHistory (depth 0 = end of history, depth N = N messages before end)
    const historyWithInjections = [...chosenHistory];
    const sortedDepth = [...depthInjections].sort((a, b) => b.depth - a.depth);
    for (const inj of sortedDepth) {
        const insertAt = Math.max(0, historyWithInjections.length - inj.depth);
        historyWithInjections.splice(insertAt, 0, {
            role: inj.role,
            content: inj.content,
            _label: inj.label,
        });
    }

    // Mode-specific final instruction (impersonate / continue / quiet)
    const tailPrompts: Array<ChatCompletionMessage & { _label: string }> = [];
    if (input.type === 'impersonate') {
        tailPrompts.push({
            role: 'system',
            content: sub(
                input.impersonatePrompt ||
                    `[Write your next reply from the point of view of {{user}}, using the chat history so far as a guideline for the writing style of {{user}}. Don't write as {{char}} or system.]`,
            ),
            _label: 'Impersonate Prompt',
        });
    } else if (input.type === 'quiet' && input.quietPrompt?.trim()) {
        tailPrompts.push({
            role: 'system',
            content: sub(input.quietPrompt.trim()),
            _label: 'Quiet Prompt',
        });
    }

    const combined = [...preHistoryMessages, ...historyWithInjections, ...postHistoryMessages, ...tailPrompts];

    const chatMessages: ChatCompletionMessage[] = combined.map(({ role, content }) => ({ role, content }));
    const sections = combined.map((item) => ({
        label: item._label,
        role: item.role,
        chars: item.content.length,
        preview: item.content.slice(0, 140),
        content: item.content,
    }));

    // Build Text Completion string using Context Template & Instruct Mode
    const instruct = input.useInstruct ? input.instruct : null;
    const sysSeq = instruct?.system_sequence ?? '';
    const sysSuf = instruct?.system_suffix ?? '\n';
    const inSeq = instruct?.input_sequence ?? '';
    const inSuf = instruct?.input_suffix ?? '\n';
    const outSeq = instruct?.output_sequence ?? '';
    const outSuf = instruct?.output_suffix ?? '\n';

    const textParts: string[] = [];
    if (input.systemPromptContent?.trim()) {
        textParts.push(`${sysSeq}${sub(input.systemPromptContent.trim())}${sysSuf}`);
    } else if (preHistoryMessages.length > 0) {
        const preText = preHistoryMessages.map((m) => m.content).join('\n\n');
        textParts.push(`${sysSeq}${preText}${sysSuf}`);
    }

    const chatStart = input.contextTemplate?.chat_start ?? '***';
    if (chatStart) {
        textParts.push(`${chatStart}\n`);
    }

    for (const msg of historyWithInjections) {
        if (msg.role === 'user') {
            textParts.push(inSeq ? `${inSeq}${msg.content}${inSuf}` : `${input.userName}: ${msg.content}\n`);
        } else if (msg.role === 'assistant') {
            textParts.push(outSeq ? `${outSeq}${msg.content}${outSuf}` : `${input.charName}: ${msg.content}\n`);
        } else {
            textParts.push(`${sysSeq}${msg.content}${sysSuf}`);
        }
    }

    for (const tail of [...postHistoryMessages, ...tailPrompts]) {
        textParts.push(`${sysSeq}${tail.content}${sysSuf}`);
    }

    if (input.type === 'continue') {
        // Leave open for continuation without adding a fresh prefix
    } else if (input.type === 'impersonate') {
        textParts.push(inSeq || `${input.userName}:`);
    } else {
        textParts.push(outSeq || `${input.charName}:`);
    }

    const textPrompt = textParts.join('');
    const estimatedTokens = combined.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);

    return {
        chatMessages,
        textPrompt,
        estimatedTokens,
        includedMessageCount: chosenHistory.length,
        sections,
    };
}
