/**
 * Built-in Extension #3: Connection Manager (Connection Profiles).
 * Persists profiles under `extension_settings.connectionManager` matching SillyTavern's format.
 */

import { eventSource, event_types } from '@/lib/events';
import { useConnectionStore, type MainApiType } from '@/stores/useConnectionStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

export interface ConnectionProfile {
    id: string;
    name: string;
    mode: 'cc' | 'tc';
    api: string;
    preset?: string;
    model?: string;
    'api-url'?: string;
    proxy?: string;
    'prompt-post-processing'?: string;
    instruct?: string;
    context?: string;
    sysprompt?: string;
    reasoning?: string;
    [key: string]: unknown;
}

export interface ConnectionManagerSettings {
    selectedProfile: string | null;
    profiles: ConnectionProfile[];
}

export function getConnectionManagerSettings(): ConnectionManagerSettings {
    const ext = useSettingsStore.getState().extensionSettings;
    const saved = (ext.connectionManager && typeof ext.connectionManager === 'object'
        ? ext.connectionManager
        : {}) as Partial<ConnectionManagerSettings>;
    return {
        selectedProfile: typeof saved.selectedProfile === 'string' ? saved.selectedProfile : null,
        profiles: Array.isArray(saved.profiles) ? saved.profiles : [],
    };
}

function saveConnectionManagerSettings(next: ConnectionManagerSettings): void {
    useSettingsStore.getState().updateExtensionSettings({ connectionManager: next });
}

export function captureCurrentAsProfile(name: string, existingId?: string): ConnectionProfile {
    const conn = useConnectionStore.getState();
    const pu = useSettingsStore.getState().powerUser;
    const mainApi = conn.getMainApi();
    const oai = conn.getOaiSettings();
    const tg = conn.getTextGenSettings();

    const id =
        existingId ||
        (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `profile-${Date.now()}`);

    const instructCfg = (pu.instruct as { preset?: string } | undefined) ?? {};
    const contextCfg = (pu.context as { preset?: string } | undefined) ?? {};
    const sysCfg = (pu.sysprompt as { name?: string } | undefined) ?? {};
    const reasonCfg = (pu.reasoning as { name?: string } | undefined) ?? {};

    if (mainApi === 'openai') {
        return {
            id,
            name: name.trim(),
            mode: 'cc',
            api: oai.chat_completion_source,
            preset: oai.preset_settings_openai,
            model: conn.getActiveChatModel(),
            'api-url': oai.custom_url || '',
            proxy: oai.reverse_proxy || '',
            'prompt-post-processing': oai.custom_prompt_post_processing || '',
            instruct: instructCfg.preset ?? '',
            context: contextCfg.preset ?? '',
            sysprompt: sysCfg.name ?? '',
            reasoning: reasonCfg.name ?? '',
        };
    }

    return {
        id,
        name: name.trim(),
        mode: 'tc',
        api: tg.type,
        preset: tg.preset,
        model: conn.connectedModel || '',
        'api-url': conn.getActiveTextGenUrl(),
        instruct: instructCfg.preset ?? '',
        context: contextCfg.preset ?? '',
        sysprompt: sysCfg.name ?? '',
        reasoning: reasonCfg.name ?? '',
    };
}

export function createConnectionProfile(name: string): ConnectionProfile | null {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const settings = getConnectionManagerSettings();
    if (settings.profiles.some((p) => p.name.toLowerCase() === trimmed.toLowerCase())) {
        useUiStore.getState().pushToast('warning', `Profile "${trimmed}" already exists.`, 'Connection Profiles');
        return null;
    }
    const profile = captureCurrentAsProfile(trimmed);
    saveConnectionManagerSettings({
        selectedProfile: profile.id,
        profiles: [...settings.profiles, profile],
    });
    void eventSource.emit(event_types.CONNECTION_PROFILE_CREATED, profile);
    useUiStore.getState().pushToast('success', `Saved connection profile "${trimmed}".`, 'Connection Profiles');
    return profile;
}

export function updateConnectionProfile(id: string): void {
    const settings = getConnectionManagerSettings();
    const existing = settings.profiles.find((p) => p.id === id);
    if (!existing) return;
    const updated = captureCurrentAsProfile(existing.name, existing.id);
    saveConnectionManagerSettings({
        selectedProfile: id,
        profiles: settings.profiles.map((p) => (p.id === id ? updated : p)),
    });
    void eventSource.emit(event_types.CONNECTION_PROFILE_UPDATED, existing, updated);
    useUiStore.getState().pushToast('success', `Updated profile "${updated.name}".`, 'Connection Profiles');
}

export function deleteConnectionProfile(id: string): void {
    const settings = getConnectionManagerSettings();
    const target = settings.profiles.find((p) => p.id === id);
    if (!target) return;
    saveConnectionManagerSettings({
        selectedProfile: settings.selectedProfile === id ? null : settings.selectedProfile,
        profiles: settings.profiles.filter((p) => p.id !== id),
    });
    void eventSource.emit(event_types.CONNECTION_PROFILE_DELETED, target);
    useUiStore.getState().pushToast('info', `Deleted profile "${target.name}".`, 'Connection Profiles');
}

export async function applyConnectionProfile(id: string | null, autoConnect = true): Promise<void> {
    const settings = getConnectionManagerSettings();
    if (!id) {
        saveConnectionManagerSettings({ ...settings, selectedProfile: null });
        return;
    }
    const profile = settings.profiles.find((p) => p.id === id);
    if (!profile) return;

    const conn = useConnectionStore.getState();
    if (profile.mode === 'cc') {
        conn.setMainApi('openai' as MainApiType);
        conn.updateOaiSettings({
            chat_completion_source: profile.api || 'openai',
            ...(profile['api-url'] !== undefined ? { custom_url: profile['api-url'] } : {}),
            ...(profile.proxy !== undefined ? { reverse_proxy: profile.proxy } : {}),
            ...(profile['prompt-post-processing'] !== undefined
                ? { custom_prompt_post_processing: profile['prompt-post-processing'] }
                : {}),
        });
        if (profile.preset) conn.selectOpenAIPreset(profile.preset);
        if (profile.model) conn.setActiveChatModel(profile.model);
    } else {
        conn.setMainApi('textgenerationwebui' as MainApiType);
        conn.updateTextGenSettings({ type: profile.api || 'ooba' });
        if (profile['api-url']) conn.setActiveTextGenUrl(profile['api-url']);
        if (profile.preset) conn.selectTextGenPreset(profile.preset);
    }

    if (profile.instruct) conn.setFormattingTemplate('instruct', profile.instruct);
    if (profile.context) conn.setFormattingTemplate('context', profile.context);
    if (profile.sysprompt) conn.setFormattingTemplate('sysprompt', profile.sysprompt);
    if (profile.reasoning) conn.setFormattingTemplate('reasoning', profile.reasoning);

    saveConnectionManagerSettings({ ...settings, selectedProfile: profile.id });
    await eventSource.emit(event_types.CONNECTION_PROFILE_LOADED, profile);
    useUiStore.getState().pushToast('info', `Loaded profile "${profile.name}".`, 'Connection Profiles');

    if (autoConnect) {
        await useConnectionStore.getState().testConnection();
    }
}
