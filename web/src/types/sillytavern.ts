/**
 * Core TypeScript definitions mirroring SillyTavern 1.20.1 + UX+ backend & settings contracts.
 * Unknown properties are intentionally preserved via index signatures so existing user data
 * and third-party extension settings are never dropped on save.
 */

export type UiStyle = 'classic' | 'enhanced' | 'sidebar';

export type DrawerId =
    | 'ai-config'
    | 'api-connections'
    | 'formatting'
    | 'scripts'
    | 'world-info'
    | 'user-settings'
    | 'extensions'
    | 'personas'
    | 'characters';

export interface UserViewModel {
    handle: string;
    name: string;
    created?: number;
    avatar: string;
    password: boolean;
}

export interface CurrentUserProfile extends UserViewModel {
    admin: boolean;
}

export interface ServerVersionInfo {
    pkgVersion: string;
    gitBranch?: string;
    gitRevision?: string;
    commitDate?: string;
    isLatest?: boolean;
    agent?: string;
}

export interface ThemePreset {
    name: string;
    main_text_color?: string;
    italics_text_color?: string;
    underline_text_color?: string;
    quote_text_color?: string;
    blur_tint_color?: string;
    chat_tint_color?: string;
    user_mes_blur_tint_color?: string;
    bot_mes_blur_tint_color?: string;
    shadow_color?: string;
    border_color?: string;
    fastui_bg_color?: string;
    blur_strength?: number;
    shadow_width?: number;
    font_scale?: number;
    chat_width?: number;
    avatar_style?: number;
    chat_display?: number;
    fast_ui_mode?: boolean;
    waifuMode?: boolean;
    noShadows?: boolean;
    custom_css?: string;
    [key: string]: unknown;
}

export interface PowerUserSettings {
    theme?: string;
    ui_style?: UiStyle;
    ui_basic_settings?: boolean;
    ui_checklist_dismissed?: boolean;
    main_text_color?: string;
    italics_text_color?: string;
    underline_text_color?: string;
    quote_text_color?: string;
    blur_tint_color?: string;
    chat_tint_color?: string;
    user_mes_blur_tint_color?: string;
    bot_mes_blur_tint_color?: string;
    shadow_color?: string;
    border_color?: string;
    fastui_bg_color?: string;
    blur_strength?: number;
    shadow_width?: number;
    font_scale?: number;
    chat_width?: number;
    avatar_style?: number;
    chat_display?: number;
    toastr_position?: string;
    fast_ui_mode?: boolean;
    noShadows?: boolean;
    custom_css?: string;
    smooth_streaming?: boolean;
    smooth_streaming_speed?: number;
    smooth_streaming_no_think?: boolean;
    personas?: Record<string, string>;
    persona_descriptions?: Record<string, unknown>;
    default_persona?: string;
    [key: string]: unknown;
}

export interface WorldInfoSettings {
    world_info?: {
        globalSelect?: string[];
        [key: string]: unknown;
    };
    world_info_depth?: number;
    world_info_budget?: number;
    world_info_recursive?: boolean;
    [key: string]: unknown;
}

export interface ParsedSettings {
    firstRun?: boolean;
    username?: string;
    user_avatar?: string;
    main_api?: string;
    api_server?: string;
    amount_gen?: number;
    max_context?: number;
    power_user?: PowerUserSettings;
    extension_settings?: Record<string, unknown>;
    oai_settings?: Record<string, unknown>;
    textgenerationwebui_settings?: Record<string, unknown>;
    world_info_settings?: WorldInfoSettings;
    account_storage?: Record<string, string>;
    [key: string]: unknown;
}

export interface RequestCompressionConfig {
    enabled: boolean;
    minPayloadSize: number;
    maxPayloadSize: number;
    timeout: number;
}

export interface SettingsGetResponse {
    settings: string;
    koboldai_settings: string[];
    koboldai_setting_names: string[];
    world_names: string[];
    novelai_settings: string[];
    novelai_setting_names: string[];
    openai_settings: string[];
    openai_setting_names: string[];
    textgenerationwebui_presets: string[];
    textgenerationwebui_preset_names: string[];
    themes: ThemePreset[];
    movingUIPresets: Record<string, unknown>[];
    quickReplyPresets: Record<string, unknown>[];
    instruct: Record<string, unknown>[];
    context: Record<string, unknown>[];
    sysprompt: Record<string, unknown>[];
    reasoning: Record<string, unknown>[];
    enable_extensions: boolean;
    enable_extensions_auto_update: boolean;
    enable_accounts: boolean;
    request_compression: RequestCompressionConfig;
}

export interface LocaleDescriptor {
    lang: string;
    display: string;
}

export interface CharacterSummary {
    name: string;
    avatar: string;
    description?: string;
    chat?: string;
    create_date?: string;
    date_added?: number;
    date_last_chat?: number;
    fav?: boolean | string;
    [key: string]: unknown;
}

export interface ToastItem {
    id: string;
    level: 'info' | 'success' | 'warning' | 'error';
    title?: string;
    message: string;
    createdAt: number;
}
