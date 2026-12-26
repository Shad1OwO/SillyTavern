'use client';

/**
 * Wires World Info, Dedicated JS Scripts, Lorebook Inspector, and Prompt Cache Optimizer
 * cleanly into `useGenerationStore`, `eventSource`, and `SlashCommandParser`.
 */

import { eventSource, event_types } from '@/lib/events';
import {
    LOREBOOK_BACKGROUND_KEY,
    LOREBOOK_MESSAGE_KEY,
    buildLorebookRecord,
    clearPendingLorebookRecord,
    finalizePendingForRequest,
    getPendingLorebookRecord,
    setPendingLorebookRecord,
    useLorebookInspectorStore,
    type LorebookRecord,
} from '@/lib/lorebook-inspector';
import {
    STREAM_USAGE_SOURCES,
    classifyBreak,
    compareRequests,
    describeBreak,
    extractCacheUsage,
    formatPercent,
    getHitRate,
    getStableCacheKey,
    markCacheControl,
    mergeUsageIntoIncludeBody,
    moveEntry,
    normalizeMoveDepth,
    shouldMoveEntry,
    toSegments,
    usePromptCacheStore,
    type PromptEntryRef,
    type PromptSegment,
} from '@/lib/prompt-cache-optimizer';
import { buildScriptContext, runTriggeredScripts } from '@/lib/scripts-engine';
import { clearScriptOverrides } from '@/lib/scripts-sandbox';
import { SlashCommandParser } from '@/lib/slash-commands';
import { syncMesToSwipe } from '@/lib/swipes';
import {
    convertCharacterBook,
    scanWorldInfo,
    type WorldInfoData,
    type WorldInfoEntry,
} from '@/lib/world-info-engine';
import {
    applyConnectionProfile,
    getConnectionManagerSettings,
} from '@/lib/extensions/connection-profiles';
import {
    generateImagePrompt,
    getTtsSettings,
    speakText,
    translateText,
    useExpressionsStore,
} from '@/lib/extensions/media-extensions';
import {
    getMemorySettings,
    queryAndInjectVectors,
    summarizeActiveChat,
    syncMemoryExtensionPrompt,
} from '@/lib/extensions/memory-vectors';
import { useQuickReplyStore } from '@/lib/extensions/quick-replies';
import { useBackgroundStore } from '@/stores/useBackgroundStore';
import { useCharacterStore } from '@/stores/useCharacterStore';
import { useChatStore } from '@/stores/useChatStore';
import { useConnectionStore } from '@/stores/useConnectionStore';
import { registerBeforePromptHook, useGenerationStore } from '@/stores/useGenerationStore';
import { usePersonaStore } from '@/stores/usePersonaStore';
import { useScriptsStore } from '@/stores/useScriptsStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';
import { useWorldInfoStore } from '@/stores/useWorldInfoStore';

interface PrevRequestSnapshot {
    chatKey: string;
    segments: PromptSegment[];
    entries: PromptEntryRef[];
    chatTexts: string[];
    depth: number;
}

let initialized = false;
let previousRequest: PrevRequestSnapshot | null = null;

function getChatTrackingKey(): string {
    const chat = useChatStore.getState();
    return `${chat.characterAvatar ?? chat.groupId ?? 'none'}::${chat.chatId ?? 'default'}`;
}

export function initMilestone3Hooks(): void {
    if (initialized) return;
    initialized = true;

    // 1. Register unified BeforePromptHook (World Info scan + Dedicated JS Scripts)
    registerBeforePromptHook(async (ctx) => {
        const wiStore = useWorldInfoStore.getState();
        const scriptsStore = useScriptsStore.getState();
        const chatStore = useChatStore.getState();
        const personaStore = usePersonaStore.getState();
        const settingsStore = useSettingsStore.getState();

        const wiSettings = wiStore.getGlobalSettings();
        const personaAvatar = personaStore.getActivePersonaAvatar();
        const personaDescObj = settingsStore.powerUser.persona_descriptions?.[personaAvatar];
        const personaDescription = personaDescObj?.description ?? settingsStore.powerUser.persona_description ?? '';
        const personaBookName = personaDescObj?.lorebook ?? '';

        const chatBookName = typeof chatStore.metadata.world_info === 'string' ? chatStore.metadata.world_info : '';
        const charPrimaryBook = ctx.character?.data?.extensions?.world ?? '';
        const charExtraBooksRaw = (settingsStore.rawSettings.world_info as { charLore?: Array<{ name?: string; extraBooks?: string[] }> } | undefined)?.charLore;
        const charFileStem = ctx.character?.avatar ? ctx.character.avatar.replace(/\.[^.]+$/, '') : '';
        const charExtraBookNames =
            charExtraBooksRaw?.find((c) => c.name === charFileStem)?.extraBooks ?? [];

        const loadNamedBooks = async (names: string[]): Promise<Array<{ name: string; data: WorldInfoData }>> => {
            const unique = Array.from(new Set(names.filter(Boolean)));
            const out: Array<{ name: string; data: WorldInfoData }> = [];
            for (const name of unique) {
                const data = await wiStore.loadBook(name);
                if (data) out.push({ name, data });
            }
            return out;
        };

        const [globalBooks, characterBooks, personaBooks, chatBooks] = await Promise.all([
            loadNamedBooks(wiSettings.globalSelect),
            loadNamedBooks([charPrimaryBook, ...charExtraBookNames]),
            loadNamedBooks(personaBookName ? [personaBookName] : []),
            loadNamedBooks(chatBookName ? [chatBookName] : []),
        ]);

        // Also include Character V2 embedded character_book when no external primary book replaces it
        const embeddedBook = ctx.character?.data?.character_book as { entries?: Array<Record<string, unknown>> } | undefined;
        if (embeddedBook && Array.isArray(embeddedBook.entries) && embeddedBook.entries.length > 0 && !charPrimaryBook) {
            characterBooks.push({
                name: `${ctx.character?.name ?? 'Character'} (embedded)`,
                data: convertCharacterBook(embeddedBook),
            });
        }

        // Character tag IDs from tag_map (for 1.20.1 Character/Tag/Persona filter)
        const tagMap = settingsStore.rawSettings.tag_map ?? {};
        const characterTags = ctx.character?.avatar && Array.isArray(tagMap[ctx.character.avatar])
            ? tagMap[ctx.character.avatar]
            : [];

        const wiScan = await scanWorldInfo({
            books: {
                global: globalBooks,
                character: characterBooks,
                persona: personaBooks,
                chat: chatBooks,
            },
            settings: wiSettings,
            messages: ctx.messages,
            metadata: chatStore.metadata,
            character: ctx.character,
            characterTags,
            personaAvatar,
            personaDescription,
            trigger: ctx.type,
            maxContext: ctx.maxContext,
            isDryRun: ctx.isDryRun,
        });

        if (!ctx.isDryRun) {
            setPendingLorebookRecord(wiScan.sentEntries, ctx.type);
            if (wiScan.updatedTimedEffects) {
                await useChatStore.getState().updateMetadata({ timedWorldInfo: wiScan.updatedTimedEffects });
            }
        }

        // Run Dedicated JS Scripts
        if (!scriptsStore.loaded) {
            await scriptsStore.loadAll();
        }
        const allScripts = useScriptsStore.getState().scripts;
        let characterOverrides:
            | Partial<Record<'description' | 'personality' | 'scenario' | 'mes_example' | 'creator_notes', string>>
            | undefined;

        if (allScripts.length > 0) {
            const scriptCtx = buildScriptContext({
                character: ctx.character,
                messages: ctx.messages,
                metadata: useChatStore.getState().metadata,
                userName: personaStore.getActivePersonaName(),
                personaDescription,
            });
            const scriptOut = await runTriggeredScripts(allScripts, scriptCtx, ctx.messages, ctx.isDryRun);
            if (scriptOut.overrides?.character) {
                characterOverrides = scriptOut.overrides.character;
            }
            if (scriptOut.variables !== null && !ctx.isDryRun) {
                await useChatStore.getState().updateMetadata({ scriptVariables: scriptOut.variables });
            }
            for (const r of scriptOut.results) {
                if (!r.ok && !ctx.isDryRun) {
                    useUiStore.getState().pushToast('error', `Script "${r.uid}" failed: ${r.error}`, 'Scripts');
                }
            }
        }

        // Sync Memory summary and optional Vector RAG context before prompt assembly
        syncMemoryExtensionPrompt();
        if (!ctx.isDryRun) {
            await queryAndInjectVectors();
        }

        return {
            worldInfoBefore: wiScan.worldInfoBefore,
            worldInfoAfter: wiScan.worldInfoAfter,
            worldInfoDepth: wiScan.worldInfoDepth,
            anBefore: wiScan.anBefore,
            anAfter: wiScan.anAfter,
            emTop: wiScan.emTop,
            emBottom: wiScan.emBottom,
            outletEntries: wiScan.outletEntries,
            characterOverrides,
        };
    });

    // 2. Prompt Cache Optimizer: dynamic lorebook entry mover on WORLDINFO_SCAN_DONE
    eventSource.on(event_types.WORLDINFO_SCAN_DONE, (payload: unknown) => {
        const pcoStore = usePromptCacheStore.getState();
        const settings = pcoStore.getSettings();
        if (!settings.enabled || !settings.moveLorebookEntries) {
            pcoStore.setLastMovedCount(0);
            return;
        }
        const entries = (payload as { activated?: { entries?: Map<string, WorldInfoEntry> } } | null)?.activated?.entries;
        if (!(entries instanceof Map)) return;

        const depth = normalizeMoveDepth(settings.moveDepth);
        let moved = 0;
        for (const [key, entry] of entries) {
            if (entry?.pcoMoved || !shouldMoveEntry(entry)) continue;
            entries.set(key, moveEntry(entry, depth));
            moved += 1;
        }
        pcoStore.setLastMovedCount(moved);
    });

    // 3. Prompt Cache Optimizer: Anthropic cache_control breakpoints on Custom endpoints
    eventSource.on(event_types.CHAT_COMPLETION_PROMPT_READY, (payload: unknown) => {
        const eventData = payload as { chat?: Array<{ role?: string; content?: unknown }>; dryRun?: boolean } | null;
        const pco = usePromptCacheStore.getState().getSettings();
        if (!pco.enabled || !eventData || eventData.dryRun || !pco.claudeCacheBreakpoints) return;
        const source = useConnectionStore.getState().getOaiSettings().chat_completion_source;
        if (!(source === 'custom' && pco.forceCustom)) return;
        if (Array.isArray(eventData.chat)) {
            markCacheControl(eventData.chat, pco.cacheDepth);
        }
    });

    // 4. Prompt Cache Optimizer: prompt_cache_key, retention, stream_options.include_usage, custom_include_body
    eventSource.on(event_types.CHAT_COMPLETION_SETTINGS_READY, (payload: unknown) => {
        const generateData = payload as Record<string, unknown> | null;
        if (!generateData || typeof generateData !== 'object') return;
        const pco = usePromptCacheStore.getState().getSettings();
        if (!pco.enabled) return;

        const source = String(
            generateData.chat_completion_source ?? useConnectionStore.getState().getOaiSettings().chat_completion_source,
        );
        const isOpenAI = source === 'openai';
        const customAllowed = source === 'custom' && pco.forceCustom;

        if (pco.sendPromptCacheKey && (isOpenAI || customAllowed) && !generateData.prompt_cache_key) {
            const chat = useChatStore.getState();
            generateData.prompt_cache_key = getStableCacheKey(chat.chatId, chat.characterAvatar ?? chat.groupId ?? '');
            if (pco.extendedRetention) {
                generateData.prompt_cache_retention = '24h';
            }
        }

        if (pco.requestStreamUsage && generateData.stream && STREAM_USAGE_SOURCES.has(source)) {
            const existing = (generateData.stream_options && typeof generateData.stream_options === 'object'
                ? generateData.stream_options
                : {}) as Record<string, unknown>;
            generateData.stream_options = { ...existing, include_usage: true };
        }

        if (pco.requestCustomUsage && generateData.stream && source === 'custom') {
            generateData.custom_include_body = mergeUsageIntoIncludeBody(String(generateData.custom_include_body ?? ''));
        }

        // Attach registered extension function tools when Chat Completion tool calling is available
        const ctxTools = typeof window !== 'undefined' ? window.SillyTavern?.getContext?.().ToolManager : undefined;
        if (ctxTools?.canPerformToolCalls() && !generateData.tools) {
            generateData.tools = ctxTools.getTools().map((tool) => ({
                type: 'function',
                function: {
                    name: tool.name,
                    description: tool.description,
                    parameters: tool.parameters,
                },
            }));
        }
    });

    // 5. Lorebook Inspector & Prompt Cache Optimizer request comparison on GENERATE_AFTER_DATA
    eventSource.on(event_types.GENERATE_AFTER_DATA, (generateData: unknown, dryRun: unknown) => {
        const isDryRun = Boolean(dryRun);
        if (isDryRun) return;

        const chatState = useChatStore.getState();
        const pendingBefore = getPendingLorebookRecord();

        // Lorebook Inspector: mark which entries appear in outgoing request & store chat-level records
        const finalized = finalizePendingForRequest(generateData, chatState.messages, chatState.metadata, isDryRun);
        if (finalized.chatLevelUpdated) {
            void useChatStore.getState().updateMetadata({
                [LOREBOOK_BACKGROUND_KEY]: finalized.chatLevelUpdated,
            });
        }

        // Prompt Cache Optimizer: compare outgoing request with previous request for same chat
        const pcoStore = usePromptCacheStore.getState();
        const pcoSettings = pcoStore.getSettings();
        if (pcoSettings.enabled && pcoSettings.trackCacheStats && generateData && typeof generateData === 'object') {
            const data = generateData as Record<string, unknown>;
            const promptPayload = Array.isArray(data.messages)
                ? data.messages
                : Array.isArray(data.prompt)
                    ? data.prompt
                    : typeof data.prompt === 'string'
                        ? data.prompt
                        : [];
            const curSegments = toSegments(promptPayload);
            const curEntries: PromptEntryRef[] = (pendingBefore?.entries ?? []).map((e) => ({
                world: e.world,
                uid: e.uid,
                title: e.title,
                content: e.content,
            }));
            const curChatTexts = chatState.messages.map((m) => String(m.mes ?? ''));
            const chatKey = getChatTrackingKey();
            const curDepth = Math.max(
                pcoSettings.moveLorebookEntries ? normalizeMoveDepth(pcoSettings.moveDepth) : 0,
                typeof chatState.metadata.note_depth === 'number' ? chatState.metadata.note_depth : 4,
            );

            if (previousRequest && previousRequest.chatKey === chatKey) {
                const comparison = compareRequests(previousRequest.segments, curSegments);
                const report = classifyBreak(previousRequest.segments, curSegments, comparison, {
                    prevEntries: previousRequest.entries,
                    curEntries,
                    prevChatTexts: previousRequest.chatTexts,
                    curChatTexts,
                    depth: previousRequest.depth,
                });
                pcoStore.recordComparison(comparison, report);
            } else {
                pcoStore.recordComparison(null, null);
            }

            previousRequest = {
                chatKey,
                segments: curSegments,
                entries: curEntries,
                chatTexts: curChatTexts,
                depth: curDepth,
            };
        }
    });

    // 6. Lorebook Inspector: attach verified record onto assistant message & active swipe
    const attachToMessage = (messageIdxRaw: unknown) => {
        const messageIdx = Number(messageIdxRaw);
        if (!Number.isInteger(messageIdx) || messageIdx < 0) return;
        const pending = getPendingLorebookRecord();
        if (!pending) return;

        const state = useChatStore.getState();
        const msg = state.messages[messageIdx];
        if (!msg || msg.is_user) return;

        const record = buildLorebookRecord(state.messages, messageIdx);
        if (!record) return;

        const existing = msg.extra?.[LOREBOOK_MESSAGE_KEY];
        const records: LorebookRecord[] =
            pending.trigger === 'continue' && Array.isArray(existing)
                ? [...(existing as LorebookRecord[]), record]
                : [record];

        useChatStore.setState((cur) => ({
            messages: cur.messages.map((m, idx) => {
                if (idx !== messageIdx) return m;
                return syncMesToSwipe({
                    ...m,
                    extra: {
                        ...(m.extra ?? {}),
                        [LOREBOOK_MESSAGE_KEY]: records,
                    },
                });
            }),
        }));
        clearPendingLorebookRecord();
    };

    eventSource.on(event_types.MESSAGE_RECEIVED, attachToMessage);
    eventSource.on(event_types.MESSAGE_SWIPED, attachToMessage);

    // Milestone 4: Auto-TTS, Expression classification, and Auto-Summarize on incoming AI messages
    eventSource.on(event_types.MESSAGE_RECEIVED, (messageIdxRaw: unknown) => {
        const messageIdx = Number(messageIdxRaw);
        if (!Number.isInteger(messageIdx) || messageIdx < 0) return;
        const chatState = useChatStore.getState();
        const msg = chatState.messages[messageIdx];
        if (!msg || msg.is_user || !msg.mes?.trim()) return;

        const tts = getTtsSettings();
        if (tts.enabled && tts.auto_generation) {
            void speakText(msg.mes);
        }

        void useExpressionsStore.getState().classifyAndSetExpression(msg.mes);

        const mem = getMemorySettings();
        const genType = useGenerationStore.getState().generationType;
        if (mem.enabled && mem.autoSummarize && mem.everyNMessages > 0 && genType !== 'quiet') {
            const visibleCount = chatState.messages.filter((m) => !m.is_system).length;
            if (visibleCount > 0 && visibleCount % mem.everyNMessages === 0) {
                void summarizeActiveChat();
            }
        }
    });

    eventSource.on(event_types.SETTINGS_LOADED, () => {
        useQuickReplyStore.getState().syncSetsFromSettingsBundle(useSettingsStore.getState().quickReplyPresets);
        useBackgroundStore.getState().syncActiveBackgroundFromState();
    });

    // 7. Reset per-generation transient state & record cache usage
    eventSource.on(event_types.GENERATION_STARTED, (_type: unknown, _opts: unknown, dryRun: unknown) => {
        if (dryRun) return;
        clearPendingLorebookRecord();
        clearScriptOverrides();
    });

    eventSource.on(event_types.GENERATION_ENDED, () => {
        clearScriptOverrides();
        const usagePayload = useGenerationStore.getState().lastUsage;
        const pcoStore = usePromptCacheStore.getState();
        const settings = pcoStore.getSettings();
        if (!settings.enabled || !settings.trackCacheStats) return;

        const parsedUsage = extractCacheUsage(usagePayload);
        pcoStore.recordUsage(getChatTrackingKey(), parsedUsage);

        if (settings.showToasts && parsedUsage?.cacheAware) {
            const pct = formatPercent(getHitRate(parsedUsage));
            useUiStore
                .getState()
                .pushToast(
                    'info',
                    `Cached ${parsedUsage.cachedTokens}/${parsedUsage.promptTokens} tokens (${pct}).`,
                    'Prompt Cache',
                );
        }
    });

    eventSource.on(event_types.CHAT_CHANGED, () => {
        clearPendingLorebookRecord();
        clearScriptOverrides();
        previousRequest = null;

        useBackgroundStore.getState().syncActiveBackgroundFromState();
        syncMemoryExtensionPrompt();

        const chatState = useChatStore.getState();
        const activeChar = chatState.characterAvatar
            ? useCharacterStore.getState().characters.find((c) => c.avatar === chatState.characterAvatar)
            : null;
        void useExpressionsStore.getState().loadSpritesForCharacter(activeChar?.name ?? '');
    });

    // 8. Register Milestone 3 & 4 STscript commands
    SlashCommandParser.addCommandObject({
        name: 'lorebook-inspector',
        aliases: ['wi-inspector'],
        helpString: 'Opens the Lorebook Inspector for the current chat.',
        callback: () => {
            useLorebookInspectorStore.getState().setOpen(true);
            return '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'cache-stats',
        helpString: 'Shows Prompt Cache Optimizer statistics and opens the cache dashboard.',
        callback: () => {
            const store = usePromptCacheStore.getState();
            store.setDashboardOpen(true);
            const sessionRate = formatPercent(getHitRate(store.sessionStats));
            const breakText = store.lastBreakReport ? describeBreak(store.lastBreakReport) : 'No diff yet';
            return `Session hit rate: ${sessionRate} (${store.sessionStats.requests} reqs). Last diff: ${breakText}`;
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'cache-clear',
        helpString: 'Resets Prompt Cache Optimizer session statistics.',
        callback: () => {
            usePromptCacheStore.getState().resetSessionStats();
            previousRequest = null;
            useUiStore.getState().pushToast('info', 'Session cache statistics cleared.', 'Prompt Cache');
            return '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'wi-list',
        helpString: 'Returns the list of active global World Info lorebooks.',
        callback: () => {
            const active = useWorldInfoStore.getState().getGlobalSettings().globalSelect;
            const out = active.join(', ');
            useUiStore.getState().pushToast('info', out || 'No global lorebooks active.', 'World Info');
            return out;
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'profile',
        helpString: 'Lists or switches Connection Profiles by name.',
        callback: async (_args, value) => {
            const cfg = getConnectionManagerSettings();
            const targetName = String(value ?? '').trim();
            if (!targetName) {
                const names = cfg.profiles.map((p) => p.name).join(', ');
                useUiStore.getState().pushToast('info', names || 'No connection profiles saved.', 'Connection Profiles');
                return names;
            }
            const found = cfg.profiles.find((p) => p.name.toLowerCase() === targetName.toLowerCase());
            if (!found) {
                useUiStore.getState().pushToast('warning', `Profile "${targetName}" not found.`, 'Connection Profiles');
                return '';
            }
            await applyConnectionProfile(found.id, true);
            return found.name;
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'summarize',
        helpString: 'Generates or updates the chat summary via the Summarize extension.',
        callback: async () => summarizeActiveChat(),
    });

    SlashCommandParser.addCommandObject({
        name: 'speak',
        aliases: ['tts'],
        helpString: 'Narrates text using the active Text-to-Speech provider.',
        callback: async (_args, value) => {
            const text = String(value ?? '').trim();
            if (text) await speakText(text);
            return text;
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'imagine',
        aliases: ['sd'],
        helpString: 'Generates an image using the configured Image Generation provider.',
        callback: async (_args, value) => {
            const prompt = String(value ?? '').trim();
            if (!prompt) return '';
            const url = await generateImagePrompt(prompt);
            return url ?? '';
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'translate',
        helpString: 'Translates text using the configured Translate provider.',
        callback: async (args, value) => {
            const text = String(value ?? '').trim();
            if (!text) return '';
            const target = typeof args.target === 'string' ? args.target : undefined;
            const out = await translateText(text, target);
            useUiStore.getState().pushToast('info', out || 'No translation returned.', 'Translate');
            return out;
        },
    });

    SlashCommandParser.addCommandObject({
        name: 'bg',
        helpString: 'Sets or clears the active background image by filename.',
        callback: (_args, value) => {
            const file = String(value ?? '').trim();
            useBackgroundStore.getState().applyBackground(file);
            return file;
        },
    });
}
