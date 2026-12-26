'use client';

import { create } from 'zustand';
import type { PersonaDescription, PersonaEntry } from '@/types/sillytavern';
import { deleteUserAvatar, fetchUserAvatars, uploadUserAvatar } from '@/lib/api';
import { eventSource, event_types } from '@/lib/events';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

export interface PersonaStoreState {
    avatars: string[];
    loading: boolean;

    loadAvatars: () => Promise<void>;
    getActivePersonaName: () => string;
    getActivePersonaAvatar: () => string;
    getPersonas: (lockedChatPersona?: string | null) => PersonaEntry[];
    selectPersona: (avatar: string) => void;
    createPersona: (name: string, description: string, avatarFile?: File | null) => Promise<string | null>;
    updatePersona: (
        avatar: string,
        patch: {
            name?: string;
            title?: string;
            description?: string;
            position?: number;
            depth?: number;
            role?: number;
            lorebook?: string;
        },
    ) => void;
    setDefaultPersona: (avatar: string) => void;
    deletePersona: (avatar: string) => Promise<void>;
    exportPersonasBackup: () => void;
    importPersonasBackup: (file: File) => Promise<void>;
}

export const usePersonaStore = create<PersonaStoreState>((set, get) => ({
    avatars: [],
    loading: false,

    loadAvatars: async () => {
        set({ loading: true });
        try {
            const avatars = await fetchUserAvatars();
            set({ avatars, loading: false });
        } catch (error) {
            console.error('[Personas] Failed to load avatars:', error);
            set({ loading: false });
        }
    },

    getActivePersonaAvatar: () => {
        const { rawSettings } = useSettingsStore.getState();
        return rawSettings.user_avatar || 'user-default.png';
    },

    getActivePersonaName: () => {
        const { rawSettings, powerUser } = useSettingsStore.getState();
        const activeAvatar = rawSettings.user_avatar || 'user-default.png';
        return powerUser.personas?.[activeAvatar] || rawSettings.username || 'User';
    },

    getPersonas: (lockedChatPersona = null) => {
        const { rawSettings, powerUser } = useSettingsStore.getState();
        const activeAvatar = rawSettings.user_avatar || 'user-default.png';
        const personasMap = powerUser.personas ?? {};
        const descMap = powerUser.persona_descriptions ?? {};
        const defaultPersona = powerUser.default_persona ?? '';

        const avatarSet = new Set<string>([
            ...get().avatars,
            ...Object.keys(personasMap),
            activeAvatar,
        ]);

        const entries: PersonaEntry[] = [];
        for (const avatar of avatarSet) {
            if (!avatar) continue;
            const descObj: PersonaDescription = descMap[avatar] ?? { description: '' };
            entries.push({
                avatar,
                name: personasMap[avatar] || (avatar === activeAvatar ? rawSettings.username || 'User' : avatar.replace(/\.[^.]+$/, '')),
                title: descObj.title ?? '',
                description: descObj.description ?? '',
                position: typeof descObj.position === 'number' ? descObj.position : 0,
                depth: typeof descObj.depth === 'number' ? descObj.depth : 2,
                role: typeof descObj.role === 'number' ? descObj.role : 0,
                lorebook: descObj.lorebook ?? '',
                connections: Array.isArray(descObj.connections) ? descObj.connections : [],
                isDefault: defaultPersona === avatar,
                isActive: activeAvatar === avatar,
                isLockedToChat: Boolean(lockedChatPersona && lockedChatPersona === avatar),
            });
        }

        return entries.sort((a, b) => {
            if (a.isActive && !b.isActive) return -1;
            if (!a.isActive && b.isActive) return 1;
            if (a.isDefault && !b.isDefault) return -1;
            if (!a.isDefault && b.isDefault) return 1;
            return a.name.localeCompare(b.name);
        });
    },

    selectPersona: (avatar) => {
        const settingsStore = useSettingsStore.getState();
        const personas = { ...(settingsStore.powerUser.personas ?? {}) };
        const descriptions = { ...(settingsStore.powerUser.persona_descriptions ?? {}) };
        const name = personas[avatar] || avatar.replace(/\.[^.]+$/, '') || 'User';
        const description = descriptions[avatar]?.description ?? '';

        personas[avatar] = name;
        settingsStore.patchRawSettings({
            user_avatar: avatar,
            username: name,
            power_user: {
                ...settingsStore.powerUser,
                personas,
                persona_description: description,
            },
        });
        // Keep powerUser slice synchronized
        settingsStore.updatePowerUser({
            personas,
            persona_description: description,
        });

        void eventSource.emit(event_types.PERSONA_CHANGED, { avatar, name });
        useUiStore.getState().pushToast('info', `Active persona: ${name}`, 'Persona');
    },

    createPersona: async (name, description, avatarFile = null) => {
        const trimmed = name.trim();
        if (!trimmed) {
            useUiStore.getState().pushToast('warning', 'Persona name is required.', 'Persona');
            return null;
        }

        let avatarKey = `persona-${Date.now()}.png`;
        if (avatarFile) {
            try {
                const uploaded = await uploadUserAvatar(avatarFile);
                avatarKey = uploaded.path;
            } catch (error) {
                const msg = error instanceof Error ? error.message : String(error);
                useUiStore.getState().pushToast('error', msg, 'Could not upload avatar');
                return null;
            }
        } else {
            // Pick a unique virtual key when no image file is uploaded
            const existing = get().avatars;
            if (existing.length > 0 && !useSettingsStore.getState().powerUser.personas?.[existing[0]]) {
                avatarKey = existing[0];
            }
        }

        const settingsStore = useSettingsStore.getState();
        const personas = { ...(settingsStore.powerUser.personas ?? {}), [avatarKey]: trimmed };
        const descriptions = {
            ...(settingsStore.powerUser.persona_descriptions ?? {}),
            [avatarKey]: {
                description,
                position: 0,
                depth: 2,
                role: 0,
                lorebook: '',
                title: '',
                connections: [],
            },
        };

        settingsStore.updatePowerUser({
            personas,
            persona_descriptions: descriptions,
            persona_description: description,
        });
        settingsStore.patchRawSettings({
            user_avatar: avatarKey,
            username: trimmed,
        });

        await get().loadAvatars();
        await eventSource.emit(event_types.PERSONA_CREATED, { avatar: avatarKey, name: trimmed });
        await eventSource.emit(event_types.PERSONA_CHANGED, { avatar: avatarKey, name: trimmed });
        useUiStore.getState().pushToast('success', `Created persona "${trimmed}".`, 'Persona');
        return avatarKey;
    },

    updatePersona: (avatar, patch) => {
        const settingsStore = useSettingsStore.getState();
        const personas = { ...(settingsStore.powerUser.personas ?? {}) };
        const descriptions = { ...(settingsStore.powerUser.persona_descriptions ?? {}) };
        const currentDesc: PersonaDescription = descriptions[avatar] ?? { description: '' };

        if (patch.name !== undefined && patch.name.trim()) {
            personas[avatar] = patch.name.trim();
        }

        descriptions[avatar] = {
            ...currentDesc,
            ...(patch.description !== undefined ? { description: patch.description } : {}),
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.position !== undefined ? { position: patch.position } : {}),
            ...(patch.depth !== undefined ? { depth: patch.depth } : {}),
            ...(patch.role !== undefined ? { role: patch.role } : {}),
            ...(patch.lorebook !== undefined ? { lorebook: patch.lorebook } : {}),
        };

        const isActive = (settingsStore.rawSettings.user_avatar || 'user-default.png') === avatar;
        settingsStore.updatePowerUser({
            personas,
            persona_descriptions: descriptions,
            ...(isActive && patch.description !== undefined ? { persona_description: patch.description } : {}),
        });
        if (isActive && patch.name?.trim()) {
            settingsStore.patchRawSettings({ username: patch.name.trim() });
        }

        void eventSource.emit(event_types.PERSONA_UPDATED, { avatar });
    },

    setDefaultPersona: (avatar) => {
        const settingsStore = useSettingsStore.getState();
        const nextDefault = settingsStore.powerUser.default_persona === avatar ? '' : avatar;
        settingsStore.updatePowerUser({ default_persona: nextDefault });
        void eventSource.emit(event_types.PERSONA_LOCK_CHANGED, { type: 'default' });
        useUiStore
            .getState()
            .pushToast('info', nextDefault ? 'Set as default persona.' : 'Cleared default persona.', 'Persona');
    },

    deletePersona: async (avatar) => {
        const settingsStore = useSettingsStore.getState();
        const personas = { ...(settingsStore.powerUser.personas ?? {}) };
        const descriptions = { ...(settingsStore.powerUser.persona_descriptions ?? {}) };
        delete personas[avatar];
        delete descriptions[avatar];

        const nextDefault = settingsStore.powerUser.default_persona === avatar ? '' : settingsStore.powerUser.default_persona;
        settingsStore.updatePowerUser({
            personas,
            persona_descriptions: descriptions,
            default_persona: nextDefault,
        });

        if (get().avatars.includes(avatar)) {
            await deleteUserAvatar(avatar).catch(() => {});
            await get().loadAvatars();
        }

        await eventSource.emit(event_types.PERSONA_DELETED, { avatar });
        useUiStore.getState().pushToast('info', 'Persona removed.', 'Persona');
    },

    exportPersonasBackup: () => {
        const { powerUser } = useSettingsStore.getState();
        const backup = {
            personas: powerUser.personas ?? {},
            persona_descriptions: powerUser.persona_descriptions ?? {},
            default_persona: powerUser.default_persona ?? '',
        };
        const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `personas-backup-${Date.now()}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    },

    importPersonasBackup: async (file) => {
        // Mirrors uxplus error handling on invalid JSON persona restore
        let data: Record<string, unknown>;
        try {
            const text = await file.text();
            data = JSON.parse(text) as Record<string, unknown>;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, `Could not import "${file.name}"`);
            return;
        }

        if (!data || typeof data !== 'object' || !data.personas) {
            useUiStore.getState().pushToast('warning', 'Invalid persona backup file.', 'Persona Management');
            return;
        }

        const settingsStore = useSettingsStore.getState();
        settingsStore.updatePowerUser({
            personas: {
                ...(settingsStore.powerUser.personas ?? {}),
                ...(data.personas as Record<string, string>),
            },
            persona_descriptions: {
                ...(settingsStore.powerUser.persona_descriptions ?? {}),
                ...((data.persona_descriptions as Record<string, PersonaDescription>) ?? {}),
            },
        });
        useUiStore.getState().pushToast('success', `Restored personas from "${file.name}".`, 'Persona Management');
    },
}));
