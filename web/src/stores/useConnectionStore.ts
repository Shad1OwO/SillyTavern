'use client';

import { create } from 'zustand';
import {
    CHAT_COMPLETION_SOURCES,
    TEXTGEN_TYPES,
    checkChatCompletionStatus,
    checkTextCompletionStatus,
    deletePresetOnServer,
    deleteSecretKey,
    readSecretState,
    savePresetToServer,
    writeSecretKey,
    type ModelOption,
    type SecretStateMap,
} from '@/lib/generation-api';
import { eventSource, event_types } from '@/lib/events';
import {
    DEFAULT_PROMPT_ENTRIES,
    DEFAULT_PROMPT_ORDER,
    type ContextTemplate,
    type InstructTemplate,
    type PromptManagerEntry,
    type PromptOrderItem,
} from '@/lib/prompt-builder';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

export type MainApiType = 'openai' | 'textgenerationwebui' | 'kobold' | 'novel' | 'koboldhorde';

export interface OaiSettingsSlice {
    chat_completion_source: string;
    preset_settings_openai: string;
    openai_model: string;
    claude_model: string;
    openrouter_model: string;
    google_model: string;
    deepseek_model: string;
    custom_model_id: string;
    custom_url: string;
    custom_include_body: string;
    custom_exclude_body: string;
    custom_include_headers: string;
    reverse_proxy: string;
    proxy_password: string;
    custom_prompt_post_processing: string;
    temp: number;
    top_p: number;
    top_k: number;
    min_p: number;
    frequency_penalty: number;
    presence_penalty: number;
    repetition_penalty: number;
    openai_max_context: number;
    openai_max_tokens: number;
    stream_openai: boolean;
    seed: number;
    reasoning_effort: string;
    show_thoughts: boolean;
    show_logprobs: boolean;
    prompts: PromptManagerEntry[];
    prompt_order: Array<{ character_id: number; order: PromptOrderItem[] }>;
    [key: string]: unknown;
}

export interface TextGenSettingsSlice {
    type: string;
    preset: string;
    server_urls: Record<string, string>;
    temp: number;
    top_p: number;
    top_k: number;
    min_p: number;
    rep_pen: number;
    streaming: boolean;
    seed: number;
    [key: string]: unknown;
}

export interface ConnectionStoreState {
    secrets: SecretStateMap;
    models: ModelOption[];
    connecting: boolean;
    connectedModel: string;
    connectionError: string | null;

    loadSecrets: () => Promise<void>;
    saveSecret: (key: string, value: string, label?: string) => Promise<boolean>;
    removeSecret: (key: string, id?: string) => Promise<void>;
    hasSecret: (key: string) => boolean;

    getMainApi: () => MainApiType;
    setMainApi: (api: MainApiType) => void;

    getOaiSettings: () => OaiSettingsSlice;
    updateOaiSettings: (patch: Partial<OaiSettingsSlice>) => void;
    getActiveChatModel: () => string;
    setActiveChatModel: (model: string) => void;

    getTextGenSettings: () => TextGenSettingsSlice;
    updateTextGenSettings: (patch: Partial<TextGenSettingsSlice>) => void;
    getActiveTextGenUrl: () => string;
    setActiveTextGenUrl: (url: string) => void;

    getPromptManagerState: () => { prompts: PromptManagerEntry[]; order: PromptOrderItem[] };
    togglePromptEnabled: (identifier: string) => void;
    movePromptOrder: (identifier: string, direction: 'up' | 'down') => void;
    updatePromptEntry: (identifier: string, patch: Partial<PromptManagerEntry>) => void;
    addCustomPromptEntry: (name: string, role: 'system' | 'user' | 'assistant', content: string) => void;
    removeCustomPromptEntry: (identifier: string) => void;

    // Formatting templates
    getActiveInstruct: () => InstructTemplate | null;
    getActiveContextTemplate: () => ContextTemplate | null;
    getActiveSyspromptContent: () => string;
    setFormattingTemplate: (kind: 'instruct' | 'context' | 'sysprompt' | 'reasoning', name: string) => void;
    setInstructEnabled: (enabled: boolean) => void;

    // Presets
    selectOpenAIPreset: (name: string) => void;
    selectTextGenPreset: (name: string) => void;
    saveCurrentOpenAIPreset: (name: string) => Promise<void>;
    deleteOpenAIPreset: (name: string) => Promise<void>;
    importOpenAIPreset: (file: File) => Promise<void>;
    exportCurrentOpenAIPreset: () => void;

    testConnection: () => Promise<boolean>;
}

const DEFAULT_OAI: OaiSettingsSlice = {
    chat_completion_source: 'openai',
    preset_settings_openai: 'Default',
    openai_model: 'gpt-4o',
    claude_model: 'claude-sonnet-4-5',
    openrouter_model: '',
    google_model: 'gemini-2.5-flash',
    deepseek_model: 'deepseek-chat',
    custom_model_id: '',
    custom_url: '',
    custom_include_body: '',
    custom_exclude_body: '',
    custom_include_headers: '',
    reverse_proxy: '',
    proxy_password: '',
    custom_prompt_post_processing: '',
    temp: 1,
    top_p: 1,
    top_k: 0,
    min_p: 0,
    frequency_penalty: 0,
    presence_penalty: 0,
    repetition_penalty: 1,
    openai_max_context: 16384,
    openai_max_tokens: 600,
    stream_openai: true,
    seed: -1,
    reasoning_effort: 'medium',
    show_thoughts: true,
    show_logprobs: false,
    prompts: DEFAULT_PROMPT_ENTRIES,
    prompt_order: [{ character_id: 100001, order: DEFAULT_PROMPT_ORDER }],
};

const DEFAULT_TEXTGEN: TextGenSettingsSlice = {
    type: 'ooba',
    preset: 'Default',
    server_urls: {},
    temp: 1,
    top_p: 0.95,
    top_k: 0,
    min_p: 0.05,
    rep_pen: 1.1,
    streaming: true,
    seed: -1,
};

function getModelFieldForSource(source: string): string {
    const found = CHAT_COMPLETION_SOURCES.find((s) => s.id === source);
    return found?.modelField ?? `${source}_model`;
}

export const useConnectionStore = create<ConnectionStoreState>((set, get) => ({
    secrets: {},
    models: [],
    connecting: false,
    connectedModel: '',
    connectionError: null,

    loadSecrets: async () => {
        try {
            const secrets = await readSecretState();
            set({ secrets });
        } catch (error) {
            console.warn('[Secrets] Failed to read secret state:', error);
        }
    },

    saveSecret: async (key, value, label = 'Default') => {
        try {
            await writeSecretKey(key, value, label, true);
            await get().loadSecrets();
            await eventSource.emit(event_types.SECRET_WRITTEN, key);
            useUiStore.getState().pushToast('success', 'API key saved securely on server.', 'Secrets');
            return true;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not save API key');
            return false;
        }
    },

    removeSecret: async (key, id) => {
        try {
            await deleteSecretKey(key, id);
            await get().loadSecrets();
            await eventSource.emit(event_types.SECRET_DELETED, key);
            useUiStore.getState().pushToast('info', 'API key removed.', 'Secrets');
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not delete API key');
        }
    },

    hasSecret: (key) => {
        if (!key) return false;
        const entry = get().secrets[key];
        if (typeof entry === 'boolean') return entry;
        return Array.isArray(entry) && entry.length > 0;
    },

    getMainApi: () => {
        const raw = useSettingsStore.getState().rawSettings.main_api;
        if (
            raw === 'openai' ||
            raw === 'textgenerationwebui' ||
            raw === 'kobold' ||
            raw === 'novel' ||
            raw === 'koboldhorde'
        ) {
            return raw;
        }
        return 'openai';
    },

    setMainApi: (api) => {
        useSettingsStore.getState().patchRawSettings({ main_api: api });
        void eventSource.emit(event_types.MAIN_API_CHANGED, api);
    },

    getOaiSettings: () => {
        const raw = useSettingsStore.getState().rawSettings.oai_settings as Partial<OaiSettingsSlice> | undefined;
        return {
            ...DEFAULT_OAI,
            ...(raw ?? {}),
            prompts: Array.isArray(raw?.prompts) && raw.prompts.length > 0 ? raw.prompts : DEFAULT_PROMPT_ENTRIES,
            prompt_order:
                Array.isArray(raw?.prompt_order) && raw.prompt_order.length > 0
                    ? raw.prompt_order
                    : DEFAULT_OAI.prompt_order,
        };
    },

    updateOaiSettings: (patch) => {
        const current = get().getOaiSettings();
        const next = { ...current, ...patch };
        useSettingsStore.getState().patchRawSettings({ oai_settings: next });
        if (patch.chat_completion_source && patch.chat_completion_source !== current.chat_completion_source) {
            void eventSource.emit(event_types.CHATCOMPLETION_SOURCE_CHANGED, patch.chat_completion_source);
        }
    },

    getActiveChatModel: () => {
        const oai = get().getOaiSettings();
        const field = getModelFieldForSource(oai.chat_completion_source);
        return String(oai[field] ?? '');
    },

    setActiveChatModel: (model) => {
        const oai = get().getOaiSettings();
        const field = getModelFieldForSource(oai.chat_completion_source);
        get().updateOaiSettings({ [field]: model });
        void eventSource.emit(event_types.CHATCOMPLETION_MODEL_CHANGED, model);
    },

    getTextGenSettings: () => {
        const raw = useSettingsStore.getState().rawSettings.textgenerationwebui_settings as
            | Partial<TextGenSettingsSlice>
            | undefined;
        return {
            ...DEFAULT_TEXTGEN,
            ...(raw ?? {}),
            server_urls: { ...(raw?.server_urls ?? {}) },
        };
    },

    updateTextGenSettings: (patch) => {
        const current = get().getTextGenSettings();
        const next = { ...current, ...patch };
        useSettingsStore.getState().patchRawSettings({ textgenerationwebui_settings: next });
    },

    getActiveTextGenUrl: () => {
        const tg = get().getTextGenSettings();
        const saved = tg.server_urls?.[tg.type];
        if (saved) return saved;
        const def = TEXTGEN_TYPES.find((t) => t.id === tg.type);
        return def?.defaultUrl ?? 'http://127.0.0.1:5000';
    },

    setActiveTextGenUrl: (url) => {
        const tg = get().getTextGenSettings();
        get().updateTextGenSettings({
            server_urls: {
                ...(tg.server_urls ?? {}),
                [tg.type]: url,
            },
        });
    },

    getPromptManagerState: () => {
        const oai = get().getOaiSettings();
        const prompts = Array.isArray(oai.prompts) && oai.prompts.length > 0 ? oai.prompts : DEFAULT_PROMPT_ENTRIES;
        const activeOrderEntry =
            oai.prompt_order.find((entry) => entry.character_id === 100001) ??
            oai.prompt_order[0] ?? { character_id: 100001, order: DEFAULT_PROMPT_ORDER };
        const order =
            Array.isArray(activeOrderEntry.order) && activeOrderEntry.order.length > 0
                ? activeOrderEntry.order
                : DEFAULT_PROMPT_ORDER;
        return { prompts, order };
    },

    togglePromptEnabled: (identifier) => {
        const oai = get().getOaiSettings();
        const { order } = get().getPromptManagerState();
        const nextOrder = order.map((item) =>
            item.identifier === identifier ? { ...item, enabled: !item.enabled } : item,
        );
        const others = oai.prompt_order.filter((e) => e.character_id !== 100001);
        get().updateOaiSettings({
            prompt_order: [...others, { character_id: 100001, order: nextOrder }],
        });
    },

    movePromptOrder: (identifier, direction) => {
        const oai = get().getOaiSettings();
        const { order } = get().getPromptManagerState();
        const idx = order.findIndex((i) => i.identifier === identifier);
        if (idx === -1) return;
        const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (swapIdx < 0 || swapIdx >= order.length) return;
        const nextOrder = [...order];
        [nextOrder[idx], nextOrder[swapIdx]] = [nextOrder[swapIdx], nextOrder[idx]];
        const others = oai.prompt_order.filter((e) => e.character_id !== 100001);
        get().updateOaiSettings({
            prompt_order: [...others, { character_id: 100001, order: nextOrder }],
        });
    },

    updatePromptEntry: (identifier, patch) => {
        const { prompts } = get().getPromptManagerState();
        const nextPrompts = prompts.map((p) => (p.identifier === identifier ? { ...p, ...patch } : p));
        get().updateOaiSettings({ prompts: nextPrompts });
    },

    addCustomPromptEntry: (name, role, content) => {
        const oai = get().getOaiSettings();
        const { prompts, order } = get().getPromptManagerState();
        const identifier = `custom-${Date.now()}`;
        const newEntry: PromptManagerEntry = {
            identifier,
            name: name.trim() || 'Custom Prompt',
            role,
            content,
            system_prompt: false,
            marker: false,
        };
        const nextOrder = [...order, { identifier, enabled: true }];
        const others = oai.prompt_order.filter((e) => e.character_id !== 100001);
        get().updateOaiSettings({
            prompts: [...prompts, newEntry],
            prompt_order: [...others, { character_id: 100001, order: nextOrder }],
        });
    },

    removeCustomPromptEntry: (identifier) => {
        const oai = get().getOaiSettings();
        const { prompts, order } = get().getPromptManagerState();
        const nextPrompts = prompts.filter((p) => p.identifier !== identifier);
        const nextOrder = order.filter((o) => o.identifier !== identifier);
        const others = oai.prompt_order.filter((e) => e.character_id !== 100001);
        get().updateOaiSettings({
            prompts: nextPrompts,
            prompt_order: [...others, { character_id: 100001, order: nextOrder }],
        });
    },

    getActiveInstruct: () => {
        const settings = useSettingsStore.getState();
        const name = (settings.powerUser.instruct as { preset?: string } | undefined)?.preset;
        if (!name) return (settings.instructTemplates[0] as InstructTemplate) ?? null;
        return (
            (settings.instructTemplates.find((t) => t.name === name) as InstructTemplate | undefined) ??
            (settings.instructTemplates[0] as InstructTemplate) ??
            null
        );
    },

    getActiveContextTemplate: () => {
        const settings = useSettingsStore.getState();
        const name = (settings.powerUser.context as { preset?: string } | undefined)?.preset;
        if (!name) return (settings.contextTemplates[0] as ContextTemplate) ?? null;
        return (
            (settings.contextTemplates.find((t) => t.name === name) as ContextTemplate | undefined) ??
            (settings.contextTemplates[0] as ContextTemplate) ??
            null
        );
    },

    getActiveSyspromptContent: () => {
        const settings = useSettingsStore.getState();
        const sysCfg = settings.powerUser.sysprompt as { enabled?: boolean; name?: string } | undefined;
        if (!sysCfg?.enabled || !sysCfg.name) return '';
        const found = settings.syspromptTemplates.find((t) => t.name === sysCfg.name) as { content?: string } | undefined;
        return found?.content ?? '';
    },

    setFormattingTemplate: (kind, name) => {
        const settings = useSettingsStore.getState();
        const pu = settings.powerUser;
        if (kind === 'instruct') {
            const cur = (pu.instruct as Record<string, unknown>) ?? {};
            settings.updatePowerUser({ instruct: { ...cur, preset: name } });
        } else if (kind === 'context') {
            const cur = (pu.context as Record<string, unknown>) ?? {};
            settings.updatePowerUser({ context: { ...cur, preset: name } });
        } else if (kind === 'sysprompt') {
            const cur = (pu.sysprompt as Record<string, unknown>) ?? {};
            settings.updatePowerUser({ sysprompt: { ...cur, name, enabled: Boolean(name) } });
        } else if (kind === 'reasoning') {
            const cur = (pu.reasoning as Record<string, unknown>) ?? {};
            settings.updatePowerUser({ reasoning: { ...cur, name } });
        }
    },

    setInstructEnabled: (enabled) => {
        const settings = useSettingsStore.getState();
        const cur = (settings.powerUser.instruct as Record<string, unknown>) ?? {};
        settings.updatePowerUser({ instruct: { ...cur, enabled } });
    },

    selectOpenAIPreset: (name) => {
        const settingsStore = useSettingsStore.getState();
        const names = settingsStore.openaiPresetNames;
        const idx = names.indexOf(name);
        if (idx === -1) return;

        void eventSource.emit(event_types.OAI_PRESET_CHANGED_BEFORE, { presetName: name });
        const rawJson = settingsStore.openaiPresetContents[idx];
        const presetPatch: Partial<OaiSettingsSlice> = { preset_settings_openai: name };

        if (typeof rawJson === 'string' && rawJson.trim()) {
            try {
                const parsed = JSON.parse(rawJson) as Record<string, unknown>;
                const connectionKeys = new Set([
                    'chat_completion_source',
                    'custom_url',
                    'reverse_proxy',
                    'proxy_password',
                    'custom_include_body',
                    'custom_exclude_body',
                    'custom_include_headers',
                    ...CHAT_COMPLETION_SOURCES.map((s) => s.modelField),
                ]);
                for (const [k, v] of Object.entries(parsed)) {
                    if (!connectionKeys.has(k)) {
                        presetPatch[k] = v;
                    }
                }
                // Normalize SillyTavern OpenAI preset field aliases (`temperature` -> `temp`)
                if (typeof parsed.temperature === 'number' && typeof parsed.temp !== 'number') {
                    presetPatch.temp = parsed.temperature;
                }
            } catch (error) {
                console.warn('[Presets] Could not parse OpenAI preset JSON:', error);
            }
        }

        get().updateOaiSettings(presetPatch);
        void eventSource.emit(event_types.OAI_PRESET_CHANGED_AFTER, { presetName: name });
        void eventSource.emit(event_types.PRESET_CHANGED, { apiId: 'openai', name });
        useUiStore.getState().pushToast('info', `Selected preset "${name}".`, 'Presets');
    },

    selectTextGenPreset: (name) => {
        const settingsStore = useSettingsStore.getState();
        const idx = settingsStore.textgenPresetNames.indexOf(name);
        if (idx === -1) return;
        const rawJson = settingsStore.textgenPresetContents[idx];
        const patch: Partial<TextGenSettingsSlice> = { preset: name };
        if (typeof rawJson === 'string' && rawJson.trim()) {
            try {
                const parsed = JSON.parse(rawJson) as Record<string, unknown>;
                for (const [k, v] of Object.entries(parsed)) {
                    if (k !== 'type' && k !== 'server_urls') {
                        patch[k] = v;
                    }
                }
            } catch (error) {
                console.warn('[Presets] Could not parse TextGen preset JSON:', error);
            }
        }
        get().updateTextGenSettings(patch);
        void eventSource.emit(event_types.PRESET_CHANGED, { apiId: 'textgenerationwebui', name });
        useUiStore.getState().pushToast('info', `Selected preset "${name}".`, 'Presets');
    },

    saveCurrentOpenAIPreset: async (name) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        const oai = get().getOaiSettings();
        try {
            await savePresetToServer('openai', trimmed, oai);
            get().updateOaiSettings({ preset_settings_openai: trimmed });
            await useSettingsStore.getState().loadFromServer();
            await eventSource.emit(event_types.OAI_PRESET_SAVED, trimmed);
            useUiStore.getState().pushToast('success', `Saved preset "${trimmed}".`, 'Presets');
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not save preset');
        }
    },

    deleteOpenAIPreset: async (name) => {
        try {
            await deletePresetOnServer('openai', name);
            await useSettingsStore.getState().loadFromServer();
            await eventSource.emit(event_types.PRESET_DELETED, { apiId: 'openai', name });
            useUiStore.getState().pushToast('info', `Deleted preset "${name}".`, 'Presets');
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, 'Could not delete preset');
        }
    },

    importOpenAIPreset: async (file) => {
        // Preserves uxplus JSON error handling on preset import
        let data: Record<string, unknown>;
        try {
            data = JSON.parse(await file.text()) as Record<string, unknown>;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, `Could not import "${file.name}"`);
            return;
        }
        const presetName = String(data.name || file.name.replace(/\.json$/i, '')).trim();
        if (!presetName) return;
        try {
            await savePresetToServer('openai', presetName, data);
            get().updateOaiSettings({
                ...data,
                preset_settings_openai: presetName,
            });
            await useSettingsStore.getState().loadFromServer();
            useUiStore.getState().pushToast('success', `Imported preset "${presetName}".`, 'Presets');
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            useUiStore.getState().pushToast('error', msg, `Could not import "${file.name}"`);
        }
    },

    exportCurrentOpenAIPreset: () => {
        const oai = get().getOaiSettings();
        const name = oai.preset_settings_openai || 'preset';
        const blob = new Blob([JSON.stringify(oai, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${name}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    },

    testConnection: async () => {
        const mainApi = get().getMainApi();
        set({ connecting: true, connectionError: null });

        try {
            if (mainApi === 'openai') {
                const oai = get().getOaiSettings();
                const statusPayload: Record<string, unknown> = {
                    chat_completion_source: oai.chat_completion_source,
                    reverse_proxy: oai.reverse_proxy || undefined,
                    proxy_password: oai.proxy_password || undefined,
                    custom_url: oai.custom_url || undefined,
                    custom_include_headers: oai.custom_include_headers || undefined,
                    custom_include_body: oai.custom_include_body || undefined,
                };

                const models = await checkChatCompletionStatus(statusPayload);
                const currentModel = get().getActiveChatModel();
                const resolvedModel = currentModel || models[0]?.id || oai.chat_completion_source;
                if (!currentModel && models[0]?.id) {
                    get().setActiveChatModel(models[0].id);
                }

                set({
                    connecting: false,
                    models,
                    connectedModel: resolvedModel,
                    connectionError: null,
                });
                useUiStore.getState().setServerInfo({ onlineStatus: resolvedModel });
                await eventSource.emit(event_types.ONLINE_STATUS_CHANGED, resolvedModel);
                useUiStore
                    .getState()
                    .pushToast(
                        'success',
                        models.length > 0 ? `Connected (${models.length} model(s) loaded).` : 'Connected to API.',
                        'API Connection',
                    );
                return true;
            }

            if (mainApi === 'textgenerationwebui') {
                const tg = get().getTextGenSettings();
                const apiServer = get().getActiveTextGenUrl();
                const res = await checkTextCompletionStatus({
                    api_type: tg.type,
                    api_server: apiServer,
                });
                const resolved = res.activeModel || res.models[0]?.id || tg.type;
                set({
                    connecting: false,
                    models: res.models,
                    connectedModel: resolved,
                    connectionError: null,
                });
                useUiStore.getState().setServerInfo({ onlineStatus: resolved });
                await eventSource.emit(event_types.ONLINE_STATUS_CHANGED, resolved);
                useUiStore.getState().pushToast('success', `Connected to ${resolved}.`, 'Text Completion');
                return true;
            }

            set({ connecting: false, connectionError: `Connection check for "${mainApi}" is not configured yet.` });
            return false;
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            set({ connecting: false, connectionError: msg, connectedModel: '' });
            useUiStore.getState().setServerInfo({ onlineStatus: 'no_connection' });
            await eventSource.emit(event_types.ONLINE_STATUS_CHANGED, 'no_connection');
            useUiStore.getState().pushToast('error', msg, 'Connection failed');
            return false;
        }
    },
}));
