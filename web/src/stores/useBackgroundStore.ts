'use client';

import { create } from 'zustand';
import { apiFetch, apiJson, ApiError } from '@/lib/api';
import { eventSource, event_types } from '@/lib/events';
import type { ThemePreset } from '@/types/sillytavern';
import { useChatStore } from '@/stores/useChatStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

export type BackgroundFitting = 'classic' | 'cover' | 'contain' | 'stretch' | 'center';

export interface BackgroundImageItem {
    filename: string;
    isAnimated?: boolean;
}

export interface BackgroundFolder {
    id: string;
    name: string;
}

export interface ChatBackupItem {
    name: string;
    date?: number;
    size?: number;
    [key: string]: unknown;
}

export interface DataMaidReport {
    totalFiles?: number;
    totalSize?: number;
    unused?: Array<{ path: string; size?: number; type?: string }>;
    [key: string]: unknown;
}

export interface AdminUserItem {
    handle: string;
    name: string;
    admin: boolean;
    enabled: boolean;
    created?: number;
    avatar?: string;
    password?: boolean;
}

export interface BackgroundStoreState {
    images: BackgroundImageItem[];
    folders: BackgroundFolder[];
    imageFolderMap: Record<string, string[]>;
    activeBg: string;
    fitting: BackgroundFitting;
    loading: boolean;
    selectedFiles: string[];
    bulkMode: boolean;

    loadBackgrounds: () => Promise<void>;
    applyBackground: (filename: string, options?: { lockToChat?: boolean }) => void;
    clearChatBackgroundLock: () => Promise<void>;
    setFitting: (fitting: BackgroundFitting) => void;
    uploadBackgrounds: (files: File[]) => Promise<number>;
    deleteBackground: (filename: string) => Promise<boolean>;
    renameBackground: (oldName: string, newName: string) => Promise<boolean>;
    toggleBulkMode: () => void;
    toggleSelectFile: (filename: string) => void;
    deleteSelectedBackgrounds: () => Promise<void>;
    syncActiveBackgroundFromState: () => void;
}

function applyBgToDocument(filename: string, fitting: BackgroundFitting): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (!filename) {
        root.style.removeProperty('--st-active-bg-image');
        root.style.removeProperty('--st-active-bg-size');
        root.style.removeProperty('--st-active-bg-repeat');
        document.body.classList.remove('st-has-bg');
        return;
    }

    const encoded = `/backgrounds/${encodeURIComponent(filename)}`;
    root.style.setProperty('--st-active-bg-image', `url("${encoded}")`);
    const size =
        fitting === 'contain'
            ? 'contain'
            : fitting === 'stretch'
                ? '100% 100%'
                : fitting === 'center'
                    ? 'auto'
                    : 'cover';
    root.style.setProperty('--st-active-bg-size', size);
    root.style.setProperty('--st-active-bg-repeat', 'no-repeat');
    document.body.classList.add('st-has-bg');
}

export const useBackgroundStore = create<BackgroundStoreState>((set, get) => ({
    images: [],
    folders: [],
    imageFolderMap: {},
    activeBg: '',
    fitting: 'cover',
    loading: false,
    selectedFiles: [],
    bulkMode: false,

    loadBackgrounds: async () => {
        set({ loading: true });
        try {
            const [allRes, foldersRes] = await Promise.all([
                apiJson<{ images?: BackgroundImageItem[] }>('/api/backgrounds/all', {}),
                apiJson<{ folders?: BackgroundFolder[]; imageFolderMap?: Record<string, string[]> }>(
                    '/api/backgrounds/folders',
                    {},
                ).catch(() => ({ folders: [], imageFolderMap: {} })),
            ]);
            set({
                images: Array.isArray(allRes?.images) ? allRes.images : [],
                folders: Array.isArray(foldersRes?.folders) ? foldersRes.folders : [],
                imageFolderMap: foldersRes?.imageFolderMap ?? {},
                loading: false,
            });
            get().syncActiveBackgroundFromState();
        } catch (error) {
            console.error('[Backgrounds] Failed to load:', error);
            set({ loading: false });
        }
    },

    syncActiveBackgroundFromState: () => {
        const raw = useSettingsStore.getState().rawSettings as Record<string, unknown>;
        const chatMeta = useChatStore.getState().metadata;
        const lockedBg = typeof chatMeta.custom_background === 'string' ? chatMeta.custom_background : '';
        const bgObj = (raw.background_settings && typeof raw.background_settings === 'object'
            ? raw.background_settings
            : {}) as { bg?: string; fitting?: BackgroundFitting };
        const globalBg =
            typeof bgObj.bg === 'string'
                ? bgObj.bg
                : typeof (raw.power_user as Record<string, unknown> | undefined)?.bg_custom === 'string'
                    ? String((raw.power_user as Record<string, unknown>).bg_custom)
                    : '';
        const fitting: BackgroundFitting =
            bgObj.fitting === 'contain' ||
            bgObj.fitting === 'stretch' ||
            bgObj.fitting === 'center' ||
            bgObj.fitting === 'classic'
                ? bgObj.fitting
                : 'cover';
        const resolved = lockedBg || globalBg;
        set({ activeBg: resolved, fitting });
        applyBgToDocument(resolved, fitting);
    },

    applyBackground: (filename, { lockToChat = false } = {}) => {
        const fitting = get().fitting;
        set({ activeBg: filename });
        applyBgToDocument(filename, fitting);

        if (lockToChat && useChatStore.getState().mode !== 'welcome') {
            void useChatStore.getState().updateMetadata({ custom_background: filename });
            useUiStore
                .getState()
                .pushToast('info', filename ? `Locked background "${filename}" to this chat.` : 'Cleared chat background.', 'Backgrounds');
        } else {
            const raw = useSettingsStore.getState().rawSettings as Record<string, unknown>;
            const prev = (raw.background_settings && typeof raw.background_settings === 'object'
                ? raw.background_settings
                : {}) as Record<string, unknown>;
            useSettingsStore.getState().patchRawSettings({
                background_settings: { ...prev, bg: filename, fitting },
            });
        }
        void eventSource.emit(event_types.BACKGROUND_CHANGED, filename);
    },

    clearChatBackgroundLock: async () => {
        await useChatStore.getState().updateMetadata({ custom_background: '' });
        get().syncActiveBackgroundFromState();
        useUiStore.getState().pushToast('info', 'Unlocked chat background.', 'Backgrounds');
    },

    setFitting: (fitting) => {
        set({ fitting });
        applyBgToDocument(get().activeBg, fitting);
        const raw = useSettingsStore.getState().rawSettings as Record<string, unknown>;
        const prev = (raw.background_settings && typeof raw.background_settings === 'object'
            ? raw.background_settings
            : {}) as Record<string, unknown>;
        useSettingsStore.getState().patchRawSettings({
            background_settings: { ...prev, fitting },
        });
    },

    uploadBackgrounds: async (files) => {
        let count = 0;
        let lastUploaded = '';
        for (const file of files) {
            try {
                const form = new FormData();
                form.append('avatar', file, file.name);
                const res = await apiFetch('/api/backgrounds/upload', { method: 'POST', body: form });
                if (!res.ok) throw new ApiError(`Upload failed (${res.status})`, res.status);
                const filename = (await res.text()).trim();
                if (filename) {
                    count += 1;
                    lastUploaded = filename;
                }
            } catch (error) {
                useUiStore
                    .getState()
                    .pushToast('error', error instanceof Error ? error.message : String(error), `Upload failed: ${file.name}`);
            }
        }
        if (count > 0) {
            await get().loadBackgrounds();
            if (lastUploaded) get().applyBackground(lastUploaded);
            useUiStore.getState().pushToast('success', `Uploaded ${count} background(s).`, 'Backgrounds');
        }
        return count;
    },

    deleteBackground: async (filename) => {
        try {
            const res = await apiFetch('/api/backgrounds/delete', {
                method: 'POST',
                body: JSON.stringify({ bg: filename }),
            });
            if (!res.ok) throw new ApiError(`Delete failed (${res.status})`, res.status);
            if (get().activeBg === filename) {
                get().applyBackground('');
            }
            set((state) => ({
                images: state.images.filter((i) => i.filename !== filename),
                selectedFiles: state.selectedFiles.filter((f) => f !== filename),
            }));
            useUiStore.getState().pushToast('info', `Deleted "${filename}".`, 'Backgrounds');
            return true;
        } catch (error) {
            useUiStore
                .getState()
                .pushToast('error', error instanceof Error ? error.message : String(error), 'Could not delete background');
            return false;
        }
    },

    renameBackground: async (oldName, newName) => {
        const trimmed = newName.trim();
        if (!trimmed || trimmed === oldName) return false;
        try {
            const res = await apiFetch('/api/backgrounds/rename', {
                method: 'POST',
                body: JSON.stringify({ old_bg: oldName, new_bg: trimmed }),
            });
            if (!res.ok) throw new ApiError(`Rename failed (${res.status})`, res.status);
            await get().loadBackgrounds();
            if (get().activeBg === oldName) {
                get().applyBackground(trimmed);
            }
            useUiStore.getState().pushToast('success', `Renamed to "${trimmed}".`, 'Backgrounds');
            return true;
        } catch (error) {
            useUiStore
                .getState()
                .pushToast('error', error instanceof Error ? error.message : String(error), 'Could not rename background');
            return false;
        }
    },

    toggleBulkMode: () => set((s) => ({ bulkMode: !s.bulkMode, selectedFiles: [] })),

    toggleSelectFile: (filename) =>
        set((s) => ({
            selectedFiles: s.selectedFiles.includes(filename)
                ? s.selectedFiles.filter((f) => f !== filename)
                : [...s.selectedFiles, filename],
        })),

    deleteSelectedBackgrounds: async () => {
        const targets = [...get().selectedFiles];
        for (const name of targets) {
            await get().deleteBackground(name);
        }
        set({ selectedFiles: [], bulkMode: false });
    },
}));

/* ---------- Theme, Backups, Data Maid, Moving UI & Account Admin API helpers ---------- */

export async function saveThemePreset(theme: ThemePreset): Promise<void> {
    const res = await apiFetch('/api/themes/save', {
        method: 'POST',
        body: JSON.stringify(theme),
    });
    if (!res.ok) throw new ApiError(`Could not save theme (${res.status})`, res.status);
    await useSettingsStore.getState().loadFromServer();
}

export async function deleteThemePreset(name: string): Promise<void> {
    const res = await apiFetch('/api/themes/delete', {
        method: 'POST',
        body: JSON.stringify({ name }),
    });
    if (!res.ok) throw new ApiError(`Could not delete theme (${res.status})`, res.status);
    await useSettingsStore.getState().loadFromServer();
}

export async function saveMovingUiPreset(name: string, state: Record<string, unknown>): Promise<void> {
    const res = await apiFetch('/api/moving-ui/save', {
        method: 'POST',
        body: JSON.stringify({ name, state }),
    });
    if (!res.ok) throw new ApiError(`Could not save Moving UI preset (${res.status})`, res.status);
}

export async function listChatBackups(): Promise<ChatBackupItem[]> {
    const res = await apiJson<{ backups?: ChatBackupItem[] } | ChatBackupItem[]>('/api/backups/chat/get', {});
    if (Array.isArray(res)) return res;
    return Array.isArray(res?.backups) ? res.backups : [];
}

export async function deleteChatBackup(name: string): Promise<void> {
    const res = await apiFetch('/api/backups/chat/delete', {
        method: 'POST',
        body: JSON.stringify({ name }),
    });
    if (!res.ok) throw new ApiError(`Delete backup failed (${res.status})`, res.status);
}

export async function downloadChatBackup(name: string): Promise<void> {
    const res = await apiFetch('/api/backups/chat/download', {
        method: 'POST',
        body: JSON.stringify({ name }),
    });
    if (!res.ok) throw new ApiError(`Download backup failed (${res.status})`, res.status);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name.endsWith('.jsonl') ? name : `${name}.jsonl`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

export async function generateDataMaidReport(): Promise<DataMaidReport> {
    return apiJson<DataMaidReport>('/api/data-maid/report', {});
}

export async function deleteDataMaidFiles(files: string[]): Promise<void> {
    await apiJson('/api/data-maid/delete', { files });
}

export async function changeCurrentUserName(name: string): Promise<void> {
    const res = await apiFetch('/api/users/change-name', {
        method: 'POST',
        body: JSON.stringify({ name }),
    });
    if (!res.ok) throw new ApiError(`Could not update name (${res.status})`, res.status);
}

export async function changeCurrentUserPassword(oldPassword: string, newPassword: string): Promise<void> {
    const res = await apiFetch('/api/users/change-password', {
        method: 'POST',
        body: JSON.stringify({ oldPassword, newPassword }),
    });
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new ApiError(text || `Could not change password (${res.status})`, res.status);
    }
}

export async function fetchAdminUsers(): Promise<AdminUserItem[]> {
    const data = await apiJson<AdminUserItem[]>('/api/users/get', {});
    return Array.isArray(data) ? data : [];
}

export async function adminCreateUser(payload: {
    handle: string;
    name: string;
    password?: string;
    admin?: boolean;
}): Promise<void> {
    await apiJson('/api/users/create', payload);
}

export async function adminMutateUser(
    action: 'enable' | 'disable' | 'promote' | 'demote' | 'delete',
    handle: string,
): Promise<void> {
    const res = await apiFetch(`/api/users/${action}`, {
        method: 'POST',
        body: JSON.stringify({ handle, purge: false }),
    });
    if (!res.ok) throw new ApiError(`Admin action "${action}" failed (${res.status})`, res.status);
}
