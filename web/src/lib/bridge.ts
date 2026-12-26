'use client';

/**
 * Compatibility bridge exposing `window.SillyTavern.getContext()` backed directly
 * by the Next.js Zustand stores and core TypeScript engines.
 * Expanded incrementally across Milestones 0-5 to match public/scripts/st-context.js.
 */

import { getRequestHeaders } from '@/lib/api';
import { eventSource, event_types } from '@/lib/events';
import { addLocaleData, getCurrentLocale, t, translate } from '@/lib/i18n';
import { accountStorage } from '@/lib/storage';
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
    characters: ReturnType<typeof useUiStore.getState>['characters'];
    getWorldInfoNames: () => string[];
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
    const uiState = useUiStore.getState();

    return {
        accountStorage,
        eventSource,
        eventTypes: event_types,
        event_types,
        getRequestHeaders,
        saveSettingsDebounced: settingsState.saveDebounced,
        powerUserSettings: settingsState.powerUser,
        extensionSettings: settingsState.extensionSettings,
        characters: uiState.characters,
        getWorldInfoNames: () => [...settingsState.worldNames],
        t,
        translate,
        getCurrentLocale,
        addLocaleData,
        uiRuntime: 'nextjs',
    };
}

/**
 * Installs `window.SillyTavern` once in the browser so extensions and tooling
 * can inspect live state through the standard SillyTavern context API.
 */
export function installSillyTavernBridge(): void {
    if (typeof window === 'undefined') return;
    window.SillyTavern = {
        ...(window.SillyTavern ?? {}),
        getContext: getBridgeContext,
    };
}
