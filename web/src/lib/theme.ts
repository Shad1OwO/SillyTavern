/**
 * SillyTavern CSS theme variable engine.
 * Applies --SmartTheme* variables, blur/shadow/font/width sliders, Custom CSS,
 * and UX+ body layout classes (Classic / Enhanced / Sidebar + Basic mode).
 */

import type { PowerUserSettings, ThemePreset, UiStyle } from '@/types/sillytavern';
import { eventSource, event_types, UX_EVENTS } from '@/lib/events';

const CUSTOM_CSS_STYLE_ID = 'st-custom-css';

const DEFAULT_THEME_VARS: Record<string, string> = {
    '--SmartThemeBodyColor': 'rgb(220, 220, 210)',
    '--SmartThemeEmColor': 'rgb(145, 145, 145)',
    '--SmartThemeUnderlineColor': 'rgb(188, 231, 207)',
    '--SmartThemeQuoteColor': 'rgb(225, 138, 36)',
    '--SmartThemeBlurTintColor': 'rgba(23, 23, 23, 1)',
    '--SmartThemeChatTintColor': 'rgba(23, 23, 23, 1)',
    '--SmartThemeUserMesBlurTintColor': 'rgba(0, 0, 0, 0.3)',
    '--SmartThemeBotMesBlurTintColor': 'rgba(60, 60, 60, 0.3)',
    '--SmartThemeShadowColor': 'rgba(0, 0, 0, 0.5)',
    '--SmartThemeBorderColor': 'rgba(0, 0, 0, 0.5)',
};

/**
 * Parses rgb(), rgba(), or #hex color strings into [r, g, b, a].
 */
function parseRgba(color: string): [number, number, number, number] | null {
    const trimmed = color.trim();
    const rgbMatch = trimmed.match(
        /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*\)$/i,
    );
    if (rgbMatch) {
        return [
            Number(rgbMatch[1]),
            Number(rgbMatch[2]),
            Number(rgbMatch[3]),
            rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1,
        ];
    }

    const hexMatch = trimmed.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
    if (hexMatch) {
        let hex = hexMatch[1];
        if (hex.length === 3) {
            hex = hex
                .split('')
                .map((c) => c + c)
                .join('');
        }
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
        return [r, g, b, a];
    }

    return null;
}

function setRootVar(name: string, value: string | number | undefined): void {
    if (typeof document === 'undefined' || value === undefined || value === null || value === '') {
        return;
    }
    document.documentElement.style.setProperty(name, String(value));
}

/**
 * Applies SillyTavern color, scale, blur, shadow, width, and custom CSS settings onto the document.
 */
export function applyPowerUserTheme(powerUser: PowerUserSettings): void {
    if (typeof document === 'undefined') return;

    const mainText = powerUser.main_text_color || DEFAULT_THEME_VARS['--SmartThemeBodyColor'];
    setRootVar('--SmartThemeBodyColor', mainText);

    const parsedMain = parseRgba(mainText);
    if (parsedMain) {
        setRootVar('--SmartThemeCheckboxBgColorR', parsedMain[0]);
        setRootVar('--SmartThemeCheckboxBgColorG', parsedMain[1]);
        setRootVar('--SmartThemeCheckboxBgColorB', parsedMain[2]);
        setRootVar('--SmartThemeCheckboxBgColorA', parsedMain[3]);
    }

    setRootVar('--SmartThemeEmColor', powerUser.italics_text_color || DEFAULT_THEME_VARS['--SmartThemeEmColor']);
    setRootVar(
        '--SmartThemeUnderlineColor',
        powerUser.underline_text_color || DEFAULT_THEME_VARS['--SmartThemeUnderlineColor'],
    );
    setRootVar('--SmartThemeQuoteColor', powerUser.quote_text_color || DEFAULT_THEME_VARS['--SmartThemeQuoteColor']);
    setRootVar('--SmartThemeBlurTintColor', powerUser.blur_tint_color || DEFAULT_THEME_VARS['--SmartThemeBlurTintColor']);
    setRootVar('--SmartThemeChatTintColor', powerUser.chat_tint_color || DEFAULT_THEME_VARS['--SmartThemeChatTintColor']);
    setRootVar(
        '--SmartThemeUserMesBlurTintColor',
        powerUser.user_mes_blur_tint_color || DEFAULT_THEME_VARS['--SmartThemeUserMesBlurTintColor'],
    );
    setRootVar(
        '--SmartThemeBotMesBlurTintColor',
        powerUser.bot_mes_blur_tint_color || DEFAULT_THEME_VARS['--SmartThemeBotMesBlurTintColor'],
    );
    setRootVar('--SmartThemeShadowColor', powerUser.shadow_color || DEFAULT_THEME_VARS['--SmartThemeShadowColor']);
    setRootVar('--SmartThemeBorderColor', powerUser.border_color || DEFAULT_THEME_VARS['--SmartThemeBorderColor']);

    if (powerUser.fastui_bg_color) {
        setRootVar('--SmartThemeFastUIBGColor', powerUser.fastui_bg_color);
    }

    if (typeof powerUser.blur_strength === 'number' && Number.isFinite(powerUser.blur_strength)) {
        setRootVar('--blurStrength', powerUser.blur_strength);
    }
    if (typeof powerUser.shadow_width === 'number' && Number.isFinite(powerUser.shadow_width)) {
        setRootVar('--shadowWidth', powerUser.noShadows ? 0 : powerUser.shadow_width);
    }
    if (typeof powerUser.font_scale === 'number' && Number.isFinite(powerUser.font_scale)) {
        setRootVar('--fontScale', powerUser.font_scale);
    }
    if (typeof powerUser.chat_width === 'number' && Number.isFinite(powerUser.chat_width)) {
        setRootVar('--sheldWidth', `${powerUser.chat_width}vw`);
    }

    document.body.classList.toggle('noShadows', Boolean(powerUser.noShadows));
    document.body.classList.toggle('no-blur', Boolean(powerUser.fast_ui_mode));

    applyCustomCss(powerUser.custom_css ?? '');
    applyUxClasses(
        normalizeUiStyle(powerUser.ui_style),
        Boolean(powerUser.ui_basic_settings),
        false,
        powerUser.ui_mobile_auto !== false,
    );

    eventSource.emitAndWait(event_types.THEME_UPDATED);
}

/**
 * Extracts power_user theme fields from a SillyTavern ThemePreset JSON object.
 */
export function extractThemePresetFields(theme: ThemePreset): Partial<PowerUserSettings> {
    const patch: Partial<PowerUserSettings> = {
        theme: theme.name,
    };

    const keys: (keyof ThemePreset)[] = [
        'main_text_color',
        'italics_text_color',
        'underline_text_color',
        'quote_text_color',
        'blur_tint_color',
        'chat_tint_color',
        'user_mes_blur_tint_color',
        'bot_mes_blur_tint_color',
        'shadow_color',
        'border_color',
        'fastui_bg_color',
        'blur_strength',
        'shadow_width',
        'font_scale',
        'chat_width',
        'avatar_style',
        'chat_display',
        'fast_ui_mode',
        'noShadows',
        'custom_css',
    ];

    for (const key of keys) {
        if (theme[key] !== undefined) {
            patch[key] = theme[key] as never;
        }
    }

    return patch;
}

export function applyCustomCss(css: string): void {
    if (typeof document === 'undefined') return;
    let styleEl = document.getElementById(CUSTOM_CSS_STYLE_ID) as HTMLStyleElement | null;
    if (!css.trim()) {
        styleEl?.remove();
        return;
    }
    if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = CUSTOM_CSS_STYLE_ID;
        document.head.appendChild(styleEl);
    }
    styleEl.textContent = css;
}

export function normalizeUiStyle(value: unknown): UiStyle {
    if (value === 'enhanced' || value === 'sidebar' || value === 'classic' || value === 'mobile') {
        return value;
    }
    return 'classic';
}

export function applyUxClasses(
    style: UiStyle,
    basicMode: boolean,
    emitEvents = false,
    mobileAuto = true,
): void {
    if (typeof document === 'undefined') return;
    document.body.classList.remove('ux-enhanced', 'ux-sidebar', 'ux-mobile');
    const narrow =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(max-width: 768px)').matches;
    const mobileActive = style === 'mobile' || (mobileAuto && narrow);

    if (style === 'enhanced') {
        document.body.classList.add('ux-enhanced');
    } else if (style === 'sidebar') {
        document.body.classList.add('ux-enhanced', 'ux-sidebar');
    }
    if (mobileActive) {
        document.body.classList.add('ux-mobile');
    }
    document.body.classList.toggle('ux-basic-mode', basicMode);
    document.documentElement.dataset.uxStyle = style;
    document.documentElement.dataset.uxMobile = mobileActive ? 'true' : 'false';

    if (emitEvents) {
        eventSource.emitAndWait(UX_EVENTS.STYLE_CHANGED, style);
        eventSource.emitAndWait(UX_EVENTS.BASIC_CHANGED, basicMode);
    }
}
