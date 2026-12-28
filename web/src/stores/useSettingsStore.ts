'use client';

import { create } from 'zustand';
import type {
    ParsedSettings,
    PowerUserSettings,
    SettingsGetResponse,
    ThemePreset,
    UiStyle,
} from '@/types/sillytavern';
import { fetchSettingsBundle, saveSettingsRaw } from '@/lib/api';
import { eventSource, event_types } from '@/lib/events';
import { accountStorage, debounce } from '@/lib/storage';
import {
    applyPowerUserTheme,
    applyUxClasses,
    extractThemePresetFields,
    normalizeUiStyle,
} from '@/lib/theme';

const SAVE_DEBOUNCE_MS = 1000;

export interface SettingsStoreState {
    loaded: boolean;
    saving: boolean;
    lastSavedAt: number | null;
    saveError: string | null;

    /** Full parsed settings.json preserving every unknown & extension key. */
    rawSettings: ParsedSettings;
    powerUser: PowerUserSettings;
    extensionSettings: Record<string, unknown>;

    /** Server bundle collections returned by /api/settings/get. */
    themes: ThemePreset[];
    worldNames: string[];
    openaiPresetNames: string[];
    openaiPresetContents: string[];
    textgenPresetNames: string[];
    textgenPresetContents: string[];
    koboldPresetNames: string[];
    novelaiPresetNames: string[];
    instructTemplates: Record<string, unknown>[];
    contextTemplates: Record<string, unknown>[];
    syspromptTemplates: Record<string, unknown>[];
    reasoningTemplates: Record<string, unknown>[];
    quickReplyPresets: Record<string, unknown>[];
    enableExtensions: boolean;
    enableExtensionsAutoUpdate: boolean;
    enableAccounts: boolean;

    loadFromServer: () => Promise<SettingsGetResponse>;
    saveNow: () => Promise<void>;
    saveDebounced: () => void;
    updatePowerUser: (patch: Partial<PowerUserSettings>) => void;
    updateExtensionSettings: (patch: Record<string, unknown>) => void;
    setUiStyle: (style: UiStyle) => void;
    setBasicMode: (enabled: boolean) => void;
    applyThemePreset: (themeName: string) => void;
    patchRawSettings: (patch: Partial<ParsedSettings>) => void;
}

const DEFAULT_POWER_USER: PowerUserSettings = {
    ui_style: 'classic',
    ui_basic_settings: false,
    ui_checklist_dismissed: false,
    ui_mobile_auto: true,
    ui_mobile_swipe: true,
    ui_mobile_enter_to_send: false,
    font_scale: 1,
    blur_strength: 10,
    shadow_width: 2,
    chat_width: 50,
};

let debouncedPersist: (() => void) | null = null;

function getDebouncedPersist(saveNow: () => Promise<void>): () => void {
    if (!debouncedPersist) {
        debouncedPersist = debounce(() => {
            void saveNow();
        }, SAVE_DEBOUNCE_MS);
    }
    return debouncedPersist;
}

export const useSettingsStore = create<SettingsStoreState>((set, get) => ({
    loaded: false,
    saving: false,
    lastSavedAt: null,
    saveError: null,

    rawSettings: {},
    powerUser: { ...DEFAULT_POWER_USER },
    extensionSettings: {},

    themes: [],
    worldNames: [],
    openaiPresetNames: [],
    openaiPresetContents: [],
    textgenPresetNames: [],
    textgenPresetContents: [],
    koboldPresetNames: [],
    novelaiPresetNames: [],
    instructTemplates: [],
    contextTemplates: [],
    syspromptTemplates: [],
    reasoningTemplates: [],
    quickReplyPresets: [],
    enableExtensions: true,
    enableExtensionsAutoUpdate: true,
    enableAccounts: false,

    loadFromServer: async () => {
        const bundle = await fetchSettingsBundle();
        let parsed: ParsedSettings = {};
        if (typeof bundle.settings === 'string' && bundle.settings.trim()) {
            parsed = JSON.parse(bundle.settings) as ParsedSettings;
        }

        const mergedPowerUser: PowerUserSettings = {
            ...DEFAULT_POWER_USER,
            ...(parsed.power_user ?? {}),
            ui_style: normalizeUiStyle(parsed.power_user?.ui_style),
        };

        const extensionSettings = {
            ...(parsed.extension_settings ?? {}),
        };

        await eventSource.emit(event_types.SETTINGS_LOADED_BEFORE, parsed);

        accountStorage.setSaveCallback(() => {
            get().saveDebounced();
        });
        accountStorage.init(parsed.account_storage ?? {});

        set({
            loaded: true,
            rawSettings: {
                ...parsed,
                power_user: mergedPowerUser,
                extension_settings: extensionSettings,
            },
            powerUser: mergedPowerUser,
            extensionSettings,
            themes: Array.isArray(bundle.themes) ? bundle.themes : [],
            worldNames: Array.isArray(bundle.world_names) ? bundle.world_names : [],
            openaiPresetNames: Array.isArray(bundle.openai_setting_names) ? bundle.openai_setting_names : [],
            openaiPresetContents: Array.isArray(bundle.openai_settings) ? bundle.openai_settings : [],
            textgenPresetNames: Array.isArray(bundle.textgenerationwebui_preset_names)
                ? bundle.textgenerationwebui_preset_names
                : [],
            textgenPresetContents: Array.isArray(bundle.textgenerationwebui_presets)
                ? bundle.textgenerationwebui_presets
                : [],
            koboldPresetNames: Array.isArray(bundle.koboldai_setting_names) ? bundle.koboldai_setting_names : [],
            novelaiPresetNames: Array.isArray(bundle.novelai_setting_names) ? bundle.novelai_setting_names : [],
            instructTemplates: Array.isArray(bundle.instruct) ? bundle.instruct : [],
            contextTemplates: Array.isArray(bundle.context) ? bundle.context : [],
            syspromptTemplates: Array.isArray(bundle.sysprompt) ? bundle.sysprompt : [],
            reasoningTemplates: Array.isArray(bundle.reasoning) ? bundle.reasoning : [],
            quickReplyPresets: Array.isArray(bundle.quickReplyPresets) ? bundle.quickReplyPresets : [],
            enableExtensions: Boolean(bundle.enable_extensions),
            enableExtensionsAutoUpdate: Boolean(bundle.enable_extensions_auto_update),
            enableAccounts: Boolean(bundle.enable_accounts),
        });

        applyPowerUserTheme(mergedPowerUser);
        await eventSource.emit(event_types.SETTINGS_LOADED);
        await eventSource.emit(event_types.SETTINGS_LOADED_AFTER, get().rawSettings);

        return bundle;
    },

    saveNow: async () => {
        const state = get();
        if (!state.loaded) return;

        const payload: ParsedSettings = {
            ...state.rawSettings,
            power_user: state.powerUser,
            extension_settings: state.extensionSettings,
            account_storage: accountStorage.getState(),
        };

        set({ saving: true, saveError: null });
        try {
            await saveSettingsRaw(payload);
            set({ saving: false, lastSavedAt: Date.now(), rawSettings: payload });
            await eventSource.emit(event_types.SETTINGS_UPDATED);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.error('[Settings] Failed to save settings:', error);
            set({ saving: false, saveError: message });
        }
    },

    saveDebounced: () => {
        const persist = getDebouncedPersist(get().saveNow);
        persist();
    },

    updatePowerUser: (patch) => {
        const nextPowerUser: PowerUserSettings = {
            ...get().powerUser,
            ...patch,
        };
        set((state) => ({
            powerUser: nextPowerUser,
            rawSettings: {
                ...state.rawSettings,
                power_user: nextPowerUser,
            },
        }));
        applyPowerUserTheme(nextPowerUser);
        get().saveDebounced();
    },

    setUiStyle: (style) => {
        const normalized = normalizeUiStyle(style);
        const current = get().powerUser;
        const basic = Boolean(current.ui_basic_settings);
        const mobileAuto = current.ui_mobile_auto !== false;
        const nextPowerUser: PowerUserSettings = {
            ...current,
            ui_style: normalized,
        };
        set((state) => ({
            powerUser: nextPowerUser,
            rawSettings: {
                ...state.rawSettings,
                power_user: nextPowerUser,
            },
        }));
        applyUxClasses(normalized, basic, true, mobileAuto);
        get().saveDebounced();
    },

    setBasicMode: (enabled) => {
        const current = get().powerUser;
        const style = normalizeUiStyle(current.ui_style);
        const mobileAuto = current.ui_mobile_auto !== false;
        const nextPowerUser: PowerUserSettings = {
            ...current,
            ui_basic_settings: enabled,
        };
        set((state) => ({
            powerUser: nextPowerUser,
            rawSettings: {
                ...state.rawSettings,
                power_user: nextPowerUser,
            },
        }));
        applyUxClasses(style, enabled, true, mobileAuto);
        get().saveDebounced();
    },

    applyThemePreset: (themeName) => {
        const preset = get().themes.find((item) => item.name === themeName);
        if (!preset) return;
        const fields = extractThemePresetFields(preset);
        get().updatePowerUser(fields);
    },

    updateExtensionSettings: (patch) => {
        set((state) => {
            const nextExt = {
                ...state.extensionSettings,
                ...patch,
            };
            return {
                extensionSettings: nextExt,
                rawSettings: {
                    ...state.rawSettings,
                    extension_settings: nextExt,
                },
            };
        });
        get().saveDebounced();
    },

    patchRawSettings: (patch) => {
        set((state) => {
            const nextRaw = {
                ...state.rawSettings,
                ...patch,
            };
            return {
                rawSettings: nextRaw,
                ...(patch.extension_settings ? { extensionSettings: { ...patch.extension_settings } } : {}),
                ...(patch.power_user ? { powerUser: { ...state.powerUser, ...patch.power_user } } : {}),
            };
        });
        get().saveDebounced();
    },
}));
