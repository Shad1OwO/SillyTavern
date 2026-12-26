'use client';

/**
 * Compatibility bridge exposing `window.SillyTavern.getContext()` backed directly
 * by the Next.js Zustand stores and core TypeScript engines.
 * Updated through Milestone 2 with live generation, macros, variables, slash commands,
 * extension prompt injection, and API/preset settings.
 */

import { getCharacterThumbnailUrl, getRequestHeaders } from '@/lib/api';
import { eventSource, event_types } from '@/lib/events';
import { addLocaleData, getCurrentLocale, t, translate } from '@/lib/i18n';
import {
    MacrosParser,
    addGlobalVariable,
    addLocalVariable,
    deleteGlobalVariable,
    deleteLocalVariable,
    getGlobalVariable,
    getLocalVariable,
    macros,
    setGlobalVariable,
    setLocalVariable,
    substituteParams,
} from '@/lib/macros';
import { useLorebookInspectorStore } from '@/lib/lorebook-inspector';
import { usePromptCacheStore } from '@/lib/prompt-cache-optimizer';
import {
    applyConnectionProfile,
    getConnectionManagerSettings,
} from '@/lib/extensions/connection-profiles';
import {
    generateImagePrompt,
    speakText,
    stopTtsPlayback,
    translateText,
    useExpressionsStore,
} from '@/lib/extensions/media-extensions';
import {
    countTokensOnServer,
    summarizeActiveChat,
} from '@/lib/extensions/memory-vectors';
import { useQuickReplyStore } from '@/lib/extensions/quick-replies';
import { applyRegexScripts, regex_placement } from '@/lib/extensions/regex-engine';
import { SlashCommandParser, executeSlashCommands } from '@/lib/slash-commands';
import { accountStorage } from '@/lib/storage';
import { useBackgroundStore } from '@/stores/useBackgroundStore';
import { useCharacterStore } from '@/stores/useCharacterStore';
import { useChatStore } from '@/stores/useChatStore';
import { useConnectionStore } from '@/stores/useConnectionStore';
import {
    registerBeforePromptHook,
    setExtensionPrompt,
    useGenerationStore,
    type GenerationType,
} from '@/stores/useGenerationStore';
import { usePersonaStore } from '@/stores/usePersonaStore';
import { useScriptsStore } from '@/stores/useScriptsStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';
import { useWorldInfoStore } from '@/stores/useWorldInfoStore';

export interface SillyTavernBridgeContext {
    accountStorage: typeof accountStorage;
    eventSource: typeof eventSource;
    eventTypes: typeof event_types;
    event_types: typeof event_types;
    getRequestHeaders: typeof getRequestHeaders;
    saveSettingsDebounced: () => void;
    powerUserSettings: ReturnType<typeof useSettingsStore.getState>['powerUser'];
    extensionSettings: ReturnType<typeof useSettingsStore.getState>['extensionSettings'];
    chatCompletionSettings: ReturnType<ReturnType<typeof useConnectionStore.getState>['getOaiSettings']>;
    textCompletionSettings: ReturnType<ReturnType<typeof useConnectionStore.getState>['getTextGenSettings']>;
    mainApi: ReturnType<ReturnType<typeof useConnectionStore.getState>['getMainApi']>;
    characters: ReturnType<typeof useCharacterStore.getState>['characters'];
    groups: ReturnType<typeof useCharacterStore.getState>['groups'];
    chat: ReturnType<typeof useChatStore.getState>['messages'];
    chatMetadata: ReturnType<typeof useChatStore.getState>['metadata'];
    characterId: number | undefined;
    groupId: string | null;
    chatId: string | null;
    name1: string;
    name2: string;
    onlineStatus: string;
    isGenerating: boolean;
    generate: (type?: GenerationType, options?: { quietPrompt?: string; forceCharAvatar?: string }) => Promise<string>;
    stopGeneration: () => void;
    setExtensionPrompt: typeof setExtensionPrompt;
    registerBeforePromptHook: typeof registerBeforePromptHook;
    substituteParams: typeof substituteParams;
    macros: typeof macros;
    MacrosParser: typeof MacrosParser;
    SlashCommandParser: typeof SlashCommandParser;
    executeSlashCommands: typeof executeSlashCommands;
    executeSlashCommandsWithOptions: (script: string) => ReturnType<typeof executeSlashCommands>;
    variables: {
        local: {
            get: typeof getLocalVariable;
            set: typeof setLocalVariable;
            add: typeof addLocalVariable;
            del: typeof deleteLocalVariable;
        };
        global: {
            get: typeof getGlobalVariable;
            set: typeof setGlobalVariable;
            add: typeof addGlobalVariable;
            del: typeof deleteGlobalVariable;
        };
    };
    loadWorldInfo: ReturnType<typeof useWorldInfoStore.getState>['loadBook'];
    saveWorldInfo: ReturnType<typeof useWorldInfoStore.getState>['saveBook'];
    worldInfoSettings: ReturnType<ReturnType<typeof useWorldInfoStore.getState>['getGlobalSettings']>;
    scripts: ReturnType<typeof useScriptsStore.getState>['scripts'];
    openLorebookInspector: () => void;
    openPromptCacheDashboard: () => void;
    getCurrentChatId: () => string | null;
    openCharacterChat: (fileName: string) => Promise<void>;
    openGroupChat: (groupId: string, chatId?: string) => Promise<void>;
    selectCharacterById: (index: number) => Promise<void>;
    saveChat: () => Promise<boolean>;
    clearChat: () => void;
    deleteMessage: (index: number) => Promise<void>;
    getThumbnailUrl: (type: 'avatar' | 'persona', file: string) => string;
    getWorldInfoNames: () => string[];
    swipe: {
        left: (index?: number) => Promise<void>;
        right: (index?: number) => Promise<void>;
        to: (index: number, target: number) => Promise<void>;
    };
    characterCards: {
        import: (files: File[]) => Promise<string[]>;
    };
    chatInput: {
        send: (text?: string) => Promise<void>;
        attachFiles: (files: File[]) => Promise<void>;
        getFiles: () => ReturnType<typeof useChatStore.getState>['pendingAttachments'];
        clearFiles: () => void;
    };
    t: typeof t;
    translate: typeof translate;
    getCurrentLocale: typeof getCurrentLocale;
    addLocaleData: typeof addLocaleData;
    applyRegexScripts: typeof applyRegexScripts;
    regex_placement: typeof regex_placement;
    quickReplies: {
        getSets: () => ReturnType<typeof useQuickReplyStore.getState>['sets'];
        execute: ReturnType<typeof useQuickReplyStore.getState>['executeQuickReply'];
    };
    connectionProfiles: {
        getSettings: typeof getConnectionManagerSettings;
        apply: typeof applyConnectionProfile;
    };
    speakText: typeof speakText;
    stopTtsPlayback: typeof stopTtsPlayback;
    translateText: typeof translateText;
    countTokensOnServer: typeof countTokensOnServer;
    summarizeActiveChat: typeof summarizeActiveChat;
    generateImagePrompt: typeof generateImagePrompt;
    setExpression: (label: string) => void;
    applyBackground: (filename: string, options?: { lockToChat?: boolean }) => void;
    uiRuntime: 'nextjs';
}

declare global {
    interface Window {
        SillyTavern?: {
            getContext: () => SillyTavernBridgeContext;
            libs?: Record<string, unknown>;
        };
    }
}

export function getBridgeContext(): SillyTavernBridgeContext {
    const settingsState = useSettingsStore.getState();
    const charState = useCharacterStore.getState();
    const chatState = useChatStore.getState();
    const connState = useConnectionStore.getState();
    const genState = useGenerationStore.getState();
    const personaState = usePersonaStore.getState();
    const uiState = useUiStore.getState();

    const charIdx = chatState.characterAvatar
        ? charState.characters.findIndex((c) => c.avatar === chatState.characterAvatar)
        : -1;
    const activeChar = charIdx >= 0 ? charState.characters[charIdx] : null;
    const activeGroup = chatState.groupId ? charState.groups.find((g) => g.id === chatState.groupId) : null;

    return {
        accountStorage,
        eventSource,
        eventTypes: event_types,
        event_types,
        getRequestHeaders,
        saveSettingsDebounced: settingsState.saveDebounced,
        powerUserSettings: settingsState.powerUser,
        extensionSettings: settingsState.extensionSettings,
        chatCompletionSettings: connState.getOaiSettings(),
        textCompletionSettings: connState.getTextGenSettings(),
        mainApi: connState.getMainApi(),
        characters: charState.characters,
        groups: charState.groups,
        chat: chatState.messages,
        chatMetadata: chatState.metadata,
        characterId: charIdx >= 0 ? charIdx : undefined,
        groupId: chatState.groupId,
        chatId: chatState.chatId,
        name1: personaState.getActivePersonaName(),
        name2: activeChar?.name ?? activeGroup?.name ?? '',
        onlineStatus: uiState.onlineStatus,
        isGenerating: genState.isGenerating,
        generate: (type, options) => useGenerationStore.getState().generate(type, options),
        stopGeneration: () => useGenerationStore.getState().stopGeneration(),
        setExtensionPrompt,
        registerBeforePromptHook,
        substituteParams,
        macros,
        MacrosParser,
        SlashCommandParser,
        executeSlashCommands,
        executeSlashCommandsWithOptions: (script) => executeSlashCommands(script),
        variables: {
            local: {
                get: getLocalVariable,
                set: setLocalVariable,
                add: addLocalVariable,
                del: deleteLocalVariable,
            },
            global: {
                get: getGlobalVariable,
                set: setGlobalVariable,
                add: addGlobalVariable,
                del: deleteGlobalVariable,
            },
        },
        loadWorldInfo: (name, forceReload) => useWorldInfoStore.getState().loadBook(name, forceReload),
        saveWorldInfo: (name, data) => useWorldInfoStore.getState().saveBook(name, data),
        worldInfoSettings: useWorldInfoStore.getState().getGlobalSettings(),
        scripts: useScriptsStore.getState().scripts,
        openLorebookInspector: () => useLorebookInspectorStore.getState().setOpen(true),
        openPromptCacheDashboard: () => usePromptCacheStore.getState().setDashboardOpen(true),
        getCurrentChatId: () => useChatStore.getState().chatId,
        openCharacterChat: async (fileName: string) => {
            const avatar = useChatStore.getState().characterAvatar;
            if (avatar) {
                await useChatStore.getState().openCharacterChat(avatar, fileName);
            }
        },
        openGroupChat: async (groupId: string, chatId?: string) => {
            await useChatStore.getState().openGroupChat(groupId, chatId);
        },
        selectCharacterById: async (index: number) => {
            const target = useCharacterStore.getState().characters[index];
            if (target) {
                await useChatStore.getState().openCharacterChat(target.avatar);
            }
        },
        saveChat: () => useChatStore.getState().saveChat(),
        clearChat: () => useChatStore.getState().closeToWelcome(),
        deleteMessage: (index: number) => useChatStore.getState().deleteMessage(index),
        getThumbnailUrl: (type, file) =>
            type === 'persona'
                ? `/thumbnail?type=persona&file=${encodeURIComponent(file)}`
                : getCharacterThumbnailUrl(file),
        getWorldInfoNames: () => [...settingsState.worldNames],
        swipe: {
            left: async (index) => {
                const s = useChatStore.getState();
                const targetIdx = index ?? s.messages.length - 1;
                if (targetIdx >= 0) await s.swipeMessage(targetIdx, 'left');
            },
            right: async (index) => {
                const s = useChatStore.getState();
                const targetIdx = index ?? s.messages.length - 1;
                if (targetIdx >= 0) await s.swipeMessage(targetIdx, 'right');
            },
            to: async (index, target) => {
                await useChatStore.getState().swipeMessage(index, target);
            },
        },
        characterCards: {
            import: (files) => useCharacterStore.getState().importDroppedFiles(files, { allowLorebooks: false }),
        },
        chatInput: {
            send: (text) => useChatStore.getState().sendUserMessage(text),
            attachFiles: (files) => useChatStore.getState().attachFiles(files),
            getFiles: () => useChatStore.getState().pendingAttachments,
            clearFiles: () => useChatStore.getState().clearPendingAttachments(),
        },
        t,
        translate,
        getCurrentLocale,
        addLocaleData,
        applyRegexScripts,
        regex_placement,
        quickReplies: {
            getSets: () => useQuickReplyStore.getState().sets,
            execute: (item) => useQuickReplyStore.getState().executeQuickReply(item),
        },
        connectionProfiles: {
            getSettings: getConnectionManagerSettings,
            apply: applyConnectionProfile,
        },
        speakText,
        stopTtsPlayback,
        translateText,
        countTokensOnServer,
        summarizeActiveChat,
        generateImagePrompt,
        setExpression: (label) => useExpressionsStore.getState().setActiveExpression(label),
        applyBackground: (filename, options) => useBackgroundStore.getState().applyBackground(filename, options),
        uiRuntime: 'nextjs',
    };
}

export function installSillyTavernBridge(): void {
    if (typeof window === 'undefined') return;
    window.SillyTavern = {
        ...(window.SillyTavern ?? {}),
        getContext: getBridgeContext,
    };
}
