'use client';

/**
 * Built-in Extension #2: Quick Replies v2.
 * Persists Quick Reply sets via `/api/quick-replies/save` & `/api/quick-replies/delete`
 * and active set selection in `extension_settings.quickReplyV2`.
 */

import { create } from 'zustand';
import { apiFetch, ApiError } from '@/lib/api';
import { executeSlashCommands } from '@/lib/slash-commands';
import { useChatStore } from '@/stores/useChatStore';
import { useGenerationStore } from '@/stores/useGenerationStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

export interface QuickReplyItem {
    id: number;
    label: string;
    title: string;
    message: string;
    icon?: string;
    showLabel?: boolean;
    preventAutoExecute?: boolean;
    isHidden?: boolean;
    executeOnStartup?: boolean;
    executeOnUser?: boolean;
    executeOnAi?: boolean;
    executeOnChatChange?: boolean;
}

export interface QuickReplySet {
    version?: number;
    name: string;
    disableSend?: boolean;
    placeBeforeInput?: boolean;
    injectInput?: boolean;
    qrList: QuickReplyItem[];
}

export interface QuickReplyConfig {
    isEnabled: boolean;
    isCombined: boolean;
    showPopoutButton: boolean;
    config: {
        setList: Array<{ set: string; isVisible: boolean }>;
    };
}

const DEFAULT_QR_CONFIG: QuickReplyConfig = {
    isEnabled: true,
    isCombined: false,
    showPopoutButton: false,
    config: {
        setList: [],
    },
};

export interface QuickReplyStoreState {
    sets: QuickReplySet[];
    activeEditorSet: string | null;

    syncSetsFromSettingsBundle: (rawPresets: Record<string, unknown>[]) => void;
    getConfig: () => QuickReplyConfig;
    updateConfig: (patch: Partial<QuickReplyConfig>) => void;
    toggleSetVisible: (name: string) => void;
    setActiveEditorSet: (name: string | null) => void;
    createSet: (name: string) => Promise<boolean>;
    saveSet: (setObj: QuickReplySet) => Promise<boolean>;
    deleteSet: (name: string) => Promise<boolean>;
    addQuickReply: (setName: string, label: string, message: string) => Promise<void>;
    updateQuickReply: (setName: string, id: number, patch: Partial<QuickReplyItem>) => Promise<void>;
    deleteQuickReply: (setName: string, id: number) => Promise<void>;
    getVisibleQuickReplies: () => QuickReplyItem[];
    executeQuickReply: (item: QuickReplyItem) => Promise<void>;
}

function normalizeQrSet(raw: Record<string, unknown>): QuickReplySet {
    const rawList = Array.isArray(raw.qrList) ? raw.qrList : [];
    const qrList: QuickReplyItem[] = rawList
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => ({
            id: typeof item.id === 'number' ? item.id : idx + 1,
            label: String(item.label ?? ''),
            title: String(item.title ?? ''),
            message: String(item.message ?? ''),
            icon: typeof item.icon === 'string' ? item.icon : '',
            showLabel: item.showLabel !== false,
            preventAutoExecute: Boolean(item.preventAutoExecute),
            isHidden: Boolean(item.isHidden),
            executeOnStartup: Boolean(item.executeOnStartup),
            executeOnUser: Boolean(item.executeOnUser),
            executeOnAi: Boolean(item.executeOnAi),
            executeOnChatChange: Boolean(item.executeOnChatChange),
        }));
    return {
        version: typeof raw.version === 'number' ? raw.version : 2,
        name: String(raw.name ?? 'Default'),
        disableSend: Boolean(raw.disableSend),
        placeBeforeInput: Boolean(raw.placeBeforeInput),
        injectInput: Boolean(raw.injectInput),
        qrList,
    };
}

const qrSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleQuickReplySave(setName: string, callback: () => void, delayMs = 300): void {
    const existing = qrSaveTimers.get(setName);
    if (existing) clearTimeout(existing);
    qrSaveTimers.set(
        setName,
        setTimeout(() => {
            qrSaveTimers.delete(setName);
            callback();
        }, delayMs),
    );
}

export const useQuickReplyStore = create<QuickReplyStoreState>((set, get) => ({
    sets: [],
    activeEditorSet: null,

    syncSetsFromSettingsBundle: (rawPresets) => {
        const parsed = Array.isArray(rawPresets)
            ? rawPresets.map((item) => normalizeQrSet(item))
            : [];
        parsed.sort((a, b) => a.name.localeCompare(b.name));
        set((state) => ({
            sets: parsed,
            activeEditorSet:
                state.activeEditorSet && parsed.some((s) => s.name === state.activeEditorSet)
                    ? state.activeEditorSet
                    : (parsed[0]?.name ?? null),
        }));
    },

    getConfig: () => {
        const ext = useSettingsStore.getState().extensionSettings;
        const saved = (ext.quickReplyV2 && typeof ext.quickReplyV2 === 'object'
            ? ext.quickReplyV2
            : {}) as Partial<QuickReplyConfig>;
        return {
            ...DEFAULT_QR_CONFIG,
            ...saved,
            config: {
                setList: Array.isArray(saved.config?.setList) ? saved.config.setList : [],
            },
        };
    },

    updateConfig: (patch) => {
        const cur = get().getConfig();
        const next: QuickReplyConfig = { ...cur, ...patch };
        useSettingsStore.getState().updateExtensionSettings({ quickReplyV2: next });
    },

    toggleSetVisible: (name) => {
        const cur = get().getConfig();
        const list = [...cur.config.setList];
        const idx = list.findIndex((entry) => entry.set === name);
        if (idx >= 0) {
            list[idx] = { ...list[idx], isVisible: !list[idx].isVisible };
        } else {
            list.push({ set: name, isVisible: true });
        }
        get().updateConfig({ config: { setList: list } });
    },

    setActiveEditorSet: (name) => set({ activeEditorSet: name }),

    createSet: async (name) => {
        const trimmed = name.trim();
        if (!trimmed) return false;
        const newSet: QuickReplySet = { version: 2, name: trimmed, qrList: [] };
        const ok = await get().saveSet(newSet);
        if (ok) {
            set({ activeEditorSet: trimmed });
            // Auto-enable visibility for newly created set
            const cur = get().getConfig();
            if (!cur.config.setList.some((s) => s.set === trimmed)) {
                get().toggleSetVisible(trimmed);
            }
            useUiStore.getState().pushToast('success', `Created Quick Reply set "${trimmed}".`, 'Quick Replies');
        }
        return ok;
    },

    saveSet: async (setObj) => {
        // Optimistically update local state so UI stays responsive
        set((state) => {
            const exists = state.sets.some((s) => s.name === setObj.name);
            const next = exists
                ? state.sets.map((s) => (s.name === setObj.name ? setObj : s))
                : [...state.sets, setObj];
            next.sort((a, b) => a.name.localeCompare(b.name));
            return { sets: next };
        });

        try {
            let res = await apiFetch('/api/quick-replies/save', {
                method: 'POST',
                body: JSON.stringify(setObj),
            });
            if (res.status === 502 || res.status === 503) {
                await new Promise((r) => setTimeout(r, 150));
                res = await apiFetch('/api/quick-replies/save', {
                    method: 'POST',
                    body: JSON.stringify(setObj),
                });
            }
            if (!res.ok) throw new ApiError(`Save failed (${res.status})`, res.status);
            return true;
        } catch (error) {
            useUiStore
                .getState()
                .pushToast('error', error instanceof Error ? error.message : String(error), 'Quick Replies');
            return false;
        }
    },

    deleteSet: async (name) => {
        try {
            const res = await apiFetch('/api/quick-replies/delete', {
                method: 'POST',
                body: JSON.stringify({ name }),
            });
            if (!res.ok) throw new ApiError(`Delete failed (${res.status})`, res.status);
            const cur = get().getConfig();
            get().updateConfig({
                config: { setList: cur.config.setList.filter((s) => s.set !== name) },
            });
            set((state) => {
                const remaining = state.sets.filter((s) => s.name !== name);
                return {
                    sets: remaining,
                    activeEditorSet: state.activeEditorSet === name ? (remaining[0]?.name ?? null) : state.activeEditorSet,
                };
            });
            useUiStore.getState().pushToast('info', `Deleted Quick Reply set "${name}".`, 'Quick Replies');
            return true;
        } catch (error) {
            useUiStore
                .getState()
                .pushToast('error', error instanceof Error ? error.message : String(error), 'Quick Replies');
            return false;
        }
    },

    addQuickReply: async (setName, label, message) => {
        const target = get().sets.find((s) => s.name === setName);
        if (!target) return;
        const maxId = target.qrList.reduce((m, q) => Math.max(m, q.id), 0);
        const item: QuickReplyItem = {
            id: maxId + 1,
            label: label.trim() || 'Quick Reply',
            title: label.trim() || 'Quick Reply',
            message,
            showLabel: true,
        };
        await get().saveSet({ ...target, qrList: [...target.qrList, item] });
    },

    updateQuickReply: async (setName, id, patch) => {
        const target = get().sets.find((s) => s.name === setName);
        if (!target) return;
        const updatedSet: QuickReplySet = {
            ...target,
            qrList: target.qrList.map((q) => (q.id === id ? { ...q, ...patch, id } : q)),
        };
        set((state) => ({
            sets: state.sets.map((s) => (s.name === setName ? updatedSet : s)),
        }));
        scheduleQuickReplySave(setName, () => {
            const latest = get().sets.find((s) => s.name === setName);
            if (latest) void get().saveSet(latest);
        });
    },

    deleteQuickReply: async (setName, id) => {
        const target = get().sets.find((s) => s.name === setName);
        if (!target) return;
        const qrList = target.qrList.filter((q) => q.id !== id);
        await get().saveSet({ ...target, qrList });
    },

    getVisibleQuickReplies: () => {
        const cfg = get().getConfig();
        if (!cfg.isEnabled) return [];
        const activeNames = new Set(cfg.config.setList.filter((s) => s.isVisible).map((s) => s.set));
        const items: QuickReplyItem[] = [];
        for (const qrSet of get().sets) {
            if (!activeNames.has(qrSet.name)) continue;
            for (const q of qrSet.qrList) {
                if (!q.isHidden && q.label.trim()) items.push(q);
            }
        }
        return items;
    },

    executeQuickReply: async (item) => {
        const text = item.message.trim();
        if (!text) return;

        if (item.preventAutoExecute) {
            useChatStore.getState().setComposerText(text);
            return;
        }

        if (text.startsWith('/')) {
            await executeSlashCommands(text);
            return;
        }

        await useChatStore.getState().sendUserMessage(text);
        if (useUiStore.getState().onlineStatus !== 'no_connection') {
            void useGenerationStore.getState().generate('normal');
        }
    },
}));
