/**
 * Core TypeScript definitions mirroring SillyTavern 1.20.1 + UX+ backend & settings contracts.
 * Unknown properties are intentionally preserved via index signatures so existing user data
 * and third-party extension settings are never dropped on save.
 */

export type UiStyle = 'classic' | 'enhanced' | 'sidebar' | 'mobile';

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

export interface PersonaConnection {
    type: 'character' | 'group';
    id: string;
}

export interface PersonaDescription {
    description: string;
    position?: number;
    depth?: number;
    role?: number;
    lorebook?: string;
    title?: string;
    connections?: PersonaConnection[];
    [key: string]: unknown;
}

export interface PersonaEntry {
    avatar: string;
    name: string;
    title: string;
    description: string;
    position: number;
    depth: number;
    role: number;
    lorebook: string;
    connections: PersonaConnection[];
    isDefault: boolean;
    isActive: boolean;
    isLockedToChat: boolean;
}

export interface TagItem {
    id: string;
    name: string;
    color?: string;
    color2?: string;
    bogus_folder?: boolean;
    create_date?: number;
    [key: string]: unknown;
}

export interface PowerUserSettings {
    theme?: string;
    ui_style?: UiStyle;
    ui_basic_settings?: boolean;
    ui_checklist_dismissed?: boolean;
    ui_mobile_auto?: boolean;
    ui_mobile_swipe?: boolean;
    ui_mobile_enter_to_send?: boolean;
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
    confirm_message_delete?: boolean;
    persona_description?: string;
    personas?: Record<string, string>;
    persona_descriptions?: Record<string, PersonaDescription>;
    default_persona?: string;
    pinned_chats?: PinnedChatRef[];
    [key: string]: unknown;
}

export interface PinnedChatRef {
    file_name: string;
    avatar?: string;
    group?: string;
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
    tags?: TagItem[];
    tag_map?: Record<string, string[]>;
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

export interface CharacterV2Data {
    name?: string;
    description?: string;
    personality?: string;
    scenario?: string;
    first_mes?: string;
    mes_example?: string;
    creator_notes?: string;
    system_prompt?: string;
    post_history_instructions?: string;
    alternate_greetings?: string[];
    tags?: string[];
    creator?: string;
    character_version?: string;
    character_book?: Record<string, unknown>;
    extensions?: {
        talkativeness?: number | string;
        fav?: boolean;
        world?: string;
        depth_prompt?: {
            prompt?: string;
            depth?: number;
            role?: string;
        };
        [key: string]: unknown;
    };
    [key: string]: unknown;
}

export interface CharacterSummary {
    name: string;
    avatar: string;
    description?: string;
    personality?: string;
    scenario?: string;
    first_mes?: string;
    mes_example?: string;
    creatorcomment?: string;
    chat?: string;
    talkativeness?: number | string;
    create_date?: string;
    date_added?: number;
    date_last_chat?: number;
    chat_size?: number;
    fav?: boolean | string;
    tags?: string[];
    spec?: string;
    spec_version?: string;
    data?: CharacterV2Data;
    shallow?: boolean;
    [key: string]: unknown;
}

export interface GroupChat {
    id: string;
    name: string;
    members: string[];
    avatar_url?: string;
    allow_self_responses?: boolean;
    activation_strategy?: number;
    generation_mode?: number;
    disabled_members?: string[];
    fav?: boolean;
    chat_id?: string;
    chats?: string[];
    auto_mode_delay?: number;
    generation_mode_join_prefix?: string;
    generation_mode_join_suffix?: string;
    date_added?: number;
    create_date?: string;
    date_last_chat?: number;
    chat_size?: number;
    [key: string]: unknown;
}

export interface MessageMediaItem {
    url: string;
    type?: 'image' | 'video' | 'audio';
    title?: string;
    source?: string;
}

export interface MessageFileAttachment {
    name: string;
    url: string;
    size?: number;
    created?: number;
}

export interface MessageExtra {
    reasoning?: string;
    reasoning_duration?: number;
    reasoning_type?: string;
    reasoning_signature?: string;
    api?: string;
    model?: string;
    token_count?: number;
    bias?: string;
    title?: string;
    isSmallSys?: boolean;
    media?: MessageMediaItem[];
    media_index?: number;
    file?: MessageFileAttachment;
    bookmarks?: string[];
    [key: string]: unknown;
}

export interface SwipeInfo {
    send_date?: string | number;
    gen_started?: string | number;
    gen_finished?: string | number;
    extra?: MessageExtra;
    [key: string]: unknown;
}

export interface ChatMessage {
    name: string;
    is_user: boolean;
    is_system?: boolean;
    send_date?: string | number;
    mes: string;
    extra?: MessageExtra;
    swipe_id?: number;
    swipes?: string[];
    swipe_info?: SwipeInfo[];
    force_avatar?: string;
    original_avatar?: string;
    gen_started?: string | number;
    gen_finished?: string | number;
    [key: string]: unknown;
}

export interface ChatMetadataMap {
    integrity?: string;
    persona?: string;
    note_prompt?: string;
    note_interval?: number;
    note_position?: number;
    note_depth?: number;
    note_role?: number;
    scenario?: string;
    mes_example?: string;
    main_chat?: string;
    scriptVariables?: Record<string, unknown>;
    [key: string]: unknown;
}

export interface ChatHeaderLine {
    user_name?: string;
    character_name?: string;
    create_date?: string;
    chat_metadata?: ChatMetadataMap;
    [key: string]: unknown;
}

export interface ChatListItem {
    file_name: string;
    file_id?: string;
    file_size?: string;
    chat_items?: number;
    is_empty?: boolean;
    mes?: string;
    last_mes?: string | number;
    avatar?: string;
    group?: string;
    [key: string]: unknown;
}

export interface ToastItem {
    id: string;
    level: 'info' | 'success' | 'warning' | 'error';
    title?: string;
    message: string;
    createdAt: number;
}

export interface PopupState {
    id: string;
    kind: 'confirm' | 'input' | 'alert';
    title: string;
    message: string;
    defaultValue?: string;
    placeholder?: string;
    okText?: string;
    cancelText?: string;
    danger?: boolean;
    resolve: (value: boolean | string | null) => void;
}
