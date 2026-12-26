'use client';

import { create } from 'zustand';
import { apiFetch, apiJson, ApiError } from '@/lib/api';
import { eventSource, event_types } from '@/lib/events';
import {
    createDefaultEntry,
    detectAndConvertLorebook,
    getFreeWorldEntryUid,
    world_info_insertion_strategy,
    type WorldInfoBookMeta,
    type WorldInfoData,
    type WorldInfoEntry,
    type WorldInfoGlobalSettings,
} from '@/lib/world-info-engine';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

export interface WorldInfoStoreState {
    books: WorldInfoBookMeta[];
    bookCache: Record<string, WorldInfoData>;
    activeBookName: string | null;
    loadingList: boolean;
    loadingBook: boolean;
    savingBook: boolean;

    loadBookList: () => Promise<WorldInfoBookMeta[]>;
    loadBook: (name: string, forceReload?: boolean) => Promise<WorldInfoData | null>;
    selectActiveBook: (name: string | null) => Promise<void>;
    createBook: (name: string) => Promise<boolean>;
    saveBook: (name: string, data: WorldInfoData) => Promise<boolean>;
    deleteBook: (name: string) => Promise<boolean>;
    importBooks: (files: File[]) => Promise<string[]>;
    exportBook: (name: string) => Promise<void>;

    addEntry: (bookName: string) => Promise<WorldInfoEntry | null>;
    updateEntry: (bookName: string, uid: number, patch: Partial<WorldInfoEntry>) => Promise<void>;
    deleteEntry: (bookName: string, uid: number) => Promise<void>;
    duplicateEntry: (bookName: string, uid: number) => Promise<WorldInfoEntry | null>;

    getGlobalSettings: () => WorldInfoGlobalSettings;
    updateGlobalSettings: (patch: Partial<WorldInfoGlobalSettings>) => void;
    toggleGlobalBook: (name: string) => void;
}

export const useWorldInfoStore = create<WorldInfoStoreState>((set, get) => ({
    books: [],
    bookCache: {},
    activeBookName: null,
    loadingList: false,
    loadingBook: false,
    savingBook: false,

    loadBookList: async () => {
        set({ loadingList: true });
        try {
            const list = await apiJson<WorldInfoBookMeta[]>('/api/worldinfo/list', {});
            const safeList = Array.isArray(list) ? list : [];
            set({ books: safeList, loadingList: false });
            // Keep settings store worldNames synced for Personas / Bridge / Characters
            useSettingsStore.setState({ worldNames: safeList.map((b) => b.file_id) });
            return safeList;
        } catch (error) {
            console.error('[WorldInfo] Failed to load list:', error);
            set({ loadingList: false });
            return [];
        }
    },

    loadBook: async (name, forceReload = false) => {
        if (!name) return null;
        if (!forceReload && get().bookCache[name]) {
            return get().bookCache[name];
        }
        set({ loadingBook: true });
        try {
            const data = await apiJson<WorldInfoData>('/api/worldinfo/get', { name });
            const normalized: WorldInfoData = {
                ...(data ?? {}),
                entries: data?.entries && typeof data.entries === 'object' ? data.entries : {},
            };
            set((state) => ({
                bookCache: { ...state.bookCache, [name]: normalized },
                loadingBook: false,
            }));
            return normalized;
        } catch (error) {
            console.error(`[WorldInfo] Failed to load "${name}":`, error);
            set({ loadingBook: false });
            return null;
        }
    },

    selectActiveBook: async (name) => {
        set({ activeBookName: name });
        if (name) {
            await get().loadBook(name);
        }
    },

    createBook: async (name) => {
        const trimmed = name.trim();
        if (!trimmed) return false;
        const initial: WorldInfoData = { entries: {} };
        const ok = await get().saveBook(trimmed, initial);
        if (ok) {
            await get().loadBookList();
            set({ activeBookName: trimmed });
            useUiStore.getState().pushToast('success', `Created lorebook "${trimmed}".`, 'World Info');
        }
        return ok;
    },

    saveBook: async (name, data) => {
        if (!name) return false;
        set({ savingBook: true });
        try {
            await apiJson<{ ok: boolean }>('/api/worldinfo/edit', { name, data });
            const snapshot = structuredClone(data);
            set((state) => ({
                bookCache: { ...state.bookCache, [name]: snapshot },
                savingBook: false,
            }));
            await eventSource.emit(event_types.WORLDINFO_UPDATED, name, snapshot);
            return true;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            set({ savingBook: false });
            useUiStore.getState().pushToast('error', msg, 'Could not save lorebook');
            return false;
        }
    },

    deleteBook: async (name) => {
        if (!name) return false;
        try {
            const res = await apiFetch('/api/worldinfo/delete', {
                method: 'POST',
                body: JSON.stringify({ name }),
            });
            if (!res.ok) throw new ApiError(`Delete failed (${res.status})`, res.status);

            // Also remove from global selection if active
            const settings = get().getGlobalSettings();
            if (settings.globalSelect.includes(name)) {
                get().updateGlobalSettings({
                    globalSelect: settings.globalSelect.filter((n) => n !== name),
                });
            }

            set((state) => {
                const nextCache = { ...state.bookCache };
                delete nextCache[name];
                return {
                    bookCache: nextCache,
                    activeBookName: state.activeBookName === name ? null : state.activeBookName,
                };
            });
            await get().loadBookList();
            useUiStore.getState().pushToast('info', `Deleted lorebook "${name}".`, 'World Info');
            return true;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not delete lorebook');
            return false;
        }
    },

    importBooks: async (files) => {
        const imported: string[] = [];
        for (const file of files) {
            try {
                const rawText = await file.text();
                const parsed = JSON.parse(rawText) as unknown;
                const converted = detectAndConvertLorebook(parsed);
                if (!converted) {
                    useUiStore.getState().pushToast('error', `Unrecognized lorebook format in "${file.name}".`, 'World Info');
                    continue;
                }

                const form = new FormData();
                form.append('avatar', file, file.name);
                form.append('convertedData', JSON.stringify(converted));
                const res = await apiFetch('/api/worldinfo/import', { method: 'POST', body: form });
                if (!res.ok) {
                    throw new Error((await res.text()) || `HTTP ${res.status}`);
                }
                const payload = (await res.json()) as { name?: string };
                if (payload?.name) imported.push(payload.name);
            } catch (error) {
                const msg = error instanceof Error ? error.message : String(error);
                useUiStore.getState().pushToast('error', msg, `Could not import "${file.name}"`);
            }
        }

        if (imported.length > 0) {
            await get().loadBookList();
            const last = imported[imported.length - 1];
            await get().loadBook(last, true);
            set({ activeBookName: last });
            useUiStore
                .getState()
                .pushToast('success', `Imported ${imported.length} lorebook(s): ${imported.join(', ')}.`, 'World Info');
        }
        return imported;
    },

    exportBook: async (name) => {
        const data = await get().loadBook(name);
        if (!data) return;
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${name}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    },

    addEntry: async (bookName) => {
        const existing = await get().loadBook(bookName);
        if (!existing) return null;
        const next: WorldInfoData = structuredClone(existing);
        const uid = getFreeWorldEntryUid(next);
        const entry = createDefaultEntry(uid);
        next.entries[uid] = entry;
        await get().saveBook(bookName, next);
        return entry;
    },

    updateEntry: async (bookName, uid, patch) => {
        const existing = await get().loadBook(bookName);
        if (!existing) return;
        const current = existing.entries[uid] ?? existing.entries[String(uid)];
        if (!current) return;
        const next: WorldInfoData = structuredClone(existing);
        const key = uid in next.entries ? uid : String(uid);
        next.entries[key] = { ...current, ...patch, uid };
        await get().saveBook(bookName, next);
    },

    deleteEntry: async (bookName, uid) => {
        const existing = await get().loadBook(bookName);
        if (!existing) return;
        const next: WorldInfoData = structuredClone(existing);
        delete next.entries[uid];
        delete next.entries[String(uid)];
        await get().saveBook(bookName, next);
    },

    duplicateEntry: async (bookName, uid) => {
        const existing = await get().loadBook(bookName);
        if (!existing) return null;
        const source = existing.entries[uid] ?? existing.entries[String(uid)];
        if (!source) return null;
        const next: WorldInfoData = structuredClone(existing);
        const newUid = getFreeWorldEntryUid(next);
        const copy: WorldInfoEntry = {
            ...structuredClone(source),
            uid: newUid,
            displayIndex: newUid,
            comment: source.comment ? `${source.comment} (copy)` : '',
        };
        next.entries[newUid] = copy;
        await get().saveBook(bookName, next);
        return copy;
    },

    getGlobalSettings: () => {
        const raw = useSettingsStore.getState().rawSettings as Record<string, unknown>;
        const wiObj = (raw.world_info && typeof raw.world_info === 'object' ? raw.world_info : {}) as {
            globalSelect?: unknown;
        };
        const rawGlobalSelect = Array.isArray(wiObj.globalSelect)
            ? wiObj.globalSelect.map(String).filter(Boolean)
            : [];
        // Deduplicate global selection (preserving UX+ dedup fix!)
        const globalSelect = Array.from(new Set(rawGlobalSelect));

        return {
            globalSelect,
            depth: typeof raw.world_info_depth === 'number' ? raw.world_info_depth : 2,
            budget: typeof raw.world_info_budget === 'number' ? raw.world_info_budget : 25,
            budgetCap: typeof raw.world_info_budget_cap === 'number' ? raw.world_info_budget_cap : 0,
            recursive: Boolean(raw.world_info_recursive),
            maxRecursionSteps:
                typeof raw.world_info_max_recursion_steps === 'number' ? raw.world_info_max_recursion_steps : 0,
            caseSensitive: Boolean(raw.world_info_case_sensitive),
            matchWholeWords: Boolean(raw.world_info_match_whole_words),
            useGroupScoring: Boolean(raw.world_info_use_group_scoring),
            includeNames: raw.world_info_include_names !== false,
            characterStrategy:
                typeof raw.world_info_character_strategy === 'number'
                    ? raw.world_info_character_strategy
                    : world_info_insertion_strategy.character_first,
            minActivations: typeof raw.world_info_min_activations === 'number' ? raw.world_info_min_activations : 0,
            minActivationsDepthMax:
                typeof raw.world_info_min_activations_depth_max === 'number'
                    ? raw.world_info_min_activations_depth_max
                    : 0,
        };
    },

    updateGlobalSettings: (patch) => {
        const raw = useSettingsStore.getState().rawSettings as Record<string, unknown>;
        const wiObj = (raw.world_info && typeof raw.world_info === 'object' ? raw.world_info : {}) as Record<
            string,
            unknown
        >;
        const rawPatch: Record<string, unknown> = {};

        if (patch.globalSelect !== undefined) {
            rawPatch.world_info = {
                ...wiObj,
                globalSelect: Array.from(new Set(patch.globalSelect.filter(Boolean))),
            };
        }
        if (patch.depth !== undefined) rawPatch.world_info_depth = patch.depth;
        if (patch.budget !== undefined) rawPatch.world_info_budget = patch.budget;
        if (patch.budgetCap !== undefined) rawPatch.world_info_budget_cap = patch.budgetCap;
        if (patch.recursive !== undefined) rawPatch.world_info_recursive = patch.recursive;
        if (patch.maxRecursionSteps !== undefined) rawPatch.world_info_max_recursion_steps = patch.maxRecursionSteps;
        if (patch.caseSensitive !== undefined) rawPatch.world_info_case_sensitive = patch.caseSensitive;
        if (patch.matchWholeWords !== undefined) rawPatch.world_info_match_whole_words = patch.matchWholeWords;
        if (patch.useGroupScoring !== undefined) rawPatch.world_info_use_group_scoring = patch.useGroupScoring;
        if (patch.includeNames !== undefined) rawPatch.world_info_include_names = patch.includeNames;
        if (patch.characterStrategy !== undefined) rawPatch.world_info_character_strategy = patch.characterStrategy;
        if (patch.minActivations !== undefined) rawPatch.world_info_min_activations = patch.minActivations;
        if (patch.minActivationsDepthMax !== undefined) {
            rawPatch.world_info_min_activations_depth_max = patch.minActivationsDepthMax;
        }

        useSettingsStore.getState().patchRawSettings(rawPatch);
        void eventSource.emit(event_types.WORLDINFO_SETTINGS_UPDATED);
    },

    toggleGlobalBook: (name) => {
        const cur = get().getGlobalSettings().globalSelect;
        const next = cur.includes(name) ? cur.filter((n) => n !== name) : [...cur, name];
        get().updateGlobalSettings({ globalSelect: next });
    },
}));
