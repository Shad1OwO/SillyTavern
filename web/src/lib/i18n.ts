/**
 * SillyTavern i18n loader compatible with public/locales/lang.json and public/locales/*.json.
 * Supports `t\`Tagged ${val}\`` template literals, `translate(text, key?)`, and `addLocaleData()`.
 */

import type { LocaleDescriptor } from '@/types/sillytavern';

const LANGUAGE_STORAGE_KEY = 'language';

let availableLanguages: LocaleDescriptor[] = [];
let currentLocale = 'en';
let localeData: Record<string, string> = {};
let initialized = false;
const listeners = new Set<() => void>();

function detectInitialLocale(): string {
    if (typeof window === 'undefined') return 'en';
    const override = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return String(override || navigator.language || 'en').toLowerCase();
}

function notifyLocaleListeners(): void {
    for (const listener of listeners) {
        listener();
    }
}

export function subscribeLocaleChange(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function getCurrentLocale(): string {
    return currentLocale;
}

export function getAvailableLanguages(): LocaleDescriptor[] {
    return availableLanguages;
}

/**
 * Adds extension-provided localization entries without overwriting existing built-in keys.
 */
export function addLocaleData(localeId: string, data: Record<string, string>): void {
    if (!initialized || localeId.toLowerCase() !== currentLocale) {
        return;
    }
    for (const [key, value] of Object.entries(data)) {
        if (!Object.hasOwn(localeData, key)) {
            localeData[key] = value;
        }
    }
    notifyLocaleListeners();
}

/**
 * Translates a key or default English string.
 */
export function translate(text: string, key: string | null = null): string {
    const translationKey = key || text;
    if (!translationKey) return '';
    return localeData[translationKey] || text;
}

/**
 * Tagged template literal matching SillyTavern's `t\`...\`` helper (`${0}`, `${1}` placeholders).
 */
export function t(strings: TemplateStringsArray, ...values: unknown[]): string {
    const templateKey = strings.reduce(
        (result, chunk, index) => result + chunk + (values[index] !== undefined ? `\${${index}}` : ''),
        '',
    );
    const translated = translate(templateKey);
    return translated.replace(/\$\{(\d+)\}/g, (_match, idx) => String(values[Number(idx)] ?? ''));
}

/**
 * Loads available languages and the active locale dictionary from Express `/locales/*`.
 */
export async function initLocales(): Promise<void> {
    currentLocale = detectInitialLocale();

    try {
        const langRes = await fetch('/locales/lang.json', { cache: 'default' });
        if (langRes.ok) {
            availableLanguages = (await langRes.json()) as LocaleDescriptor[];
        }
    } catch (error) {
        console.warn('[i18n] Failed to load /locales/lang.json', error);
    }

    const supported = availableLanguages.find((entry) => entry.lang.toLowerCase() === currentLocale);
    if (supported) {
        try {
            const dataRes = await fetch(`/locales/${supported.lang}.json`, { cache: 'default' });
            if (dataRes.ok) {
                localeData = (await dataRes.json()) as Record<string, string>;
            }
        } catch (error) {
            console.warn(`[i18n] Failed to load /locales/${supported.lang}.json`, error);
        }
    } else {
        localeData = {};
    }

    if (typeof document !== 'undefined') {
        document.documentElement.lang = currentLocale;
    }
    initialized = true;
    notifyLocaleListeners();
}

/**
 * Switches the UI language, persisting to localStorage['language'] and reloading locale data.
 */
export async function setLanguage(lang: string): Promise<void> {
    if (typeof window !== 'undefined') {
        if (lang) {
            window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
        } else {
            window.localStorage.removeItem(LANGUAGE_STORAGE_KEY);
        }
    }
    await initLocales();
}
