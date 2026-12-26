'use client';

/**
 * Full Compatibility Bridge exposing `window.SillyTavern.getContext()` backed
 * directly by the Next.js Zustand stores and TypeScript engines.
 * Mirrors the public contract of `public/scripts/st-context.js` so third-party
 * SillyTavern extensions continue working across the Next.js studio cutover.
 */

import DOMPurify from 'dompurify';
import showdown from 'showdown';
import type { ChatMessage } from '@/types/sillytavern';
import {
    apiFetch,
    apiJson,
    getCharacterThumbnailUrl,
    getRequestHeaders,
} from '@/lib/api';
import { eventSource, event_types } from '@/lib/events';
import {
    applyConnectionProfile,
    getConnectionManagerSettings,
} from '@/lib/extensions/connection-profiles';
import {
    generateImagePrompt,
    speakText,
    stopTtsPlayback,
    translateText,
    useExpressionsStore,
} from '@/lib/extensions/media-extensions';
import {
    TOKENIZER_OPTIONS,
    countTokensOnServer,
    summarizeActiveChat,
} from '@/lib/extensions/memory-vectors';
import { useQuickReplyStore } from '@/lib/extensions/quick-replies';
import { applyRegexScripts, regex_placement } from '@/lib/extensions/regex-engine';
import { formatMessageHtml } from '@/lib/formatter';
import { addLocaleData, getCurrentLocale, t, translate } from '@/lib/i18n';
import { useLorebookInspectorStore } from '@/lib/lorebook-inspector';
import {
    MacrosParser,
    addGlobalVariable,
    addLocalVariable,
    decrementGlobalVariable,
    decrementLocalVariable,
    deleteGlobalVariable,
    deleteLocalVariable,
    existsGlobalVariable,
    existsLocalVariable,
    getGlobalVariable,
    getLocalVariable,
    incrementGlobalVariable,
    incrementLocalVariable,
    macros,
    setGlobalVariable,
    setLocalVariable,
    substituteParams,
} from '@/lib/macros';
import { estimateTokens } from '@/lib/prompt-builder';
import { usePromptCacheStore } from '@/lib/prompt-cache-optimizer';
import { SlashCommandParser, executeSlashCommands } from '@/lib/slash-commands';
import { accountStorage } from '@/lib/storage';
import {
    ensureLegacyExtensionPortals,
    getLoadedExtensionManifest,
} from '@/lib/third-party-extensions';
import { convertCharacterBook } from '@/lib/world-info-engine';
import { useBackgroundStore } from '@/stores/useBackgroundStore';
import { useCharacterStore } from '@/stores/useCharacterStore';
import { useChatStore } from '@/stores/useChatStore';
import { useConnectionStore } from '@/stores/useConnectionStore';
import {
    registerBeforePromptHook,
    setExtensionPrompt,
    useGenerationStore,
    type GenerationType,
} from '@/stores/useGenerationStore';
import { usePersonaStore } from '@/stores/usePersonaStore';
import { useScriptsStore } from '@/stores/useScriptsStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';
import { useWorldInfoStore } from '@/stores/useWorldInfoStore';

/* ---------- Constants & Symbols matching public/scripts/st-context.js ---------- */

export const IGNORE_SYMBOL = Symbol('IGNORE');
export const UNSET_VALUE = Symbol('UNSET');

export const POPUP_TYPE = {
    TEXT: 1,
    CONFIRM: 2,
    INPUT: 3,
    DISPLAY: 4,
    CROP: 5,
} as const;

export const POPUP_RESULT = {
    AFFIRMATIVE: 1,
    NEGATIVE: 0,
    CANCELLED: null,
} as const;

export const ARGUMENT_TYPE = {
    STRING: 'string',
    NUMBER: 'number',
    BOOLEAN: 'boolean',
    LIST: 'list',
    DICTIONARY: 'dictionary',
    CLOSURE: 'closure',
    SUBCOMMAND: 'subcommand',
    RANGE: 'range',
} as const;

/* ---------- SlashCommand compatibility classes ---------- */

export class SlashCommandEnumValue {
    value: string;
    description: string;
    constructor(value: string, description = '') {
        this.value = value;
        this.description = description;
    }
}

export class SlashCommandArgument {
    description: string;
    typeList: string[];
    isRequired: boolean;
    acceptsMultiple: boolean;
    defaultValue?: string;
    constructor(init: Partial<SlashCommandArgument> = {}) {
        this.description = init.description ?? '';
        this.typeList = init.typeList ?? [ARGUMENT_TYPE.STRING];
        this.isRequired = Boolean(init.isRequired);
        this.acceptsMultiple = Boolean(init.acceptsMultiple);
        this.defaultValue = init.defaultValue;
    }
    static fromProps(props: Partial<SlashCommandArgument>): SlashCommandArgument {
        return new SlashCommandArgument(props);
    }
}

export class SlashCommandNamedArgument extends SlashCommandArgument {
    name: string;
    constructor(init: Partial<SlashCommandNamedArgument> = {}) {
        super(init);
        this.name = init.name ?? '';
    }
    static fromProps(props: Partial<SlashCommandNamedArgument>): SlashCommandNamedArgument {
        return new SlashCommandNamedArgument(props);
    }
}

export class SlashCommand {
    name: string;
    aliases: string[];
    helpString: string;
    returns: string;
    callback: (args: Record<string, string>, value: string) => string | Promise<string>;
    constructor(init: Partial<SlashCommand> = {}) {
        this.name = init.name ?? '';
        this.aliases = init.aliases ?? [];
        this.helpString = init.helpString ?? '';
        this.returns = init.returns ?? '';
        this.callback = init.callback ?? (() => '');
    }
    static fromProps(props: Partial<SlashCommand>): SlashCommand {
        return new SlashCommand(props);
    }
}

/* ---------- Popup compatibility wrapper ---------- */

export async function callGenericPopup(
    content: string | HTMLElement,
    type: number = POPUP_TYPE.TEXT,
    inputValue = '',
    options: { okButton?: string; cancelButton?: string; title?: string } = {},
): Promise<boolean | string | number | null> {
    const text = typeof content === 'string' ? content.replace(/<[^>]+>/g, '').trim() : content.textContent?.trim() ?? '';
    const title = options.title || 'SillyTavern';

    if (type === POPUP_TYPE.INPUT) {
        return useUiStore.getState().showInput({
            title,
            message: text,
            defaultValue: inputValue,
            okText: options.okButton || 'OK',
            cancelText: options.cancelButton || 'Cancel',
        });
    }

    if (type === POPUP_TYPE.CONFIRM) {
        const ok = await useUiStore.getState().showConfirm({
            title,
            message: text,
            okText: options.okButton || 'Confirm',
            cancelText: options.cancelButton || 'Cancel',
        });
        return ok ? POPUP_RESULT.AFFIRMATIVE : POPUP_RESULT.NEGATIVE;
    }

    const ok = await useUiStore.getState().showConfirm({
        title,
        message: text,
        okText: options.okButton || 'OK',
        cancelText: options.cancelButton || 'Close',
    });
    return ok ? POPUP_RESULT.AFFIRMATIVE : POPUP_RESULT.CANCELLED;
}

export class Popup {
    content: string | HTMLElement;
    type: number;
    inputValue: string;
    options: { okButton?: string; cancelButton?: string; title?: string };
    result: boolean | string | number | null = null;

    constructor(
        content: string | HTMLElement,
        type: number = POPUP_TYPE.TEXT,
        inputValue = '',
        options: { okButton?: string; cancelButton?: string; title?: string } = {},
    ) {
        this.content = content;
        this.type = type;
        this.inputValue = inputValue;
        this.options = options;
    }

    async show(): Promise<boolean | string | number | null> {
        this.result = await callGenericPopup(this.content, this.type, this.inputValue, this.options);
        return this.result;
    }
}

/* ---------- Function Tool Manager (Extension Tool Calling) ---------- */

export interface FunctionToolDefinition {
    name: string;
    displayName?: string;
    description: string;
    parameters: Record<string, unknown>;
    action: (parameters: Record<string, unknown>) => unknown | Promise<unknown>;
    formatMessage?: (parameters: Record<string, unknown>) => string;
    shouldRegister?: () => boolean;
    stealth?: boolean;
}

const registeredTools = new Map<string, FunctionToolDefinition>();

export const ToolManager = {
    registerFunctionTool(tool: FunctionToolDefinition): void {
        if (!tool?.name) return;
        registeredTools.set(tool.name, tool);
    },
    unregisterFunctionTool(name: string): void {
        registeredTools.delete(name);
    },
    getTools(): FunctionToolDefinition[] {
        return Array.from(registeredTools.values()).filter((tool) =>
            typeof tool.shouldRegister === 'function' ? Boolean(tool.shouldRegister()) : true,
        );
    },
    isToolCallingSupported(): boolean {
        return useConnectionStore.getState().getMainApi() === 'openai';
    },
    canPerformToolCalls(): boolean {
        return this.isToolCallingSupported() && this.getTools().length > 0;
    },
    async invokeTool(name: string, params: Record<string, unknown>): Promise<unknown> {
        const tool = registeredTools.get(name);
        if (!tool) throw new Error(`Tool "${name}" is not registered.`);
        return tool.action(params);
    },
};

/* ---------- Custom Providers & Keyed Provider Requests (1.20.1 API) ---------- */

export interface CustomProviderDefinition {
    name?: string;
    url?: string;
    models?: string[];
    [key: string]: unknown;
}

const customProviderRegistry = new Map<string, { id: string; definition: CustomProviderDefinition }>();
let activeCustomProviderId: string | null = null;

export const CUSTOM_PROVIDER_CONTROLS = Object.freeze({
    ENDPOINT: 'endpoint',
    MODELS: 'models',
    API_KEY: 'api_key',
});

export const customProvidersApi = {
    apiVersion: 1,
    register(providerId: string, definition: CustomProviderDefinition) {
        const id = String(providerId || '').trim();
        if (!id) throw new Error('providerId is required.');
        customProviderRegistry.set(id, { id, definition });
        return {
            id,
            unregister: () => {
                customProviderRegistry.delete(id);
                if (activeCustomProviderId === id) activeCustomProviderId = null;
            },
        };
    },
    get(providerId: string): CustomProviderDefinition | undefined {
        return customProviderRegistry.get(providerId)?.definition;
    },
    list(): Array<{ id: string; definition: CustomProviderDefinition }> {
        return Array.from(customProviderRegistry.values());
    },
    select(providerId: string | null): void {
        activeCustomProviderId = providerId;
        const found = providerId ? customProviderRegistry.get(providerId)?.definition : null;
        if (found?.url) {
            useConnectionStore.getState().updateOaiSettings({
                chat_completion_source: 'custom',
                custom_url: found.url,
            });
        }
    },
    active(): string | null {
        return activeCustomProviderId;
    },
    controls: CUSTOM_PROVIDER_CONTROLS,
};

export const providerRequestsApi = {
    apiVersion: 1,
    async send(options: {
        url: string;
        method?: string;
        headers?: Record<string, string>;
        body?: unknown;
        keyName?: string;
    }): Promise<Response> {
        return apiFetch('/api/provider-request', {
            method: 'POST',
            body: JSON.stringify(options),
        });
    },
    hasKey(keyName: string): boolean {
        return useConnectionStore.getState().hasSecret(keyName);
    },
    getKeyName(hostOrName: string): string {
        return `api_key_${hostOrName.replace(/[^a-zA-Z0-9_]/g, '_')}`;
    },
    createKeyButton(label = 'Configure API Key'): HTMLButtonElement {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = label;
        btn.onclick = () => useUiStore.getState().openDrawer('api-connections');
        return btn;
    },
};

/* ---------- Preset Manager compatibility wrapper ---------- */

export function getPresetManager(apiId?: string) {
    const conn = useConnectionStore.getState();
    const effectiveApi = apiId || conn.getMainApi();
    const isChatCompletion = effectiveApi === 'openai';

    return {
        apiId: effectiveApi,
        getSelectedPresetName(): string {
            const state = useConnectionStore.getState();
            return isChatCompletion
                ? state.getOaiSettings().preset_settings_openai
                : state.getTextGenSettings().preset;
        },
        getPresetList(): { presets: Record<string, unknown>[]; preset_names: Record<string, number> | string[] } {
            const raw = useSettingsStore.getState().rawSettings as Record<string, unknown>;
            if (isChatCompletion) {
                return {
                    presets: Array.isArray(raw.openai_settings) ? (raw.openai_settings as Record<string, unknown>[]) : [],
                    preset_names: (raw.openai_setting_names as Record<string, number>) ?? {},
                };
            }
            return {
                presets: Array.isArray(raw.textgenerationwebui_presets)
                    ? (raw.textgenerationwebui_presets as Record<string, unknown>[])
                    : [],
                preset_names: Array.isArray(raw.textgenerationwebui_preset_names)
                    ? (raw.textgenerationwebui_preset_names as string[])
                    : [],
            };
        },
        selectPreset(name: string): void {
            const state = useConnectionStore.getState();
            if (isChatCompletion) {
                state.selectOpenAIPreset(name);
            } else {
                state.selectTextGenPreset(name);
            }
        },
        async savePreset(name: string): Promise<void> {
            if (isChatCompletion) {
                await useConnectionStore.getState().saveCurrentOpenAIPreset(name);
            }
        },
        async deletePreset(name: string): Promise<void> {
            if (isChatCompletion) {
                await useConnectionStore.getState().deleteOpenAIPreset(name);
            }
        },
        getCompletionPresetByName(name: string): Record<string, unknown> | undefined {
            const list = this.getPresetList();
            if (Array.isArray(list.preset_names)) {
                const idx = list.preset_names.indexOf(name);
                return idx >= 0 ? list.presets[idx] : undefined;
            }
            const idx = list.preset_names[name];
            return typeof idx === 'number' ? list.presets[idx] : undefined;
        },
    };
}

/* ---------- Template Loader, Extension Fields, and Actions Registry ---------- */

export async function renderExtensionTemplateAsync(
    extensionName: string,
    templateName: string,
    templateData: Record<string, unknown> = {},
): Promise<string> {
    const cleanExt = extensionName.replace(/^\/+|\/+$/g, '');
    const cleanTpl = templateName.replace(/^\/+/, '').replace(/\.html$/i, '');
    const url = `/scripts/extensions/${cleanExt}/${cleanTpl}.html`;
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) {
        throw new Error(`Template not found at ${url} (${res.status})`);
    }
    let html = await res.text();
    for (const [key, value] of Object.entries(templateData)) {
        html = html.replace(new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`, 'g'), String(value ?? ''));
    }
    return html;
}

export async function writeExtensionField(
    characterId: number,
    key: string,
    value: unknown,
): Promise<void> {
    const char = useCharacterStore.getState().characters[characterId];
    if (!char) return;
    await apiJson('/api/characters/merge-attributes', {
        avatar: char.avatar,
        data: { extensions: { [key]: value } },
    });
    await useCharacterStore.getState().loadAll();
}

export async function writeExtensionFieldBulk(
    characterId: number,
    fields: Record<string, unknown>,
): Promise<void> {
    const char = useCharacterStore.getState().characters[characterId];
    if (!char) return;
    await apiJson('/api/characters/merge-attributes', {
        avatar: char.avatar,
        data: { extensions: fields },
    });
    await useCharacterStore.getState().loadAll();
}

interface ExtensionActionDef {
    id: string;
    label: string;
    icon?: string;
    onClick: () => void | Promise<void>;
}

const extensionActions = new Map<string, ExtensionActionDef>();

function uuidv4(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}

/* ---------- Full Context Builder ---------- */

export function getBridgeContext() {
    const settingsState = useSettingsStore.getState();
    const charState = useCharacterStore.getState();
    const chatState = useChatStore.getState();
    const connState = useConnectionStore.getState();
    const genState = useGenerationStore.getState();
    const personaState = usePersonaStore.getState();
    const uiState = useUiStore.getState();

    const charIdx = chatState.characterAvatar
        ? charState.characters.findIndex((c) => c.avatar === chatState.characterAvatar)
        : -1;
    const activeChar = charIdx >= 0 ? charState.characters[charIdx] : null;
    const activeGroup = chatState.groupId ? charState.groups.find((g) => g.id === chatState.groupId) : null;
    const oai = connState.getOaiSettings();

    return {
        customProviders: customProvidersApi,
        providerRequests: providerRequestsApi,
        accountStorage,
        eventSource,
        eventTypes: event_types,
        event_types,
        getRequestHeaders,
        saveSettingsDebounced: settingsState.saveDebounced,
        powerUserSettings: settingsState.powerUser,
        extensionSettings: settingsState.extensionSettings,
        chatCompletionSettings: oai,
        textCompletionSettings: connState.getTextGenSettings(),
        mainApi: connState.getMainApi(),
        maxContext: Number(oai.openai_max_context || 16384),
        characters: charState.characters,
        groups: charState.groups,
        chat: chatState.messages,
        chatMetadata: chatState.metadata,
        characterId: charIdx >= 0 ? charIdx : undefined,
        groupId: chatState.groupId,
        chatId: chatState.chatId,
        name1: personaState.getActivePersonaName(),
        name2: activeChar?.name ?? activeGroup?.name ?? '',
        onlineStatus: uiState.onlineStatus,
        isGenerating: genState.isGenerating,
        generate: (type?: GenerationType, options?: { quietPrompt?: string; forceCharAvatar?: string }) =>
            useGenerationStore.getState().generate(type, options),
        generateQuietPrompt: (opts: string | { quietPrompt: string }) => {
            const prompt = typeof opts === 'string' ? opts : opts?.quietPrompt ?? '';
            return useGenerationStore.getState().generate('quiet', { quietPrompt: prompt });
        },
        generateRaw: (opts: string | { prompt: string }) => {
            const prompt = typeof opts === 'string' ? opts : opts?.prompt ?? '';
            return useGenerationStore.getState().generate('quiet', { quietPrompt: prompt });
        },
        stopGeneration: () => useGenerationStore.getState().stopGeneration(),
        setExtensionPrompt,
        registerBeforePromptHook,
        substituteParams,
        substituteParamsExtended: (text: string, extra?: Record<string, string>) =>
            substituteParams(text, { extra }),
        macros,
        MacrosParser,
        registerMacro: MacrosParser.registerMacro.bind(MacrosParser),
        unregisterMacro: MacrosParser.unregisterMacro.bind(MacrosParser),
        SlashCommandParser,
        SlashCommand,
        SlashCommandArgument,
        SlashCommandNamedArgument,
        SlashCommandEnumValue,
        ARGUMENT_TYPE,
        registerSlashCommand: (
            name: string,
            callback: (args: Record<string, string>, value: string) => string | Promise<string>,
            aliases: string[] = [],
            helpString = '',
        ) => {
            SlashCommandParser.addCommandObject({ name, aliases, helpString, callback });
        },
        executeSlashCommands,
        executeSlashCommandsWithOptions: (script: string) => executeSlashCommands(script),
        ToolManager,
        registerFunctionTool: ToolManager.registerFunctionTool.bind(ToolManager),
        unregisterFunctionTool: ToolManager.unregisterFunctionTool.bind(ToolManager),
        isToolCallingSupported: ToolManager.isToolCallingSupported.bind(ToolManager),
        canPerformToolCalls: ToolManager.canPerformToolCalls.bind(ToolManager),
        getPresetManager,
        Popup,
        POPUP_TYPE,
        POPUP_RESULT,
        callGenericPopup,
        callPopup: callGenericPopup,
        loader: {
            show: () => useUiStore.getState().showLoader(),
            hide: () => useUiStore.getState().hideLoader(),
        },
        showLoader: () => useUiStore.getState().showLoader(),
        hideLoader: () => useUiStore.getState().hideLoader(),
        renderExtensionTemplateAsync,
        renderExtensionTemplate: renderExtensionTemplateAsync,
        writeExtensionField,
        writeExtensionFieldBulk,
        getExtensionManifest: getLoadedExtensionManifest,
        openThirdPartyExtensionMenu: () => useUiStore.getState().openDrawer('extensions'),
        variables: {
            local: {
                get: getLocalVariable,
                set: setLocalVariable,
                add: addLocalVariable,
                del: deleteLocalVariable,
                inc: incrementLocalVariable,
                dec: decrementLocalVariable,
                has: existsLocalVariable,
            },
            global: {
                get: getGlobalVariable,
                set: setGlobalVariable,
                add: addGlobalVariable,
                del: deleteGlobalVariable,
                inc: incrementGlobalVariable,
                dec: decrementGlobalVariable,
                has: existsGlobalVariable,
            },
        },
        tokenizers: TOKENIZER_OPTIONS,
        getTokenCount: (text: string) => estimateTokens(text),
        getTokenCountAsync: async (text: string) => (await countTokensOnServer(text)).count,
        getTextTokens: async (_tokenizer: number, text: string) => (await countTokensOnServer(text)).ids,
        loadWorldInfo: (name: string, forceReload?: boolean) =>
            useWorldInfoStore.getState().loadBook(name, forceReload),
        saveWorldInfo: (name: string, data: Parameters<ReturnType<typeof useWorldInfoStore.getState>['saveBook']>[1]) =>
            useWorldInfoStore.getState().saveBook(name, data),
        reloadWorldInfoEditor: () => useWorldInfoStore.getState().loadBookList(),
        updateWorldInfoList: () => useWorldInfoStore.getState().loadBookList(),
        convertCharacterBook,
        worldInfoSettings: useWorldInfoStore.getState().getGlobalSettings(),
        scripts: useScriptsStore.getState().scripts,
        openLorebookInspector: () => useLorebookInspectorStore.getState().setOpen(true),
        openPromptCacheDashboard: () => usePromptCacheStore.getState().setDashboardOpen(true),
        getCurrentChatId: () => useChatStore.getState().chatId,
        openCharacterChat: async (fileName: string) => {
            const avatar = useChatStore.getState().characterAvatar;
            if (avatar) {
                await useChatStore.getState().openCharacterChat(avatar, fileName);
            }
        },
        openGroupChat: async (groupId: string, chatId?: string) => {
            await useChatStore.getState().openGroupChat(groupId, chatId);
        },
        reloadCurrentChat: async () => {
            const s = useChatStore.getState();
            if (s.characterAvatar) {
                await s.openCharacterChat(s.characterAvatar, s.chatId ?? undefined);
            } else if (s.groupId) {
                await s.openGroupChat(s.groupId, s.chatId ?? undefined);
            }
        },
        renameChat: (newName: string) => useChatStore.getState().renameCurrentChat(newName),
        selectCharacterById: async (index: number) => {
            const target = useCharacterStore.getState().characters[index];
            if (target) {
                await useChatStore.getState().openCharacterChat(target.avatar);
            }
        },
        getCharacters: () => useCharacterStore.getState().loadAll(),
        getOneCharacter: (avatar: string) =>
            useCharacterStore.getState().characters.find((c) => c.avatar === avatar) ?? null,
        getCharacterCardFields: () => ({
            description: activeChar?.description ?? '',
            personality: activeChar?.personality ?? '',
            scenario: activeChar?.scenario ?? '',
            mesExamples: activeChar?.mes_example ?? '',
            system: activeChar?.data?.system_prompt ?? '',
            jailbreak: activeChar?.data?.post_history_instructions ?? '',
        }),
        addOneMessage: async (message: Partial<ChatMessage>) => {
            const s = useChatStore.getState();
            if (message.is_user) {
                await s.sendUserMessage(String(message.mes ?? ''));
            } else {
                await s.appendAssistantMessage(
                    String(message.name ?? activeChar?.name ?? 'Assistant'),
                    String(message.mes ?? ''),
                    message.extra,
                );
            }
        },
        deleteLastMessage: async () => {
            const s = useChatStore.getState();
            if (s.messages.length > 0) {
                await s.deleteMessage(s.messages.length - 1, false);
            }
        },
        sendSystemMessage: (type: string, text: string) => {
            useUiStore.getState().pushToast('info', text, type || 'System');
        },
        messageFormatting: (text: string, chName?: string, _isSystem?: boolean, isUser?: boolean) =>
            formatMessageHtml(text, {
                userName: personaState.getActivePersonaName(),
                charName: chName ?? activeChar?.name ?? '',
                isUser: Boolean(isUser),
                character: activeChar,
            }).html,
        saveChat: () => useChatStore.getState().saveChat(),
        saveMetadata: () => useChatStore.getState().saveChat(),
        saveMetadataDebounced: () => void useChatStore.getState().saveChat(),
        updateChatMetadata: (patch: Record<string, unknown>) => useChatStore.getState().updateMetadata(patch),
        clearChat: () => useChatStore.getState().closeToWelcome(),
        deleteMessage: (index: number) => useChatStore.getState().deleteMessage(index),
        getThumbnailUrl: (type: 'avatar' | 'persona', file: string) =>
            type === 'persona'
                ? `/thumbnail?type=persona&file=${encodeURIComponent(file)}`
                : getCharacterThumbnailUrl(file),
        getWorldInfoNames: () => [...settingsState.worldNames],
        tags: Array.isArray(settingsState.rawSettings.tags) ? settingsState.rawSettings.tags : [],
        tagMap: settingsState.rawSettings.tag_map ?? {},
        swipe: {
            left: async (index?: number) => {
                const s = useChatStore.getState();
                const targetIdx = index ?? s.messages.length - 1;
                if (targetIdx >= 0) await s.swipeMessage(targetIdx, 'left');
            },
            right: async (index?: number) => {
                const s = useChatStore.getState();
                const targetIdx = index ?? s.messages.length - 1;
                if (targetIdx >= 0) await s.swipeMessage(targetIdx, 'right');
            },
            to: async (index: number, target: number) => {
                await useChatStore.getState().swipeMessage(index, target);
            },
            isAllowed: () => !useGenerationStore.getState().isGenerating,
        },
        characterCards: {
            import: (files: File[]) =>
                useCharacterStore.getState().importDroppedFiles(files, { allowLorebooks: false }),
        },
        chatInput: {
            send: (text?: string) => useChatStore.getState().sendUserMessage(text),
            attachFiles: (files: File[]) => useChatStore.getState().attachFiles(files),
            getFiles: () => useChatStore.getState().pendingAttachments,
            clearFiles: () => useChatStore.getState().clearPendingAttachments(),
        },
        actions: {
            register: (action: ExtensionActionDef) => {
                if (action?.id) extensionActions.set(action.id, action);
            },
            list: () => Array.from(extensionActions.values()),
        },
        t,
        translate,
        getCurrentLocale,
        addLocaleData,
        applyRegexScripts,
        regex_placement,
        quickReplies: {
            getSets: () => useQuickReplyStore.getState().sets,
            execute: (item: Parameters<ReturnType<typeof useQuickReplyStore.getState>['executeQuickReply']>[0]) =>
                useQuickReplyStore.getState().executeQuickReply(item),
        },
        connectionProfiles: {
            getSettings: getConnectionManagerSettings,
            apply: applyConnectionProfile,
        },
        speakText,
        stopTtsPlayback,
        translateText,
        countTokensOnServer,
        summarizeActiveChat,
        generateImagePrompt,
        setExpression: (label: string) => useExpressionsStore.getState().setActiveExpression(label),
        applyBackground: (filename: string, options?: { lockToChat?: boolean }) =>
            useBackgroundStore.getState().applyBackground(filename, options),
        uuidv4,
        humanizedDateTime: () => new Date().toLocaleString(),
        isMobile: () => (typeof window !== 'undefined' ? window.innerWidth <= 860 : false),
        shouldSendOnEnter: () => true,
        scrollChatToBottom: () => {
            if (typeof document !== 'undefined') {
                const el = document.getElementById('chat');
                if (el) el.scrollTop = el.scrollHeight;
            }
        },
        symbols: { ignore: IGNORE_SYMBOL },
        constants: { unset: UNSET_VALUE },
        uiRuntime: 'nextjs' as const,
    };
}

export type SillyTavernBridgeContext = ReturnType<typeof getBridgeContext>;

declare global {
    interface Window {
        SillyTavern?: {
            getContext: () => SillyTavernBridgeContext;
            libs?: Record<string, unknown>;
        };
    }
}

export function installSillyTavernBridge(): void {
    if (typeof window === 'undefined') return;
    ensureLegacyExtensionPortals();
    window.SillyTavern = {
        ...(window.SillyTavern ?? {}),
        getContext: getBridgeContext,
        libs: {
            ...(window.SillyTavern?.libs ?? {}),
            DOMPurify,
            showdown,
        },
    };
    const globalWin = window as unknown as Record<string, unknown>;
    if (!globalWin.toastr) {
        globalWin.toastr = {
            info: (msg: unknown, title?: string) => useUiStore.getState().pushToast('info', String(msg ?? ''), title),
            success: (msg: unknown, title?: string) => useUiStore.getState().pushToast('success', String(msg ?? ''), title),
            warning: (msg: unknown, title?: string) => useUiStore.getState().pushToast('warning', String(msg ?? ''), title),
            error: (msg: unknown, title?: string) => useUiStore.getState().pushToast('error', String(msg ?? ''), title),
        };
    }
}
