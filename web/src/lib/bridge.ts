'use client';

/**
 * Compatibility bridge exposing `window.SillyTavern.getContext()` backed directly
 * by the Next.js Zustand stores and core TypeScript engines.
 * Updated for Milestone 1 with live chat, character, group, swipe, and persona APIs.
 */

import { getCharacterThumbnailUrl, getRequestHeaders } from '@/lib/api';
import { eventSource, event_types } from '@/lib/events';
import { addLocaleData, getCurrentLocale, t, translate } from '@/lib/i18n';
import { accountStorage } from '@/lib/storage';
import { useCharacterStore } from '@/stores/useCharacterStore';
import { useChatStore } from '@/stores/useChatStore';
import { usePersonaStore } from '@/stores/usePersonaStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

export interface SillyTavernBridgeContext {
    accountStorage: typeof accountStorage;
    eventSource: typeof eventSource;
    eventTypes: typeof event_types;
    event_types: typeof event_types;
    getRequestHeaders: typeof getRequestHeaders;
    saveSettingsDebounced: () => void;
    powerUserSettings: ReturnType<typeof useSettingsStore.getState>['powerUser'];
    extensionSettings: ReturnType<typeof useSettingsStore.getState>['extensionSettings'];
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
