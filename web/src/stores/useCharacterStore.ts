'use client';

import { create } from 'zustand';
import type { CharacterSummary, GroupChat, TagItem } from '@/types/sillytavern';
import {
    createCharacterCard,
    createGroup,
    deleteCharacterCard,
    deleteGroup,
    duplicateCharacterCard,
    editCharacterCard,
    editGroup,
    exportCharacterFile,
    fetchCharactersList,
    fetchGroupsList,
    fetchOneCharacter,
    importCharacterFile,
    importWorldInfoFile,
    isLorebookFile,
} from '@/lib/api';
import { eventSource, event_types } from '@/lib/events';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

export interface CharacterFormFields {
    name: string;
    description: string;
    personality: string;
    scenario: string;
    first_mes: string;
    mes_example: string;
    creator_notes: string;
    system_prompt: string;
    post_history_instructions: string;
    alternate_greetings: string[];
    tags: string[];
    creator: string;
    character_version: string;
    talkativeness: number;
    fav: boolean;
    world: string;
    depth_prompt_prompt: string;
    depth_prompt_depth: number;
    depth_prompt_role: string;
}

export interface CharacterStoreState {
    characters: CharacterSummary[];
    groups: GroupChat[];
    loading: boolean;

    searchQuery: string;
    selectedTagIds: string[];
    favoritesOnly: boolean;
    viewMode: 'list' | 'grid';
    sortBy: 'name' | 'date_added' | 'date_last_chat';
    editingCharacterAvatar: string | null;
    creatingCharacter: boolean;
    editingGroupId: string | null;
    creatingGroup: boolean;

    loadAll: () => Promise<void>;
    unshallowCharacter: (avatar: string) => Promise<CharacterSummary | null>;
    createCharacter: (fields: CharacterFormFields, avatarFile?: File | null) => Promise<string | null>;
    saveCharacter: (
        original: CharacterSummary,
        fields: CharacterFormFields,
        avatarFile?: File | null,
    ) => Promise<boolean>;
    deleteCharacter: (avatar: string, deleteChats?: boolean) => Promise<boolean>;
    duplicateCharacter: (avatar: string) => Promise<void>;
    exportCharacter: (avatar: string, format: 'png' | 'json') => Promise<void>;
    toggleFavorite: (avatar: string) => Promise<void>;
    importDroppedFiles: (files: File[], options?: { allowLorebooks?: boolean }) => Promise<string[]>;

    createNewGroup: (payload: {
        name: string;
        members: string[];
        allow_self_responses?: boolean;
        activation_strategy?: number;
        generation_mode?: number;
    }) => Promise<GroupChat | null>;
    saveGroup: (group: GroupChat) => Promise<boolean>;
    removeGroup: (id: string) => Promise<boolean>;

    // Tag helpers stored in settings.tags and settings.tag_map
    createTag: (name: string, color?: string) => TagItem;
    deleteTag: (tagId: string) => void;
    toggleEntityTag: (entityKey: string, tagId: string) => void;

    setSearchQuery: (q: string) => void;
    toggleTagFilter: (tagId: string) => void;
    clearFilters: () => void;
    setFavoritesOnly: (val: boolean) => void;
    setViewMode: (mode: 'list' | 'grid') => void;
    setSortBy: (sort: 'name' | 'date_added' | 'date_last_chat') => void;
    openCharacterEditor: (avatar: string | null) => void;
    startCreateCharacter: () => void;
    openGroupEditor: (groupId: string | null) => void;
    startCreateGroup: () => void;
}

function buildCharacterFormData(
    fields: CharacterFormFields,
    original?: CharacterSummary | null,
    avatarFile?: File | null,
): FormData {
    const fd = new FormData();
    if (original) {
        // Preserve every unknown V3 / extension field via json_data
        const clone = { ...original };
        delete clone.json_data;
        fd.append('json_data', JSON.stringify(clone));
        fd.append('avatar_url', original.avatar);
        if (original.chat) fd.append('chat', original.chat);
        if (original.create_date) fd.append('create_date', original.create_date);
    }

    fd.append('ch_name', fields.name.trim());
    fd.append('description', fields.description);
    fd.append('personality', fields.personality);
    fd.append('scenario', fields.scenario);
    fd.append('first_mes', fields.first_mes);
    fd.append('mes_example', fields.mes_example);
    fd.append('creator_notes', fields.creator_notes);
    fd.append('system_prompt', fields.system_prompt);
    fd.append('post_history_instructions', fields.post_history_instructions);
    fd.append('tags', fields.tags.join(', '));
    fd.append('creator', fields.creator);
    fd.append('character_version', fields.character_version);
    fd.append('talkativeness', String(fields.talkativeness));
    fd.append('fav', String(fields.fav));
    fd.append('world', fields.world);
    fd.append('depth_prompt_prompt', fields.depth_prompt_prompt);
    fd.append('depth_prompt_depth', String(fields.depth_prompt_depth));
    fd.append('depth_prompt_role', fields.depth_prompt_role);

    for (const alt of fields.alternate_greetings) {
        fd.append('alternate_greetings', alt);
    }

    if (avatarFile) {
        fd.append('avatar', avatarFile);
    }

    return fd;
}

export function characterToFormFields(char: CharacterSummary): CharacterFormFields {
    const data = char.data ?? {};
    const ext = data.extensions ?? {};
    const depthPrompt = ext.depth_prompt ?? {};
    const rawTags = Array.isArray(data.tags) ? data.tags : Array.isArray(char.tags) ? char.tags : [];

    return {
        name: char.name || data.name || '',
        description: data.description ?? char.description ?? '',
        personality: data.personality ?? char.personality ?? '',
        scenario: data.scenario ?? char.scenario ?? '',
        first_mes: data.first_mes ?? char.first_mes ?? '',
        mes_example: data.mes_example ?? char.mes_example ?? '',
        creator_notes: data.creator_notes ?? char.creatorcomment ?? '',
        system_prompt: data.system_prompt ?? '',
        post_history_instructions: data.post_history_instructions ?? '',
        alternate_greetings: Array.isArray(data.alternate_greetings) ? [...data.alternate_greetings] : [],
        tags: rawTags.map((t) => String(t)),
        creator: data.creator ?? '',
        character_version: data.character_version ?? '',
        talkativeness: Number(ext.talkativeness ?? char.talkativeness ?? 0.5) || 0.5,
        fav: Boolean(ext.fav ?? (char.fav === true || char.fav === 'true')),
        world: ext.world ?? '',
        depth_prompt_prompt: depthPrompt.prompt ?? '',
        depth_prompt_depth: typeof depthPrompt.depth === 'number' ? depthPrompt.depth : 4,
        depth_prompt_role: depthPrompt.role ?? 'system',
    };
}

export function createEmptyCharacterFields(): CharacterFormFields {
    return {
        name: '',
        description: '',
        personality: '',
        scenario: '',
        first_mes: '',
        mes_example: '',
        creator_notes: '',
        system_prompt: '',
        post_history_instructions: '',
        alternate_greetings: [],
        tags: [],
        creator: '',
        character_version: '1.0',
        talkativeness: 0.5,
        fav: false,
        world: '',
        depth_prompt_prompt: '',
        depth_prompt_depth: 4,
        depth_prompt_role: 'system',
    };
}

export const useCharacterStore = create<CharacterStoreState>((set, get) => ({
    characters: [],
    groups: [],
    loading: false,

    searchQuery: '',
    selectedTagIds: [],
    favoritesOnly: false,
    viewMode: 'list',
    sortBy: 'name',
    editingCharacterAvatar: null,
    creatingCharacter: false,
    editingGroupId: null,
    creatingGroup: false,

    loadAll: async () => {
        set({ loading: true });
        try {
            const [characters, groups] = await Promise.all([
                fetchCharactersList().catch(() => []),
                fetchGroupsList().catch(() => []),
            ]);
            set({ characters, groups, loading: false });
            useUiStore.getState().setServerInfo({ characters });
            await eventSource.emit(event_types.CHARACTER_PAGE_LOADED);
        } catch (error) {
            console.error('[Characters] Failed to load list:', error);
            set({ loading: false });
        }
    },

    unshallowCharacter: async (avatar) => {
        try {
            const full = await fetchOneCharacter(avatar);
            set((state) => ({
                characters: state.characters.map((c) => (c.avatar === avatar ? { ...c, ...full, shallow: false } : c)),
            }));
            return full;
        } catch (error) {
            console.error('[Characters] Failed to unshallow:', avatar, error);
            return null;
        }
    },

    createCharacter: async (fields, avatarFile = null) => {
        if (!fields.name.trim()) {
            useUiStore.getState().pushToast('warning', 'Character name is required.', 'Characters');
            return null;
        }
        try {
            const fd = buildCharacterFormData(fields, null, avatarFile);
            const avatarName = await createCharacterCard(fd);
            await get().loadAll();
            set({ creatingCharacter: false, editingCharacterAvatar: avatarName || null });
            useUiStore.getState().pushToast('success', `Created character "${fields.name.trim()}".`, 'Characters');
            return avatarName || null;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not create character');
            return null;
        }
    },

    saveCharacter: async (original, fields, avatarFile = null) => {
        if (!fields.name.trim()) {
            useUiStore.getState().pushToast('warning', 'Character name is required.', 'Characters');
            return false;
        }
        try {
            const fd = buildCharacterFormData(fields, original, avatarFile);
            await editCharacterCard(fd);
            await get().loadAll();
            await eventSource.emit(event_types.CHARACTER_EDITED, { detail: { id: original.avatar } });
            useUiStore.getState().pushToast('success', `Saved "${fields.name.trim()}".`, 'Characters');
            return true;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not save character');
            return false;
        }
    },

    deleteCharacter: async (avatar, deleteChats = false) => {
        try {
            await deleteCharacterCard(avatar, deleteChats);
            set((state) => ({
                editingCharacterAvatar: state.editingCharacterAvatar === avatar ? null : state.editingCharacterAvatar,
            }));
            await get().loadAll();
            await eventSource.emit(event_types.CHARACTER_DELETED, { character: { avatar } });
            useUiStore.getState().pushToast('info', 'Character deleted.', 'Characters');
            return true;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not delete character');
            return false;
        }
    },

    duplicateCharacter: async (avatar) => {
        try {
            await duplicateCharacterCard(avatar);
            await get().loadAll();
            await eventSource.emit(event_types.CHARACTER_DUPLICATED, { oldAvatar: avatar });
            useUiStore.getState().pushToast('success', 'Character duplicated.', 'Characters');
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not duplicate character');
        }
    },

    exportCharacter: async (avatar, format) => {
        try {
            const blob = await exportCharacterFile(avatar, format);
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            const base = avatar.replace(/\.png$/i, '');
            a.href = url;
            a.download = `${base}.${format}`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Export failed');
        }
    },

    toggleFavorite: async (avatar) => {
        const full = await get().unshallowCharacter(avatar);
        if (!full) return;
        const fields = characterToFormFields(full);
        fields.fav = !fields.fav;
        await get().saveCharacter(full, fields);
    },

    importDroppedFiles: async (files, { allowLorebooks = true } = {}) => {
        const importedAvatars: string[] = [];
        const allowedExtensions = ['png', 'json', 'yaml', 'yml', 'charx', 'byaf', 'lorebook'];

        for (const file of files) {
            const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
            if (!allowedExtensions.includes(ext)) {
                useUiStore.getState().pushToast('warning', `Unsupported file type: ${file.name}`, 'Import');
                continue;
            }

            try {
                if (allowLorebooks && ['json', 'lorebook'].includes(ext) && (await isLorebookFile(file))) {
                    const result = await importWorldInfoFile(file);
                    await useSettingsStore.getState().loadFromServer();
                    useUiStore
                        .getState()
                        .pushToast('success', `Imported lorebook "${result.name ?? file.name}".`, 'World Info');
                    continue;
                }

                const result = await importCharacterFile(file);
                if (result.error || !result.file_name) {
                    useUiStore
                        .getState()
                        .pushToast('error', `The file is likely invalid or corrupted: ${file.name}`, 'Could not import character');
                } else {
                    const avatarFile = result.file_name.endsWith('.png') ? result.file_name : `${result.file_name}.png`;
                    importedAvatars.push(avatarFile);
                }
            } catch (error) {
                const msg = error instanceof Error ? error.message : String(error);
                useUiStore.getState().pushToast('error', `${file.name}: ${msg}`, 'Import failed');
            }
        }

        if (importedAvatars.length > 0) {
            await get().loadAll();
            useUiStore
                .getState()
                .pushToast(
                    'success',
                    importedAvatars.length === 1
                        ? `Imported character card.`
                        : `Imported ${importedAvatars.length} character cards.`,
                    'Characters',
                );
        }

        return importedAvatars;
    },

    createNewGroup: async (payload) => {
        try {
            const created = await createGroup(payload);
            await get().loadAll();
            set({ creatingGroup: false, editingGroupId: created.id });
            await eventSource.emit(event_types.GROUP_UPDATED);
            useUiStore.getState().pushToast('success', `Created group "${created.name}".`, 'Groups');
            return created;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not create group');
            return null;
        }
    },

    saveGroup: async (group) => {
        try {
            await editGroup(group);
            await get().loadAll();
            await eventSource.emit(event_types.GROUP_UPDATED);
            useUiStore.getState().pushToast('success', `Saved group "${group.name}".`, 'Groups');
            return true;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not save group');
            return false;
        }
    },

    removeGroup: async (id) => {
        try {
            await deleteGroup(id);
            set((state) => ({
                editingGroupId: state.editingGroupId === id ? null : state.editingGroupId,
            }));
            await get().loadAll();
            await eventSource.emit(event_types.GROUP_UPDATED);
            useUiStore.getState().pushToast('info', 'Group deleted.', 'Groups');
            return true;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not delete group');
            return false;
        }
    },

    createTag: (name, color = '') => {
        const settingsStore = useSettingsStore.getState();
        const existing = Array.isArray(settingsStore.rawSettings.tags) ? [...settingsStore.rawSettings.tags] : [];
        const trimmed = name.trim();
        const duplicate = existing.find((t) => t.name.toLowerCase() === trimmed.toLowerCase());
        if (duplicate) return duplicate;

        const tag: TagItem = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: trimmed,
            color,
            color2: '',
            bogus_folder: false,
            create_date: Date.now(),
        };
        settingsStore.patchRawSettings({ tags: [...existing, tag] });
        return tag;
    },

    deleteTag: (tagId) => {
        const settingsStore = useSettingsStore.getState();
        const tags = (settingsStore.rawSettings.tags ?? []).filter((t) => t.id !== tagId);
        const rawMap = settingsStore.rawSettings.tag_map ?? {};
        const nextMap: Record<string, string[]> = {};
        for (const [entityKey, list] of Object.entries(rawMap)) {
            const filtered = Array.isArray(list) ? list.filter((id) => id !== tagId) : [];
            if (filtered.length > 0) nextMap[entityKey] = filtered;
        }
        settingsStore.patchRawSettings({ tags, tag_map: nextMap });
        set((state) => ({
            selectedTagIds: state.selectedTagIds.filter((id) => id !== tagId),
        }));
    },

    toggleEntityTag: (entityKey, tagId) => {
        const settingsStore = useSettingsStore.getState();
        const rawMap = { ...(settingsStore.rawSettings.tag_map ?? {}) };
        const current = Array.isArray(rawMap[entityKey]) ? [...rawMap[entityKey]] : [];
        const idx = current.indexOf(tagId);
        if (idx >= 0) {
            current.splice(idx, 1);
        } else {
            current.push(tagId);
        }
        rawMap[entityKey] = current;
        settingsStore.patchRawSettings({ tag_map: rawMap });
    },

    setSearchQuery: (q) => set({ searchQuery: q }),
    toggleTagFilter: (tagId) =>
        set((state) => ({
            selectedTagIds: state.selectedTagIds.includes(tagId)
                ? state.selectedTagIds.filter((id) => id !== tagId)
                : [...state.selectedTagIds, tagId],
        })),
    clearFilters: () => set({ searchQuery: '', selectedTagIds: [], favoritesOnly: false }),
    setFavoritesOnly: (val) => set({ favoritesOnly: val }),
    setViewMode: (mode) => set({ viewMode: mode }),
    setSortBy: (sort) => set({ sortBy: sort }),
    openCharacterEditor: (avatar) => {
        set({ editingCharacterAvatar: avatar, creatingCharacter: false, editingGroupId: null, creatingGroup: false });
        if (avatar) {
            void get().unshallowCharacter(avatar);
            void eventSource.emit(event_types.CHARACTER_EDITOR_OPENED, avatar);
        }
    },
    startCreateCharacter: () =>
        set({ creatingCharacter: true, editingCharacterAvatar: null, editingGroupId: null, creatingGroup: false }),
    openGroupEditor: (groupId) =>
        set({ editingGroupId: groupId, creatingGroup: false, editingCharacterAvatar: null, creatingCharacter: false }),
    startCreateGroup: () =>
        set({ creatingGroup: true, editingGroupId: null, editingCharacterAvatar: null, creatingCharacter: false }),
}));
