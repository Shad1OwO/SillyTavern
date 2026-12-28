'use client';

import { create } from 'zustand';
import type {
    CharacterSummary,
    ChatHeaderLine,
    ChatListItem,
    ChatMessage,
    ChatMetadataMap,
    MessageFileAttachment,
} from '@/types/sillytavern';
import {
    deleteCharacterChat,
    deleteGroupChat,
    editGroup,
    fetchCharacterChat,
    fetchCharacterChats,
    fetchGroupChat,
    fetchRecentChats,
    humanizedDateTime,
    renameChatFile,
    saveCharacterChat,
    saveGroupChat,
    uploadUserFile,
} from '@/lib/api';
import { eventSource, event_types } from '@/lib/events';
import { appendSwipe, deleteActiveSwipe, ensureSwipes, syncMesToSwipe, syncSwipeToMes } from '@/lib/swipes';
import { useCharacterStore } from '@/stores/useCharacterStore';
import { usePersonaStore } from '@/stores/usePersonaStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

export type ChatViewMode = 'welcome' | 'character' | 'group';

export interface ChatStoreState {
    mode: ChatViewMode;
    characterAvatar: string | null;
    groupId: string | null;
    chatId: string | null;

    header: ChatHeaderLine;
    metadata: ChatMetadataMap;
    messages: ChatMessage[];

    recentChats: ChatListItem[];
    entityChats: ChatListItem[];
    loadingChat: boolean;
    loadingRecent: boolean;
    savingChat: boolean;

    editingIndex: number | null;
    bulkEditMode: boolean;
    selectedIndices: number[];
    pendingAttachments: MessageFileAttachment[];
    composerText: string;

    loadRecentChats: () => Promise<void>;
    openCharacterChat: (avatar: string, specificChatFile?: string) => Promise<void>;
    openGroupChat: (groupId: string, specificChatId?: string) => Promise<void>;
    startNewChat: () => Promise<void>;
    switchChat: (fileName: string) => Promise<void>;
    renameCurrentChat: (newName: string) => Promise<boolean>;
    deleteChatFile: (fileName: string) => Promise<boolean>;
    createBranchAt: (messageIndex: number, switchToBranch?: boolean) => Promise<string | null>;
    backToParentChat: () => Promise<void>;
    closeToWelcome: () => void;

    saveChat: (options?: { force?: boolean; newChat?: boolean }) => Promise<boolean>;
    sendUserMessage: (text?: string) => Promise<void>;
    appendAssistantMessage: (name: string, text: string, extra?: ChatMessage['extra']) => Promise<void>;
    editMessage: (index: number, nextMes: string, nextReasoning?: string) => Promise<void>;
    toggleHideMessage: (index: number) => Promise<void>;
    deleteMessage: (index: number, deleteFollowing?: boolean) => Promise<void>;
    swipeMessage: (index: number, target: 'left' | 'right' | number) => Promise<void>;
    addMessageSwipe: (index: number, content: string) => Promise<void>;
    deleteMessageSwipe: (index: number) => Promise<void>;
    updateMetadata: (patch: Partial<ChatMetadataMap>) => Promise<void>;

    setComposerText: (text: string) => void;
    setEditingIndex: (index: number | null) => void;
    toggleBulkEdit: () => void;
    toggleSelectIndex: (index: number) => void;
    clearSelection: () => void;
    deleteSelectedMessages: () => Promise<void>;
    toggleHideSelectedMessages: () => Promise<void>;
    attachFiles: (files: File[]) => Promise<void>;
    removePendingAttachment: (index: number) => void;
    clearPendingAttachments: () => void;
}

function stripJsonlExt(fileName: string): string {
    return fileName.replace(/\.jsonl$/i, '');
}

function generateUuid(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function parseRawChatPayload(raw: unknown[]): {
    header: ChatHeaderLine;
    metadata: ChatMetadataMap;
    messages: ChatMessage[];
} {
    if (!Array.isArray(raw) || raw.length === 0) {
        return {
            header: { chat_metadata: { integrity: generateUuid() } },
            metadata: { integrity: generateUuid() },
            messages: [],
        };
    }

    const first = raw[0] as Record<string, unknown>;
    const isHeader =
        first &&
        typeof first === 'object' &&
        ('chat_metadata' in first || 'user_name' in first || 'character_name' in first) &&
        !('mes' in first);

    if (isHeader) {
        const header = first as ChatHeaderLine;
        const metadata: ChatMetadataMap = {
            ...(header.chat_metadata ?? {}),
            integrity: header.chat_metadata?.integrity || generateUuid(),
        };
        const messages = (raw.slice(1) as ChatMessage[]).map((m) => ensureSwipes(m));
        return { header: { ...header, chat_metadata: metadata }, metadata, messages };
    }

    const metadata: ChatMetadataMap = { integrity: generateUuid() };
    return {
        header: { chat_metadata: metadata },
        metadata,
        messages: (raw as ChatMessage[]).map((m) => ensureSwipes(m)),
    };
}

function buildInitialGreetingMessages(character: CharacterSummary): ChatMessage[] {
    const firstMes = character.data?.first_mes ?? character.first_mes ?? '';
    const altGreetings = Array.isArray(character.data?.alternate_greetings)
        ? character.data.alternate_greetings.filter((g) => typeof g === 'string' && g.length > 0)
        : [];

    if (!firstMes && altGreetings.length === 0) {
        return [];
    }

    const swipes = [firstMes, ...altGreetings];
    const now = new Date().toLocaleString();
    const greeting: ChatMessage = {
        name: character.name,
        is_user: false,
        is_system: false,
        send_date: now,
        mes: swipes[0] ?? '',
        swipe_id: 0,
        swipes,
        swipe_info: swipes.map(() => ({ send_date: now, extra: {} })),
        extra: {},
    };

    return [greeting];
}

export const useChatStore = create<ChatStoreState>((set, get) => ({
    mode: 'welcome',
    characterAvatar: null,
    groupId: null,
    chatId: null,

    header: {},
    metadata: {},
    messages: [],

    recentChats: [],
    entityChats: [],
    loadingChat: false,
    loadingRecent: false,
    savingChat: false,

    editingIndex: null,
    bulkEditMode: false,
    selectedIndices: [],
    pendingAttachments: [],
    composerText: '',

    loadRecentChats: async () => {
        set({ loadingRecent: true });
        try {
            const pinned = useSettingsStore.getState().powerUser.pinned_chats ?? [];
            const recent = await fetchRecentChats(16, pinned);
            set({ recentChats: recent, loadingRecent: false });
        } catch (error) {
            console.error('[Chats] Failed to load recent chats:', error);
            set({ loadingRecent: false });
        }
    },

    openCharacterChat: async (avatar, specificChatFile) => {
        set({ loadingChat: true, editingIndex: null, bulkEditMode: false, selectedIndices: [] });
        try {
            const charStore = useCharacterStore.getState();
            const character =
                (await charStore.unshallowCharacter(avatar)) ??
                charStore.characters.find((c) => c.avatar === avatar);

            if (!character) {
                useUiStore.getState().pushToast('error', `Character "${avatar}" not found.`, 'Chat');
                set({ loadingChat: false });
                return;
            }

            const chats = await fetchCharacterChats(avatar);
            const targetFileName = specificChatFile
                ? stripJsonlExt(specificChatFile)
                : chats[0]?.file_name
                    ? stripJsonlExt(chats[0].file_name)
                    : character.chat
                        ? stripJsonlExt(character.chat)
                        : `${character.name} - ${humanizedDateTime()}`;

            const raw = await fetchCharacterChat(character.name, targetFileName, avatar);
            const userName = usePersonaStore.getState().getActivePersonaName();
            let parsed = parseRawChatPayload(raw);

            let isBrandNew = false;
            if (raw.length === 0) {
                isBrandNew = true;
                const greetings = buildInitialGreetingMessages(character);
                const integrity = generateUuid();
                const createDate = humanizedDateTime();
                parsed = {
                    header: {
                        user_name: userName,
                        character_name: character.name,
                        create_date: createDate,
                        chat_metadata: { integrity },
                    },
                    metadata: { integrity },
                    messages: greetings,
                };
            }

            set({
                mode: 'character',
                characterAvatar: avatar,
                groupId: null,
                chatId: targetFileName,
                header: parsed.header,
                metadata: parsed.metadata,
                messages: parsed.messages,
                entityChats: chats,
                loadingChat: false,
            });

            if (typeof document !== 'undefined' && document.body.classList.contains('ux-mobile')) {
                useUiStore.getState().closeDrawer();
            }

            // Auto-apply locked chat persona if saved in chat_metadata
            if (parsed.metadata.persona) {
                const personaStore = usePersonaStore.getState();
                if (personaStore.getActivePersonaAvatar() !== parsed.metadata.persona) {
                    personaStore.selectPersona(parsed.metadata.persona);
                }
            }

            if (isBrandNew) {
                await get().saveChat({ newChat: true });
                const refreshed = await fetchCharacterChats(avatar);
                set({ entityChats: refreshed });
            }

            await eventSource.emit(event_types.CHAT_CHANGED, targetFileName);
            await eventSource.emit(event_types.CHAT_LOADED, targetFileName);
            void get().loadRecentChats();
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not open chat');
            set({ loadingChat: false });
        }
    },

    openGroupChat: async (groupId, specificChatId) => {
        set({ loadingChat: true, editingIndex: null, bulkEditMode: false, selectedIndices: [] });
        try {
            const charStore = useCharacterStore.getState();
            const group = charStore.groups.find((g) => g.id === groupId);
            if (!group) {
                useUiStore.getState().pushToast('error', 'Group not found.', 'Group Chat');
                set({ loadingChat: false });
                return;
            }

            const targetChatId = stripJsonlExt(specificChatId || group.chat_id || group.chats?.[0] || group.id);
            const raw = await fetchGroupChat(targetChatId);
            let parsed = parseRawChatPayload(raw);

            let isBrandNew = false;
            if (raw.length === 0) {
                isBrandNew = true;
                const integrity = generateUuid();
                const memberGreetings: ChatMessage[] = [];
                for (const memberAvatar of group.members ?? []) {
                    const member = charStore.characters.find((c) => c.avatar === memberAvatar);
                    if (member) {
                        const full = (await charStore.unshallowCharacter(memberAvatar)) ?? member;
                        const first = full.data?.first_mes ?? full.first_mes;
                        if (first) {
                            memberGreetings.push(
                                ensureSwipes({
                                    name: full.name,
                                    is_user: false,
                                    is_system: false,
                                    send_date: new Date().toLocaleString(),
                                    mes: first,
                                    original_avatar: full.avatar,
                                    force_avatar: `/thumbnail?type=avatar&file=${encodeURIComponent(full.avatar)}`,
                                    extra: {},
                                }),
                            );
                        }
                    }
                }
                parsed = {
                    header: {
                        chat_metadata: { integrity },
                    },
                    metadata: { integrity },
                    messages: memberGreetings,
                };
            }

            const groupChatItems: ChatListItem[] = (group.chats ?? [targetChatId]).map((id) => ({
                file_name: `${id}.jsonl`,
                file_id: id,
                group: group.id,
            }));

            set({
                mode: 'group',
                characterAvatar: null,
                groupId,
                chatId: targetChatId,
                header: parsed.header,
                metadata: parsed.metadata,
                messages: parsed.messages,
                entityChats: groupChatItems,
                loadingChat: false,
            });

            if (typeof document !== 'undefined' && document.body.classList.contains('ux-mobile')) {
                useUiStore.getState().closeDrawer();
            }

            if (isBrandNew) {
                await get().saveChat({ newChat: true });
            }

            await eventSource.emit(event_types.CHAT_CHANGED, targetChatId);
            await eventSource.emit(event_types.CHAT_LOADED, targetChatId);
            void get().loadRecentChats();
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not open group chat');
            set({ loadingChat: false });
        }
    },

    startNewChat: async () => {
        const state = get();
        if (state.mode === 'character' && state.characterAvatar) {
            const char = useCharacterStore.getState().characters.find((c) => c.avatar === state.characterAvatar);
            if (!char) return;
            const nextChatName = `${char.name} - ${humanizedDateTime()}`;
            await get().openCharacterChat(state.characterAvatar, nextChatName);
            await eventSource.emit(event_types.CHAT_CREATED, nextChatName);
            useUiStore.getState().pushToast('success', 'Started a new chat.', 'Chat');
            return;
        }

        if (state.mode === 'group' && state.groupId) {
            const group = useCharacterStore.getState().groups.find((g) => g.id === state.groupId);
            if (!group) return;
            const nextId = String(Date.now());
            const updatedGroup = {
                ...group,
                chat_id: nextId,
                chats: [...(group.chats ?? []), nextId],
            };
            await editGroup(updatedGroup);
            await useCharacterStore.getState().loadAll();
            await get().openGroupChat(group.id, nextId);
            await eventSource.emit(event_types.GROUP_CHAT_CREATED, nextId);
            useUiStore.getState().pushToast('success', 'Started a new group chat.', 'Group Chat');
        }
    },

    switchChat: async (fileName) => {
        const state = get();
        if (state.mode === 'character' && state.characterAvatar) {
            await get().openCharacterChat(state.characterAvatar, fileName);
        } else if (state.mode === 'group' && state.groupId) {
            await get().openGroupChat(state.groupId, fileName);
        }
    },

    renameCurrentChat: async (newName) => {
        const state = get();
        const trimmed = stripJsonlExt(newName.trim());
        if (!trimmed || !state.chatId) return false;

        try {
            const res = await renameChatFile({
                is_group: state.mode === 'group',
                avatar_url: state.characterAvatar ?? undefined,
                original_file: `${state.chatId}.jsonl`,
                renamed_file: `${trimmed}.jsonl`,
            });
            const finalName = res.sanitizedFileName || trimmed;
            set({ chatId: finalName });
            if (state.mode === 'character' && state.characterAvatar) {
                const chats = await fetchCharacterChats(state.characterAvatar);
                set({ entityChats: chats });
            }
            await eventSource.emit(event_types.CHAT_RENAMED, finalName);
            void get().loadRecentChats();
            useUiStore.getState().pushToast('success', `Renamed chat to "${finalName}".`, 'Chat');
            return true;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not rename chat');
            return false;
        }
    },

    deleteChatFile: async (fileName) => {
        const state = get();
        const cleanId = stripJsonlExt(fileName);
        try {
            if (state.mode === 'character' && state.characterAvatar) {
                await deleteCharacterChat(`${cleanId}.jsonl`, state.characterAvatar);
                const remaining = await fetchCharacterChats(state.characterAvatar);
                set({ entityChats: remaining });
                await eventSource.emit(event_types.CHAT_DELETED, cleanId);
                if (state.chatId === cleanId) {
                    if (remaining.length > 0) {
                        await get().openCharacterChat(state.characterAvatar, remaining[0].file_name);
                    } else {
                        await get().startNewChat();
                    }
                }
            } else if (state.mode === 'group' && state.groupId) {
                await deleteGroupChat(cleanId);
                const group = useCharacterStore.getState().groups.find((g) => g.id === state.groupId);
                if (group) {
                    const remainingIds = (group.chats ?? []).filter((id) => id !== cleanId);
                    await editGroup({
                        ...group,
                        chats: remainingIds,
                        chat_id: remainingIds[0] ?? '',
                    });
                    await useCharacterStore.getState().loadAll();
                    await eventSource.emit(event_types.GROUP_CHAT_DELETED, cleanId);
                    if (state.chatId === cleanId) {
                        if (remainingIds.length > 0) {
                            await get().openGroupChat(group.id, remainingIds[0]);
                        } else {
                            await get().startNewChat();
                        }
                    }
                }
            }
            void get().loadRecentChats();
            useUiStore.getState().pushToast('info', 'Chat deleted.', 'Chat');
            return true;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not delete chat');
            return false;
        }
    },

    createBranchAt: async (messageIndex, switchToBranch = true) => {
        const state = get();
        if (state.mode === 'welcome' || !state.chatId) return null;

        const slicedMessages = state.messages.slice(0, messageIndex + 1).map((m) => structuredClone(m));
        const branchName = `Branch #${messageIndex + 1} - ${humanizedDateTime()}`;
        const branchMeta: ChatMetadataMap = {
            ...structuredClone(state.metadata),
            integrity: generateUuid(),
            main_chat: state.chatId,
        };
        const branchHeader: ChatHeaderLine = {
            ...state.header,
            create_date: humanizedDateTime(),
            chat_metadata: branchMeta,
        };

        try {
            if (state.mode === 'character' && state.characterAvatar) {
                const char = useCharacterStore.getState().characters.find((c) => c.avatar === state.characterAvatar);
                if (!char) return null;
                await saveCharacterChat({
                    ch_name: char.name,
                    file_name: branchName,
                    avatar_url: state.characterAvatar,
                    chat: [branchHeader, ...slicedMessages],
                    new_chat: true,
                });
                const chats = await fetchCharacterChats(state.characterAvatar);
                set({ entityChats: chats });
                if (switchToBranch) {
                    await get().openCharacterChat(state.characterAvatar, branchName);
                }
            } else if (state.mode === 'group' && state.groupId) {
                const group = useCharacterStore.getState().groups.find((g) => g.id === state.groupId);
                if (!group) return null;
                await saveGroupChat(branchName, [branchHeader, ...slicedMessages], { new_chat: true });
                await editGroup({
                    ...group,
                    chat_id: switchToBranch ? branchName : group.chat_id,
                    chats: [...(group.chats ?? []), branchName],
                });
                await useCharacterStore.getState().loadAll();
                if (switchToBranch) {
                    await get().openGroupChat(group.id, branchName);
                }
            }

            useUiStore
                .getState()
                .pushToast('success', switchToBranch ? `Switched to branch "${branchName}".` : `Saved checkpoint "${branchName}".`, 'Chat Branch');
            return branchName;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Branch failed');
            return null;
        }
    },

    backToParentChat: async () => {
        const parent = get().metadata.main_chat;
        if (!parent) return;
        await get().switchChat(parent);
    },

    closeToWelcome: () => {
        set({
            mode: 'welcome',
            characterAvatar: null,
            groupId: null,
            chatId: null,
            header: {},
            metadata: {},
            messages: [],
            entityChats: [],
            editingIndex: null,
            bulkEditMode: false,
            selectedIndices: [],
        });
        void get().loadRecentChats();
    },

    saveChat: async ({ force = false, newChat = false } = {}) => {
        const state = get();
        if (state.mode === 'welcome' || !state.chatId) return false;

        const headerLine: ChatHeaderLine = {
            ...state.header,
            chat_metadata: state.metadata,
        };
        const payload = [headerLine, ...state.messages.map((m) => syncMesToSwipe(m))];

        set({ savingChat: true });
        try {
            if (state.mode === 'character' && state.characterAvatar) {
                const char = useCharacterStore.getState().characters.find((c) => c.avatar === state.characterAvatar);
                await saveCharacterChat({
                    ch_name: char?.name ?? state.header.character_name ?? 'Character',
                    file_name: state.chatId,
                    avatar_url: state.characterAvatar,
                    chat: payload,
                    force,
                    new_chat: newChat,
                });
            } else if (state.mode === 'group' && state.groupId) {
                await saveGroupChat(state.chatId, payload, { force, new_chat: newChat });
            }
            set({ savingChat: false });
            return true;
        } catch (error) {
            set({ savingChat: false });
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Failed to save chat');
            return false;
        }
    },

    sendUserMessage: async (overrideText) => {
        const state = get();
        if (state.mode === 'welcome') return;

        const rawText = (overrideText ?? state.composerText).trim();
        const attachments = state.pendingAttachments;
        if (!rawText && attachments.length === 0) return;

        const personaStore = usePersonaStore.getState();
        const userName = personaStore.getActivePersonaName();
        const now = new Date().toLocaleString();

        const extra: ChatMessage['extra'] = {};
        if (attachments.length === 1) {
            extra.file = attachments[0];
        } else if (attachments.length > 1) {
            extra.file = attachments[0];
            extra.media = attachments.map((att) => ({ url: att.url, title: att.name }));
        }

        const newMsg = ensureSwipes({
            name: userName,
            is_user: true,
            is_system: false,
            send_date: now,
            mes: rawText,
            extra,
        });

        const nextMessages = [...state.messages, newMsg];
        const msgId = nextMessages.length - 1;
        set({
            messages: nextMessages,
            composerText: overrideText !== undefined ? state.composerText : '',
            pendingAttachments: [],
        });

        await get().saveChat();
        await eventSource.emit(event_types.MESSAGE_SENT, msgId);
        await eventSource.emit(event_types.USER_MESSAGE_RENDERED, msgId);
    },

    appendAssistantMessage: async (name, text, extra = {}) => {
        const state = get();
        if (state.mode === 'welcome') return;

        const now = new Date().toLocaleString();
        const msg = ensureSwipes({
            name,
            is_user: false,
            is_system: false,
            send_date: now,
            mes: text,
            extra,
        });

        const nextMessages = [...state.messages, msg];
        const msgId = nextMessages.length - 1;
        set({ messages: nextMessages });
        await get().saveChat();
        await eventSource.emit(event_types.MESSAGE_RECEIVED, msgId);
        await eventSource.emit(event_types.CHARACTER_MESSAGE_RENDERED, msgId);
    },

    editMessage: async (index, nextMes, nextReasoning) => {
        const state = get();
        if (index < 0 || index >= state.messages.length) return;

        const target = state.messages[index];
        const updatedExtra = { ...(target.extra ?? {}) };
        if (nextReasoning !== undefined) {
            if (nextReasoning.trim()) {
                updatedExtra.reasoning = nextReasoning;
            } else {
                delete updatedExtra.reasoning;
            }
        }

        const updated = syncMesToSwipe({
            ...target,
            mes: nextMes,
            extra: updatedExtra,
        });

        const nextMessages = state.messages.map((m, i) => (i === index ? updated : m));
        set({ messages: nextMessages, editingIndex: null });
        await get().saveChat();
        await eventSource.emit(event_types.MESSAGE_EDITED, index);
        await eventSource.emit(event_types.MESSAGE_UPDATED, index);
    },

    toggleHideMessage: async (index) => {
        const state = get();
        if (index < 0 || index >= state.messages.length) return;
        const nextMessages = state.messages.map((m, i) =>
            i === index ? { ...m, is_system: !m.is_system } : m,
        );
        set({ messages: nextMessages });
        await get().saveChat();
        await eventSource.emit(event_types.MESSAGE_UPDATED, index);
    },

    deleteMessage: async (index, deleteFollowing = false) => {
        const state = get();
        if (index < 0 || index >= state.messages.length) return;
        const nextMessages = deleteFollowing
            ? state.messages.slice(0, index)
            : state.messages.filter((_, i) => i !== index);
        set({ messages: nextMessages, editingIndex: null });
        await get().saveChat();
        await eventSource.emit(event_types.MESSAGE_DELETED, index);
    },

    swipeMessage: async (index, target) => {
        const state = get();
        if (index < 0 || index >= state.messages.length) return;

        const current = syncMesToSwipe(state.messages[index]);
        const count = current.swipes?.length ?? 1;
        if (count <= 1 && typeof target !== 'number') return;

        const curIdx = current.swipe_id ?? 0;
        let nextIdx = curIdx;
        if (target === 'left') {
            nextIdx = curIdx > 0 ? curIdx - 1 : count - 1;
        } else if (target === 'right') {
            nextIdx = curIdx < count - 1 ? curIdx + 1 : 0;
        } else {
            nextIdx = Math.max(0, Math.min(count - 1, target));
        }

        const swiped = syncSwipeToMes(current, nextIdx);
        const nextMessages = state.messages.map((m, i) => (i === index ? swiped : m));
        set({ messages: nextMessages });
        await get().saveChat();
        await eventSource.emit(event_types.MESSAGE_SWIPED, index);
    },

    addMessageSwipe: async (index, content) => {
        const state = get();
        if (index < 0 || index >= state.messages.length) return;
        const updated = appendSwipe(state.messages[index], content);
        const nextMessages = state.messages.map((m, i) => (i === index ? updated : m));
        set({ messages: nextMessages });
        await get().saveChat();
        await eventSource.emit(event_types.MESSAGE_SWIPED, index);
    },

    deleteMessageSwipe: async (index) => {
        const state = get();
        if (index < 0 || index >= state.messages.length) return;
        const updated = deleteActiveSwipe(state.messages[index]);
        const nextMessages = state.messages.map((m, i) => (i === index ? updated : m));
        set({ messages: nextMessages });
        await get().saveChat();
        await eventSource.emit(event_types.MESSAGE_SWIPE_DELETED, { messageId: index });
    },

    updateMetadata: async (patch) => {
        set((state) => ({
            metadata: { ...state.metadata, ...patch },
        }));
        await get().saveChat();
    },

    setComposerText: (text) => set({ composerText: text }),
    setEditingIndex: (index) => set({ editingIndex: index }),
    toggleBulkEdit: () =>
        set((state) => ({
            bulkEditMode: !state.bulkEditMode,
            selectedIndices: [],
            editingIndex: null,
        })),
    toggleSelectIndex: (index) =>
        set((state) => ({
            selectedIndices: state.selectedIndices.includes(index)
                ? state.selectedIndices.filter((i) => i !== index)
                : [...state.selectedIndices, index].sort((a, b) => a - b),
        })),
    clearSelection: () => set({ selectedIndices: [] }),

    deleteSelectedMessages: async () => {
        const state = get();
        if (state.selectedIndices.length === 0) return;
        const removeSet = new Set(state.selectedIndices);
        const nextMessages = state.messages.filter((_, i) => !removeSet.has(i));
        set({ messages: nextMessages, selectedIndices: [], bulkEditMode: false });
        await get().saveChat();
        useUiStore.getState().pushToast('info', `Deleted ${removeSet.size} message(s).`, 'Bulk Edit');
    },

    toggleHideSelectedMessages: async () => {
        const state = get();
        if (state.selectedIndices.length === 0) return;
        const selectedSet = new Set(state.selectedIndices);
        const anyVisible = state.selectedIndices.some((i) => !state.messages[i]?.is_system);
        const nextMessages = state.messages.map((m, i) =>
            selectedSet.has(i) ? { ...m, is_system: anyVisible } : m,
        );
        set({ messages: nextMessages });
        await get().saveChat();
        useUiStore
            .getState()
            .pushToast('info', anyVisible ? 'Hidden selected messages from prompt.' : 'Unhidden selected messages.', 'Bulk Edit');
    },

    attachFiles: async (files) => {
        const uploaded: MessageFileAttachment[] = [];
        for (const file of files) {
            try {
                const base64 = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => {
                        const res = String(reader.result ?? '');
                        resolve(res.includes(',') ? res.split(',')[1] : res);
                    };
                    reader.onerror = () => reject(reader.error ?? new Error('Read failed'));
                    reader.readAsDataURL(file);
                });
                const res = await uploadUserFile(file.name, base64);
                if (res.path) {
                    uploaded.push({
                        name: file.name,
                        url: res.path,
                        size: file.size,
                        created: Date.now(),
                    });
                }
            } catch (error) {
                const msg = error instanceof Error ? error.message : String(error);
                useUiStore.getState().pushToast('error', `${file.name}: ${msg}`, 'Attachment failed');
            }
        }
        if (uploaded.length > 0) {
            set((state) => ({ pendingAttachments: [...state.pendingAttachments, ...uploaded] }));
        }
    },

    removePendingAttachment: (index) =>
        set((state) => ({
            pendingAttachments: state.pendingAttachments.filter((_, i) => i !== index),
        })),

    clearPendingAttachments: () => set({ pendingAttachments: [] }),
}));
