'use client';

import { create } from 'zustand';
import { apiFetch, apiJson, ApiError } from '@/lib/api';
import {
    DEFAULT_SCRIPT,
    buildScriptContext,
    normalizeScript,
    testSingleScript,
    type DedicatedScript,
} from '@/lib/scripts-engine';
import type { RunScriptsOutput } from '@/lib/scripts-sandbox';
import { useCharacterStore } from '@/stores/useCharacterStore';
import { useChatStore } from '@/stores/useChatStore';
import { usePersonaStore } from '@/stores/usePersonaStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

export interface ScriptsStoreState {
    scripts: DedicatedScript[];
    loaded: boolean;
    loading: boolean;
    saving: boolean;
    activeScriptName: string | null;
    lastTestOutput: RunScriptsOutput | null;
    runningTest: boolean;

    loadAll: () => Promise<DedicatedScript[]>;
    selectScript: (name: string | null) => void;
    createScript: (name: string) => Promise<boolean>;
    saveScript: (script: DedicatedScript) => Promise<boolean>;
    deleteScript: (name: string) => Promise<boolean>;
    importScripts: (files: File[]) => Promise<number>;
    exportScript: (name: string) => void;
    runTest: (script: DedicatedScript) => Promise<RunScriptsOutput>;
    clearTestOutput: () => void;
}

export const useScriptsStore = create<ScriptsStoreState>((set, get) => ({
    scripts: [],
    loaded: false,
    loading: false,
    saving: false,
    activeScriptName: null,
    lastTestOutput: null,
    runningTest: false,

    loadAll: async () => {
        set({ loading: true });
        try {
            const raw = await apiJson<unknown[]>('/api/scripts/all', {});
            const list = Array.isArray(raw)
                ? raw.map((item) =>
                      normalizeScript(item, (item as { name?: string } | null)?.name ?? ''),
                  )
                : [];
            list.sort((a, b) => a.name.localeCompare(b.name));
            set({ scripts: list, loaded: true, loading: false });
            useUiStore.getState().setServerInfo({
                scripts: list.map((s) => s.name),
            });
            return list;
        } catch (error) {
            console.error('[Scripts] Failed to load scripts:', error);
            set({ loading: false, loaded: true });
            return [];
        }
    },

    selectScript: (name) => set({ activeScriptName: name, lastTestOutput: null }),

    createScript: async (name) => {
        const trimmed = name.trim();
        if (!trimmed) return false;
        const script: DedicatedScript = {
            ...DEFAULT_SCRIPT,
            name: trimmed,
        };
        const ok = await get().saveScript(script);
        if (ok) {
            set({ activeScriptName: trimmed, lastTestOutput: null });
            useUiStore.getState().pushToast('success', `Created script "${trimmed}".`, 'Scripts');
        }
        return ok;
    },

    saveScript: async (script) => {
        const trimmed = script.name.trim();
        if (!trimmed) return false;
        const normalized = normalizeScript({ ...script, name: trimmed }, trimmed);
        set({ saving: true });
        try {
            const res = await apiJson<{ name: string }>('/api/scripts/save', {
                name: trimmed,
                data: normalized,
            });
            const savedName = res?.name || trimmed;
            const savedScript = { ...normalized, name: savedName };
            set((state) => {
                const exists = state.scripts.some((s) => s.name === savedName);
                const next = exists
                    ? state.scripts.map((s) => (s.name === savedName ? savedScript : s))
                    : [...state.scripts, savedScript];
                next.sort((a, b) => a.name.localeCompare(b.name));
                return { scripts: next, saving: false };
            });
            useUiStore.getState().setServerInfo({
                scripts: get().scripts.map((s) => s.name),
            });
            return true;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            set({ saving: false });
            useUiStore.getState().pushToast('error', msg, 'Could not save script');
            return false;
        }
    },

    deleteScript: async (name) => {
        if (!name) return false;
        try {
            const res = await apiFetch('/api/scripts/delete', {
                method: 'POST',
                body: JSON.stringify({ name }),
            });
            if (!res.ok && res.status !== 404) {
                throw new ApiError(`Delete failed (${res.status})`, res.status);
            }
            set((state) => ({
                scripts: state.scripts.filter((s) => s.name !== name),
                activeScriptName: state.activeScriptName === name ? null : state.activeScriptName,
                lastTestOutput: null,
            }));
            useUiStore.getState().setServerInfo({
                scripts: get().scripts.map((s) => s.name),
            });
            useUiStore.getState().pushToast('info', `Deleted script "${name}".`, 'Scripts');
            return true;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not delete script');
            return false;
        }
    },

    importScripts: async (files) => {
        let count = 0;
        let lastName: string | null = null;
        for (const file of files) {
            try {
                const text = await file.text();
                const baseName = file.name.replace(/\.(json|js)$/i, '').trim() || 'Imported Script';
                if (/\.js$/i.test(file.name)) {
                    const ok = await get().saveScript({ ...DEFAULT_SCRIPT, name: baseName, code: text });
                    if (ok) {
                        count += 1;
                        lastName = baseName;
                    }
                    continue;
                }

                const parsed = JSON.parse(text) as unknown;
                const items = Array.isArray(parsed)
                    ? parsed
                    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { entries?: unknown[] }).entries)
                        ? (parsed as { entries: unknown[] }).entries
                        : [parsed];

                for (let i = 0; i < items.length; i++) {
                    const fallback = items.length > 1 ? `${baseName}-${i + 1}` : baseName;
                    const normalized = normalizeScript(items[i], fallback);
                    if (!normalized.name) normalized.name = fallback;
                    const ok = await get().saveScript(normalized);
                    if (ok) {
                        count += 1;
                        lastName = normalized.name;
                    }
                }
            } catch (error) {
                const msg = error instanceof Error ? error.message : String(error);
                useUiStore.getState().pushToast('error', msg, `Could not import "${file.name}"`);
            }
        }

        if (count > 0) {
            if (lastName) set({ activeScriptName: lastName });
            useUiStore.getState().pushToast('success', `Imported ${count} script(s).`, 'Scripts');
        }
        return count;
    },

    exportScript: (name) => {
        const script = get().scripts.find((s) => s.name === name);
        if (!script) return;
        const blob = new Blob([JSON.stringify(script, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${script.name}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    },

    runTest: async (script) => {
        set({ runningTest: true });
        const chatState = useChatStore.getState();
        const charState = useCharacterStore.getState();
        const personaState = usePersonaStore.getState();
        const settingsState = useSettingsStore.getState();

        const activeChar = chatState.characterAvatar
            ? charState.characters.find((c) => c.avatar === chatState.characterAvatar) ?? null
            : null;
        const personaAvatar = personaState.getActivePersonaAvatar();
        const personaDesc =
            settingsState.powerUser.persona_descriptions?.[personaAvatar]?.description ??
            settingsState.powerUser.persona_description ??
            '';

        const ctx = buildScriptContext({
            character: activeChar,
            messages: chatState.messages,
            metadata: chatState.metadata,
            userName: personaState.getActivePersonaName(),
            personaDescription: personaDesc,
        });

        const output = await testSingleScript(script, ctx);
        set({ lastTestOutput: output, runningTest: false });
        return output;
    },

    clearTestOutput: () => set({ lastTestOutput: null }),
}));
