'use client';

import { create } from 'zustand';
import type { CharacterSummary, ChatMessage } from '@/types/sillytavern';
import { eventSource, event_types } from '@/lib/events';
import {
    extractNonStreamingReply,
    extractStreamDelta,
    openChatCompletionGenerate,
    openTextCompletionGenerate,
} from '@/lib/generation-api';
import { substituteParams } from '@/lib/macros';
import { buildPrompt, type PromptBuildOutput } from '@/lib/prompt-builder';
import { registerGenerationCommandHook } from '@/lib/slash-commands';
import { readSseStream } from '@/lib/sse';
import { appendSwipe, ensureSwipes, syncMesToSwipe } from '@/lib/swipes';
import { useCharacterStore } from '@/stores/useCharacterStore';
import { useChatStore } from '@/stores/useChatStore';
import { useConnectionStore } from '@/stores/useConnectionStore';
import { usePersonaStore } from '@/stores/usePersonaStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

export type GenerationType = 'normal' | 'continue' | 'regenerate' | 'impersonate' | 'quiet';

export interface BeforePromptContext {
    type: GenerationType;
    character: CharacterSummary | null;
    messages: ChatMessage[];
    maxContext: number;
    isDryRun: boolean;
}

export interface BeforePromptAugmentation {
    worldInfoBefore?: string;
    worldInfoAfter?: string;
    worldInfoDepth?: Array<{ content: string; depth: number; role: 'system' | 'user' | 'assistant' }>;
    anBefore?: string[];
    anAfter?: string[];
    emTop?: string[];
    emBottom?: string[];
    outletEntries?: Record<string, string[]>;
    characterOverrides?: Partial<Record<'description' | 'personality' | 'scenario' | 'mes_example' | 'creator_notes', string>>;
}

export type BeforePromptHook = (ctx: BeforePromptContext) => Promise<BeforePromptAugmentation | void>;

const beforePromptHooks = new Set<BeforePromptHook>();
const extensionPromptsMap = new Map<
    string,
    { id: string; value: string; position: number; depth: number; role: 'system' | 'user' | 'assistant' }
>();

/**
 * Allows World Info, JS Scripts, and Lorebook Inspector engines to plug directly
 * into the Generate() pipeline cleanly without modifying core generation code.
 */
export function registerBeforePromptHook(hook: BeforePromptHook): () => void {
    beforePromptHooks.add(hook);
    return () => {
        beforePromptHooks.delete(hook);
    };
}

export function setExtensionPrompt(
    key: string,
    value: string,
    position = 1,
    depth = 4,
    role: 'system' | 'user' | 'assistant' = 'system',
): void {
    if (!value) {
        extensionPromptsMap.delete(key);
        return;
    }
    extensionPromptsMap.set(key, { id: key, value, position, depth, role });
}

export interface GenerationStoreState {
    isGenerating: boolean;
    generationType: GenerationType | null;
    lastPromptSnapshot: PromptBuildOutput | null;
    lastUsage: Record<string, unknown> | null;
    itemizationOpen: boolean;

    generate: (
        type?: GenerationType,
        options?: { quietPrompt?: string; forceCharAvatar?: string },
    ) => Promise<string>;
    stopGeneration: () => void;
    setItemizationOpen: (open: boolean) => void;
}

let activeAbortController: AbortController | null = null;

export const useGenerationStore = create<GenerationStoreState>((set, get) => ({
    isGenerating: false,
    generationType: null,
    lastPromptSnapshot: null,
    lastUsage: null,
    itemizationOpen: false,

    setItemizationOpen: (open) => set({ itemizationOpen: open }),

    stopGeneration: () => {
        if (activeAbortController) {
            activeAbortController.abort();
            activeAbortController = null;
        }
        set({ isGenerating: false, generationType: null });
        void eventSource.emit(event_types.GENERATION_STOPPED);
    },

    generate: async (type = 'normal', options = {}) => {
        if (get().isGenerating) {
            useUiStore.getState().pushToast('warning', 'A generation is already in progress.', 'Generate');
            return '';
        }

        const chatStore = useChatStore.getState();
        const charStore = useCharacterStore.getState();
        const connStore = useConnectionStore.getState();
        const personaStore = usePersonaStore.getState();
        const settingsStore = useSettingsStore.getState();

        if (chatStore.mode === 'welcome' && type !== 'quiet') {
            useUiStore.getState().pushToast('warning', 'Open a character or group chat first.', 'Generate');
            return '';
        }

        // Resolve target character (supports solo & group chats)
        let targetCharacter = chatStore.characterAvatar
            ? charStore.characters.find((c) => c.avatar === chatStore.characterAvatar) ?? null
            : null;
        if (!targetCharacter && chatStore.groupId) {
            const group = charStore.groups.find((g) => g.id === chatStore.groupId);
            const firstMemberAvatar = options.forceCharAvatar || group?.members?.[0];
            if (firstMemberAvatar) {
                targetCharacter = charStore.characters.find((c) => c.avatar === firstMemberAvatar) ?? null;
            }
        }

        const mainApi = connStore.getMainApi();
        const oai = connStore.getOaiSettings();
        const tg = connStore.getTextGenSettings();
        const activeModel = mainApi === 'openai' ? connStore.getActiveChatModel() : connStore.connectedModel;
        const maxContext = mainApi === 'openai' ? oai.openai_max_context : (settingsStore.rawSettings.max_context ?? 8192);
        const maxResponseTokens = mainApi === 'openai' ? oai.openai_max_tokens : (settingsStore.rawSettings.amount_gen ?? 350);

        const controller = new AbortController();
        activeAbortController = controller;
        set({ isGenerating: true, generationType: type });

        await eventSource.emit(event_types.GENERATION_AFTER_COMMANDS, type, options, false);
        await eventSource.emit(event_types.GENERATION_STARTED, type, options, false);

        try {
            // Prepare history snapshot according to generation mode
            let workingMessages = [...chatStore.messages];
            let targetMsgIndex = -1;
            let continuePrefix = '';

            if (type === 'regenerate') {
                // Exclude the last assistant message from prompt context while adding a new swipe to it
                if (workingMessages.length > 0 && !workingMessages[workingMessages.length - 1].is_user) {
                    targetMsgIndex = workingMessages.length - 1;
                    workingMessages = workingMessages.slice(0, -1);
                }
            } else if (type === 'continue') {
                if (workingMessages.length > 0) {
                    targetMsgIndex = workingMessages.length - 1;
                    continuePrefix = workingMessages[targetMsgIndex].mes ?? '';
                }
            }

            // Run before-prompt augmentation hooks (World Info & Dedicated JS Scripts)
            let worldInfoBefore = '';
            let worldInfoAfter = '';
            const worldInfoDepth: Array<{ content: string; depth: number; role: 'system' | 'user' | 'assistant' }> = [];
            const anBefore: string[] = [];
            const anAfter: string[] = [];
            const emTop: string[] = [];
            const emBottom: string[] = [];
            const outletEntries: Record<string, string[]> = {};
            let effectiveCharacter = targetCharacter;

            for (const hook of beforePromptHooks) {
                const aug = await hook({
                    type,
                    character: effectiveCharacter,
                    messages: workingMessages,
                    maxContext,
                    isDryRun: false,
                });
                if (!aug) continue;
                if (aug.worldInfoBefore) {
                    worldInfoBefore = [worldInfoBefore, aug.worldInfoBefore].filter(Boolean).join('\n');
                }
                if (aug.worldInfoAfter) {
                    worldInfoAfter = [worldInfoAfter, aug.worldInfoAfter].filter(Boolean).join('\n');
                }
                if (Array.isArray(aug.worldInfoDepth)) {
                    worldInfoDepth.push(...aug.worldInfoDepth);
                }
                if (Array.isArray(aug.anBefore)) anBefore.push(...aug.anBefore);
                if (Array.isArray(aug.anAfter)) anAfter.push(...aug.anAfter);
                if (Array.isArray(aug.emTop)) emTop.push(...aug.emTop);
                if (Array.isArray(aug.emBottom)) emBottom.push(...aug.emBottom);
                if (aug.outletEntries) {
                    for (const [k, v] of Object.entries(aug.outletEntries)) {
                        outletEntries[k] = [...(outletEntries[k] ?? []), ...v];
                    }
                }
                if (aug.characterOverrides && effectiveCharacter) {
                    effectiveCharacter = {
                        ...effectiveCharacter,
                        ...aug.characterOverrides,
                        data: {
                            ...(effectiveCharacter.data ?? {}),
                            ...aug.characterOverrides,
                        },
                    };
                }
            }

            const userName = personaStore.getActivePersonaName();
            const charName = effectiveCharacter?.name ?? 'Character';
            const personaAvatar = personaStore.getActivePersonaAvatar();
            const personaDescription =
                settingsStore.powerUser.persona_descriptions?.[personaAvatar]?.description ??
                settingsStore.powerUser.persona_description ??
                '';

            const { prompts, order } = connStore.getPromptManagerState();
            const useInstruct = Boolean((settingsStore.powerUser.instruct as { enabled?: boolean } | undefined)?.enabled);

            const built = buildPrompt({
                type,
                character: effectiveCharacter,
                messages: workingMessages,
                metadata: useChatStore.getState().metadata,
                userName,
                charName,
                personaDescription,
                prompts,
                promptOrder: order,
                maxContext,
                maxResponseTokens,
                worldInfoBefore,
                worldInfoAfter,
                worldInfoDepth,
                anBefore,
                anAfter,
                emTop,
                emBottom,
                outletEntries,
                extensionPrompts: Array.from(extensionPromptsMap.values()),
                quietPrompt: options.quietPrompt,
                instruct: connStore.getActiveInstruct(),
                contextTemplate: connStore.getActiveContextTemplate(),
                systemPromptContent: connStore.getActiveSyspromptContent(),
                useInstruct,
            });

            set({ lastPromptSnapshot: built });

            // Allow extensions (e.g., Prompt Cache Optimizer) to inspect/mutate chat prompt before send
            if (mainApi === 'openai') {
                await eventSource.emit(event_types.CHAT_COMPLETION_PROMPT_READY, {
                    chat: built.chatMessages,
                    dryRun: false,
                });
            }

            const streamEnabled = mainApi === 'openai' ? Boolean(oai.stream_openai) : Boolean(tg.streaming);

            // Prepare placeholder assistant message (for normal / regenerate) so streaming tokens render live
            const genStarted = new Date().toISOString();
            const speakerName = charName;

            if (type === 'normal') {
                const placeholder = ensureSwipes({
                    name: speakerName,
                    is_user: false,
                    is_system: false,
                    send_date: new Date().toLocaleString(),
                    gen_started: genStarted,
                    mes: '',
                    original_avatar: effectiveCharacter?.avatar,
                    extra: { api: mainApi, model: activeModel },
                });
                const nextMessages = [...useChatStore.getState().messages, placeholder];
                targetMsgIndex = nextMessages.length - 1;
                useChatStore.setState({ messages: nextMessages });
            } else if (type === 'regenerate' && targetMsgIndex >= 0) {
                const cur = useChatStore.getState().messages[targetMsgIndex];
                const withSwipe = appendSwipe(cur, '', { api: mainApi, model: activeModel });
                const nextMessages = useChatStore.getState().messages.map((m, i) =>
                    i === targetMsgIndex ? { ...withSwipe, gen_started: genStarted } : m,
                );
                useChatStore.setState({ messages: nextMessages });
            }

            // Build backend request payload
            let response: Response;
            if (mainApi === 'openai') {
                const generateData: Record<string, unknown> = {
                    messages: built.chatMessages,
                    model: activeModel || 'gpt-4o',
                    temperature: Number(oai.temp),
                    frequency_penalty: Number(oai.frequency_penalty),
                    presence_penalty: Number(oai.presence_penalty),
                    top_p: Number(oai.top_p),
                    max_tokens: Number(oai.openai_max_tokens),
                    stream: streamEnabled,
                    chat_completion_source: oai.chat_completion_source,
                    reverse_proxy: oai.reverse_proxy || undefined,
                    proxy_password: oai.proxy_password || undefined,
                    custom_url: oai.custom_url || undefined,
                    custom_prompt_post_processing: oai.custom_prompt_post_processing || undefined,
                    include_reasoning: Boolean(oai.show_thoughts),
                    reasoning_effort: oai.reasoning_effort || undefined,
                    user_name: userName,
                    char_name: charName,
                    group_names: [],
                };

                if (oai.seed >= 0) {
                    generateData.seed = oai.seed;
                }
                if (oai.chat_completion_source === 'custom') {
                    generateData.custom_include_body = substituteParams(oai.custom_include_body || '');
                    generateData.custom_exclude_body = substituteParams(oai.custom_exclude_body || '');
                    generateData.custom_include_headers = substituteParams(oai.custom_include_headers || '');
                }

                await eventSource.emit(event_types.CHAT_COMPLETION_SETTINGS_READY, generateData);
                await eventSource.emit(event_types.GENERATE_AFTER_DATA, generateData, false);
                response = await openChatCompletionGenerate(generateData, controller.signal);
            } else {
                const generateData: Record<string, unknown> = {
                    prompt: built.textPrompt,
                    api_type: tg.type,
                    api_server: connStore.getActiveTextGenUrl(),
                    max_tokens: maxResponseTokens,
                    max_new_tokens: maxResponseTokens,
                    temperature: Number(tg.temp),
                    top_p: Number(tg.top_p),
                    top_k: Number(tg.top_k),
                    min_p: Number(tg.min_p),
                    repetition_penalty: Number(tg.rep_pen),
                    stream: streamEnabled,
                };
                if (tg.seed >= 0) generateData.seed = tg.seed;
                await eventSource.emit(event_types.TEXT_COMPLETION_SETTINGS_READY, generateData);
                await eventSource.emit(event_types.GENERATE_AFTER_DATA, generateData, false);
                response = await openTextCompletionGenerate(generateData, controller.signal);
            }

            let accumulatedText = '';
            let accumulatedReasoning = '';
            let finalUsage: Record<string, unknown> | null = null;

            const applyLiveUpdate = (textSoFar: string, reasoningSoFar: string) => {
                if (type === 'impersonate') {
                    useChatStore.getState().setComposerText(textSoFar);
                    return;
                }
                if (type === 'quiet' || targetMsgIndex < 0) return;

                const fullText = type === 'continue' ? `${continuePrefix}${textSoFar}` : textSoFar;
                useChatStore.setState((state) => ({
                    messages: state.messages.map((m, idx) => {
                        if (idx !== targetMsgIndex) return m;
                        return syncMesToSwipe({
                            ...m,
                            mes: fullText,
                            extra: {
                                ...(m.extra ?? {}),
                                ...(reasoningSoFar ? { reasoning: reasoningSoFar } : {}),
                            },
                        });
                    }),
                }));
            };

            const contentType = response.headers.get('content-type') ?? '';
            const isJsonResponse = contentType.includes('application/json');

            if (streamEnabled && !isJsonResponse && response.body) {
                for await (const sse of readSseStream(response, controller.signal)) {
                    if (sse.data === '[DONE]') break;
                    try {
                        const parsed = JSON.parse(sse.data) as Record<string, unknown>;
                        const delta = extractStreamDelta(parsed);
                        if (delta.usage) finalUsage = delta.usage;
                        else if (parsed.usageMetadata && typeof parsed.usageMetadata === 'object') {
                            finalUsage = { usageMetadata: parsed.usageMetadata };
                        }
                        if (delta.text || delta.reasoning) {
                            accumulatedText += delta.text;
                            accumulatedReasoning += delta.reasoning;
                            applyLiveUpdate(accumulatedText, accumulatedReasoning);
                            await eventSource.emit(event_types.STREAM_TOKEN_RECEIVED, accumulatedText);
                        }
                    } catch {
                        // Ignore non-JSON heartbeat/comment SSE lines
                    }
                }
            } else {
                const json = (await response.json()) as Record<string, unknown>;
                const extracted = extractNonStreamingReply(json);
                accumulatedText = extracted.text;
                accumulatedReasoning = extracted.reasoning;
                if (extracted.usage) finalUsage = extracted.usage;
                else if (json.usageMetadata && typeof json.usageMetadata === 'object') {
                    finalUsage = { usageMetadata: json.usageMetadata };
                }
                applyLiveUpdate(accumulatedText, accumulatedReasoning);
            }

            // Finalize gen_finished, notify listeners (Lorebook Inspector attaches metadata), then persist chat JSONL
            const genFinished = new Date().toISOString();
            if (targetMsgIndex >= 0 && type !== 'impersonate' && type !== 'quiet') {
                useChatStore.setState((state) => ({
                    messages: state.messages.map((m, idx) => {
                        if (idx !== targetMsgIndex) return m;
                        return syncMesToSwipe({
                            ...m,
                            gen_finished: genFinished,
                            extra: {
                                ...(m.extra ?? {}),
                                api: mainApi,
                                model: activeModel,
                                ...(accumulatedReasoning ? { reasoning: accumulatedReasoning } : {}),
                            },
                        });
                    }),
                }));
                if (type === 'regenerate') {
                    await eventSource.emit(event_types.MESSAGE_SWIPED, targetMsgIndex, type);
                } else {
                    await eventSource.emit(event_types.MESSAGE_RECEIVED, targetMsgIndex, type);
                    await eventSource.emit(event_types.CHARACTER_MESSAGE_RENDERED, targetMsgIndex);
                }
                await useChatStore.getState().saveChat();
            } else if (type === 'impersonate') {
                await eventSource.emit(event_types.IMPERSONATE_READY, accumulatedText);
            }

            set({ isGenerating: false, generationType: null, lastUsage: finalUsage });
            activeAbortController = null;
            await eventSource.emit(event_types.GENERATION_ENDED, useChatStore.getState().messages.length);
            return accumulatedText;
        } catch (error) {
            const aborted = controller.signal.aborted || (error instanceof Error && error.name === 'AbortError');
            if (aborted) {
                // Keep whatever partial text already streamed (matching uxplus / SillyTavern behavior!)
                if (type !== 'impersonate' && type !== 'quiet') {
                    await useChatStore.getState().saveChat();
                }
                useUiStore.getState().pushToast('info', 'Generation stopped.', 'Generate');
            } else {
                const msg = error instanceof Error ? error.message : String(error);
                useUiStore.getState().pushToast('error', msg, 'Generation failed');
            }
            set({ isGenerating: false, generationType: null });
            activeAbortController = null;
            await eventSource.emit(event_types.GENERATION_ENDED, useChatStore.getState().messages.length);
            return '';
        }
    },
}));

// Wire STscript /trigger, /continue, /regenerate, /impersonate commands to the Generation store
registerGenerationCommandHook(async (mode, prompt) => {
    return useGenerationStore.getState().generate(mode, { quietPrompt: prompt });
});
