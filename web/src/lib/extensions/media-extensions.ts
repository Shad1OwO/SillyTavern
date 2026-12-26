'use client';

/**
 * Built-in Media & Utility Extensions (#7-#15):
 * #7  TTS (System, OpenAI, ElevenLabs, Edge, Google Native, Fish Audio, VoxSherpa, Silero, XTTS, Coqui, Kokoro, MiniMax, Azure, Novel, Pollinations, SpeechT5)
 * #8  Image Generation / Stable Diffusion (/api/sd/*)
 * #9  Expressions / Character Sprites (/api/sprites/* + /api/extra/classify)
 * #10 Gallery (/api/images/*)
 * #11 Image Captioning (/api/extra/caption)
 * #12 Translate (/api/translate/*)
 * #13 Attachments / Data Bank (/api/files/*)
 * #14 Assets Downloader (/api/assets/*)
 * #15 Shared Extension Utilities
 */

import { create } from 'zustand';
import { apiFetch, apiJson, ApiError } from '@/lib/api';
import { useChatStore } from '@/stores/useChatStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

/* ---------- #7 Text-to-Speech (TTS) ---------- */

export const TTS_PROVIDERS = [
    { id: 'System', label: 'System (Browser Web Speech)' },
    { id: 'OpenAI', label: 'OpenAI TTS' },
    { id: 'OpenAI Compatible', label: 'OpenAI-Compatible TTS' },
    { id: 'ElevenLabs', label: 'ElevenLabs' },
    { id: 'Edge', label: 'Microsoft Edge' },
    { id: 'Google Native', label: 'Google Native (Gemini TTS)' },
    { id: 'Fish Audio', label: 'Fish Audio' },
    { id: 'VoxSherpa', label: 'VoxSherpa' },
    { id: 'Silero', label: 'Silero' },
    { id: 'XTTSv2', label: 'XTTSv2' },
    { id: 'Coqui', label: 'Coqui' },
    { id: 'Kokoro', label: 'Kokoro' },
    { id: 'AllTalk', label: 'AllTalk' },
    { id: 'MiniMax', label: 'MiniMax' },
    { id: 'Azure', label: 'Azure Speech' },
    { id: 'Novel', label: 'NovelAI' },
    { id: 'Pollinations', label: 'Pollinations' },
    { id: 'SpeechT5', label: 'SpeechT5 (Local)' },
] as const;

export interface TtsSettings {
    enabled: boolean;
    currentProvider: string;
    auto_generation: boolean;
    narrate_quotes_only: boolean;
    narrate_by_paragraphs: boolean;
    voiceMap: string;
    provider_endpoint: string;
    voice: string;
    model: string;
    speed: number;
}

export const DEFAULT_TTS_SETTINGS: TtsSettings = {
    enabled: false,
    currentProvider: 'System',
    auto_generation: false,
    narrate_quotes_only: false,
    narrate_by_paragraphs: false,
    voiceMap: '',
    provider_endpoint: 'http://127.0.0.1:9595',
    voice: 'alloy',
    model: 'tts-1',
    speed: 1,
};

export function getTtsSettings(): TtsSettings {
    const ext = useSettingsStore.getState().extensionSettings;
    const saved = (ext.tts && typeof ext.tts === 'object' ? ext.tts : {}) as Partial<TtsSettings>;
    return { ...DEFAULT_TTS_SETTINGS, ...saved };
}

export function updateTtsSettings(patch: Partial<TtsSettings>): void {
    const next = { ...getTtsSettings(), ...patch };
    useSettingsStore.getState().updateExtensionSettings({ tts: next });
}

let activeAudioEl: HTMLAudioElement | null = null;

export function stopTtsPlayback(): void {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
    }
    if (activeAudioEl) {
        activeAudioEl.pause();
        activeAudioEl.src = '';
        activeAudioEl = null;
    }
}

export async function speakText(rawText: string): Promise<void> {
    const settings = getTtsSettings();
    let text = rawText.trim();
    if (!text) return;

    if (settings.narrate_quotes_only) {
        const quoted = Array.from(text.matchAll(/["“]([^"”]+)["”]/g)).map((m) => m[1]);
        if (quoted.length > 0) text = quoted.join('. ');
    }

    stopTtsPlayback();

    try {
        if (settings.currentProvider === 'System') {
            if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
                throw new Error('Browser SpeechSynthesis is unavailable.');
            }
            const utterance = new SpeechSynthesisUtterance(text);
            utterance.rate = Math.min(2, Math.max(0.5, settings.speed || 1));
            window.speechSynthesis.speak(utterance);
            return;
        }

        let res: Response;
        if (settings.currentProvider === 'Fish Audio') {
            res = await apiFetch('/api/fish-audio/synthesize', {
                method: 'POST',
                body: JSON.stringify({ text, reference_id: settings.voice || undefined }),
            });
        } else if (settings.currentProvider === 'OpenAI') {
            res = await apiFetch('/api/openai/generate-voice', {
                method: 'POST',
                body: JSON.stringify({
                    model: settings.model || 'tts-1',
                    input: text,
                    voice: settings.voice || 'alloy',
                    speed: settings.speed || 1,
                }),
            });
        } else {
            res = await apiFetch('/api/speech/synthesize', {
                method: 'POST',
                body: JSON.stringify({ text, speaker: settings.voice || undefined }),
            });
        }

        if (!res.ok) throw new ApiError(`TTS failed (${res.status})`, res.status);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        activeAudioEl = audio;
        audio.onended = () => URL.revokeObjectURL(url);
        await audio.play();
    } catch (error) {
        useUiStore
            .getState()
            .pushToast('error', error instanceof Error ? error.message : String(error), 'TTS');
    }
}

/* ---------- #8 Image Generation / Stable Diffusion ---------- */

export const SD_SOURCES = [
    { id: 'auto', label: 'Automatic1111 / Forge' },
    { id: 'comfy', label: 'ComfyUI' },
    { id: 'openai', label: 'OpenAI (gpt-image / DALL-E)' },
    { id: 'novel', label: 'NovelAI Diffusion' },
    { id: 'pollinations', label: 'Pollinations' },
    { id: 'google', label: 'Google Imagen / Gemini' },
    { id: 'nanogpt', label: 'NanoGPT' },
    { id: 'xai', label: 'xAI Imagine' },
    { id: 'stability', label: 'Stability AI' },
    { id: 'togetherai', label: 'TogetherAI' },
    { id: 'bfl', label: 'Black Forest Labs (Flux)' },
    { id: 'horde', label: 'AI Horde' },
    { id: 'drawthings', label: 'DrawThings' },
] as const;

export interface SdSettings {
    source: string;
    api_url: string;
    model: string;
    sampler: string;
    steps: number;
    scale: number;
    width: number;
    height: number;
    prompt_prefix: string;
    negative_prompt: string;
}

export const DEFAULT_SD_SETTINGS: SdSettings = {
    source: 'auto',
    api_url: 'http://127.0.0.1:7860',
    model: '',
    sampler: 'Euler a',
    steps: 24,
    scale: 7,
    width: 512,
    height: 768,
    prompt_prefix: 'masterpiece, best quality, ',
    negative_prompt: 'lowres, bad anatomy, blurry, watermark',
};

export function getSdSettings(): SdSettings {
    const ext = useSettingsStore.getState().extensionSettings;
    const saved = (ext.sd && typeof ext.sd === 'object' ? ext.sd : {}) as Partial<SdSettings>;
    return { ...DEFAULT_SD_SETTINGS, ...saved };
}

export function updateSdSettings(patch: Partial<SdSettings>): void {
    const next = { ...getSdSettings(), ...patch };
    useSettingsStore.getState().updateExtensionSettings({ sd: next });
}

export async function pingSdServer(): Promise<boolean> {
    const cfg = getSdSettings();
    try {
        const res = await apiFetch('/api/sd/ping', {
            method: 'POST',
            body: JSON.stringify({ url: cfg.api_url }),
        });
        if (!res.ok) throw new ApiError(`Ping failed (${res.status})`, res.status);
        useUiStore.getState().pushToast('success', 'Connected to image server.', 'Image Generation');
        return true;
    } catch (error) {
        useUiStore
            .getState()
            .pushToast('error', error instanceof Error ? error.message : String(error), 'Image Generation');
        return false;
    }
}

export async function fetchSdModels(): Promise<string[]> {
    const cfg = getSdSettings();
    try {
        const data = await apiJson<Array<{ text?: string; value?: string } | string>>('/api/sd/models', {
            url: cfg.api_url,
        });
        if (!Array.isArray(data)) return [];
        return data
            .map((m) => (typeof m === 'string' ? m : m.text || m.value || ''))
            .filter(Boolean);
    } catch {
        return [];
    }
}

export async function generateImagePrompt(prompt: string): Promise<string | null> {
    const cfg = getSdSettings();
    const fullPrompt = `${cfg.prompt_prefix || ''}${prompt}`.trim();
    if (!fullPrompt) return null;

    try {
        const res = await apiJson<{ images?: string[]; url?: string }>('/api/sd/generate', {
            url: cfg.api_url,
            prompt: fullPrompt,
            negative_prompt: cfg.negative_prompt,
            steps: cfg.steps,
            cfg_scale: cfg.scale,
            width: cfg.width,
            height: cfg.height,
            sampler_name: cfg.sampler,
        });
        const img = res?.images?.[0]
            ? res.images[0].startsWith('data:')
                ? res.images[0]
                : `data:image/png;base64,${res.images[0]}`
            : res?.url ?? null;
        if (img && useChatStore.getState().mode !== 'welcome') {
            await useChatStore.getState().appendAssistantMessage('Image', `![Generated image](${img})`, {
                media: [{ url: img, type: 'image', title: prompt }],
                media_index: 0,
            });
            useUiStore.getState().pushToast('success', 'Generated image added to chat.', 'Image Generation');
        }
        return img;
    } catch (error) {
        useUiStore
            .getState()
            .pushToast('error', error instanceof Error ? error.message : String(error), 'Image Generation');
        return null;
    }
}

/* ---------- #9 Expressions / Character Sprites ---------- */

export interface SpriteItem {
    label: string;
    path: string;
}

export interface ExpressionsSettings {
    enabled: boolean;
    showDefault: boolean;
    fallback_expression: string;
    api: 'local' | 'extras' | 'llm';
}

export const DEFAULT_EXPRESSIONS_SETTINGS: ExpressionsSettings = {
    enabled: true,
    showDefault: false,
    fallback_expression: 'neutral',
    api: 'local',
};

export function getExpressionsSettings(): ExpressionsSettings {
    const ext = useSettingsStore.getState().extensionSettings;
    const saved = (ext.expressions && typeof ext.expressions === 'object'
        ? ext.expressions
        : {}) as Partial<ExpressionsSettings>;
    return { ...DEFAULT_EXPRESSIONS_SETTINGS, ...saved };
}

export function updateExpressionsSettings(patch: Partial<ExpressionsSettings>): void {
    const next = { ...getExpressionsSettings(), ...patch };
    useSettingsStore.getState().updateExtensionSettings({ expressions: next });
}

export interface ExpressionRuntimeState {
    sprites: SpriteItem[];
    activeSpritePath: string | null;
    activeLabel: string;
    loadSpritesForCharacter: (charName: string) => Promise<SpriteItem[]>;
    setActiveExpression: (label: string) => void;
    classifyAndSetExpression: (text: string) => Promise<void>;
    uploadSprite: (charName: string, label: string, file: File) => Promise<boolean>;
    deleteSprite: (charName: string, label: string) => Promise<boolean>;
}

const KEYWORD_EMOTIONS: Array<[string, RegExp]> = [
    ['joy', /\b(happy|smile|smiling|laugh|grin|joy|delight|cheerful)\b/i],
    ['anger', /\b(angry|furious|rage|glare|shout|scowl|annoyed)\b/i],
    ['sadness', /\b(sad|cry|tears|sob|grief|sorry|lonely|sigh)\b/i],
    ['surprise', /\b(surprised|shock|gasp|astonished|wide-eyed|startled)\b/i],
    ['fear', /\b(afraid|scared|fear|tremble|nervous|anxious|terrified)\b/i],
    ['love', /\b(love|blush|affection|adore|tender|heart)\b/i],
    ['amusement', /\b(chuckle|amused|tease|smirk|wink|funny)\b/i],
];

export const useExpressionsStore = create<ExpressionRuntimeState>((set, get) => ({
    sprites: [],
    activeSpritePath: null,
    activeLabel: 'neutral',

    loadSpritesForCharacter: async (charName) => {
        if (!charName) {
            set({ sprites: [], activeSpritePath: null });
            return [];
        }
        try {
            const res = await apiFetch(`/api/sprites/get?name=${encodeURIComponent(charName)}`, { method: 'GET' });
            if (!res.ok) {
                set({ sprites: [], activeSpritePath: null });
                return [];
            }
            const list = (await res.json()) as SpriteItem[];
            const safe = Array.isArray(list) ? list : [];
            const fallback = getExpressionsSettings().fallback_expression || 'neutral';
            const found = safe.find((s) => s.label === fallback) ?? safe[0] ?? null;
            set({
                sprites: safe,
                activeSpritePath: found?.path ?? null,
                activeLabel: found?.label ?? fallback,
            });
            return safe;
        } catch {
            set({ sprites: [], activeSpritePath: null });
            return [];
        }
    },

    setActiveExpression: (label) => {
        const list = get().sprites;
        const found = list.find((s) => s.label.toLowerCase() === label.toLowerCase());
        set({
            activeLabel: label,
            activeSpritePath: found?.path ?? get().activeSpritePath,
        });
    },

    classifyAndSetExpression: async (text) => {
        const cfg = getExpressionsSettings();
        if (!cfg.enabled || get().sprites.length === 0 || !text.trim()) return;
        try {
            const res = await apiJson<Array<{ label: string; score: number }>>('/api/extra/classify', { text });
            if (Array.isArray(res) && res[0]?.label) {
                get().setActiveExpression(res[0].label);
                return;
            }
        } catch {
            // Fallback to lightweight keyword classifier when local classifier model is not installed
        }
        for (const [label, regex] of KEYWORD_EMOTIONS) {
            if (regex.test(text)) {
                get().setActiveExpression(label);
                return;
            }
        }
        get().setActiveExpression(cfg.fallback_expression || 'neutral');
    },

    uploadSprite: async (charName, label, file) => {
        try {
            const form = new FormData();
            form.append('name', charName);
            form.append('label', label);
            form.append('avatar', file, file.name);
            const res = await apiFetch('/api/sprites/upload', { method: 'POST', body: form });
            if (!res.ok) throw new ApiError(`Upload sprite failed (${res.status})`, res.status);
            await get().loadSpritesForCharacter(charName);
            useUiStore.getState().pushToast('success', `Uploaded "${label}" sprite.`, 'Expressions');
            return true;
        } catch (error) {
            useUiStore
                .getState()
                .pushToast('error', error instanceof Error ? error.message : String(error), 'Expressions');
            return false;
        }
    },

    deleteSprite: async (charName, label) => {
        try {
            await apiJson('/api/sprites/delete', { name: charName, label });
            await get().loadSpritesForCharacter(charName);
            return true;
        } catch (error) {
            useUiStore
                .getState()
                .pushToast('error', error instanceof Error ? error.message : String(error), 'Expressions');
            return false;
        }
    },
}));

/* ---------- #10 Gallery (/api/images/*) ---------- */

export async function listGalleryImages(folder = ''): Promise<string[]> {
    const route = folder ? `/api/images/list/${encodeURIComponent(folder)}` : '/api/images/list';
    const data = await apiJson<string[]>(route, {});
    return Array.isArray(data) ? data : [];
}

export async function uploadGalleryImage(folder: string, file: File): Promise<string | null> {
    const reader = new FileReader();
    const base64: string = await new Promise((resolve, reject) => {
        reader.onload = () => {
            const res = String(reader.result ?? '');
            resolve(res.includes(',') ? res.split(',')[1] : res);
        };
        reader.onerror = () => reject(new Error('Failed to read image file'));
        reader.readAsDataURL(file);
    });
    const ext = file.name.split('.').pop()?.toLowerCase() || 'png';
    const res = await apiJson<{ path?: string }>('/api/images/upload', {
        image: base64,
        format: ext,
        ch_name: folder || 'gallery',
        filename: file.name.replace(/\.[^.]+$/, ''),
    });
    return res?.path ?? null;
}

export async function deleteGalleryImage(imagePath: string): Promise<void> {
    await apiJson('/api/images/delete', { path: imagePath });
}

/* ---------- #11 Image Captioning (/api/extra/caption) ---------- */

export interface CaptionSettings {
    source: string;
    prompt: string;
    autoCaption: boolean;
}

export const DEFAULT_CAPTION_SETTINGS: CaptionSettings = {
    source: 'local',
    prompt: 'Describe this image concisely.',
    autoCaption: false,
};

export function getCaptionSettings(): CaptionSettings {
    const ext = useSettingsStore.getState().extensionSettings;
    const saved = (ext.caption && typeof ext.caption === 'object' ? ext.caption : {}) as Partial<CaptionSettings>;
    return { ...DEFAULT_CAPTION_SETTINGS, ...saved };
}

export function updateCaptionSettings(patch: Partial<CaptionSettings>): void {
    const next = { ...getCaptionSettings(), ...patch };
    useSettingsStore.getState().updateExtensionSettings({ caption: next });
}

export async function captionImageFile(file: File): Promise<string> {
    const dataUrl: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
    });
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    const res = await apiJson<{ caption?: string }>('/api/extra/caption', { image: base64 });
    return String(res?.caption ?? '');
}

/* ---------- #12 Translate (/api/translate/*) ---------- */

export const TRANSLATE_PROVIDERS = [
    { id: 'google', label: 'Google Translate' },
    { id: 'bing', label: 'Bing Translate' },
    { id: 'deepl', label: 'DeepL' },
    { id: 'deeplx', label: 'DeepLX' },
    { id: 'libre', label: 'LibreTranslate' },
    { id: 'lingva', label: 'Lingva' },
    { id: 'yandex', label: 'Yandex' },
    { id: 'onering', label: 'OneRingTranslator' },
] as const;

export interface TranslateSettings {
    provider: string;
    target_language: string;
    auto_mode: 'none' | 'responses' | 'inputs' | 'both';
}

export const DEFAULT_TRANSLATE_SETTINGS: TranslateSettings = {
    provider: 'google',
    target_language: 'en',
    auto_mode: 'none',
};

export function getTranslateSettings(): TranslateSettings {
    const ext = useSettingsStore.getState().extensionSettings;
    const saved = (ext.translate && typeof ext.translate === 'object'
        ? ext.translate
        : {}) as Partial<TranslateSettings>;
    return { ...DEFAULT_TRANSLATE_SETTINGS, ...saved };
}

export function updateTranslateSettings(patch: Partial<TranslateSettings>): void {
    const next = { ...getTranslateSettings(), ...patch };
    useSettingsStore.getState().updateExtensionSettings({ translate: next });
}

export async function translateText(text: string, targetLang?: string, providerOverride?: string): Promise<string> {
    if (!text.trim()) return '';
    const cfg = getTranslateSettings();
    const provider = providerOverride || cfg.provider || 'google';
    const lang = targetLang || cfg.target_language || 'en';
    const res = await apiJson<{ text?: string; translatedText?: string }>(`/api/translate/${provider}`, {
        text,
        lang,
    });
    return String(res?.text ?? res?.translatedText ?? '');
}

/* ---------- #13 Attachments / Data Bank & #14 Assets & #15 Shared ---------- */

export interface AttachmentsSettings {
    enabled: boolean;
    maxChunkChars: number;
    includeInPrompt: boolean;
}

export function getAttachmentsSettings(): AttachmentsSettings {
    const ext = useSettingsStore.getState().extensionSettings;
    const saved = (ext.attachments && typeof ext.attachments === 'object'
        ? ext.attachments
        : {}) as Partial<AttachmentsSettings>;
    return {
        enabled: saved.enabled !== false,
        maxChunkChars: typeof saved.maxChunkChars === 'number' ? saved.maxChunkChars : 8000,
        includeInPrompt: saved.includeInPrompt !== false,
    };
}

export function updateAttachmentsSettings(patch: Partial<AttachmentsSettings>): void {
    const next = { ...getAttachmentsSettings(), ...patch };
    useSettingsStore.getState().updateExtensionSettings({ attachments: next });
}

export interface OfficialAssetItem {
    id: string;
    name: string;
    category: string;
    url: string;
    description?: string;
}

export async function fetchAvailableAssets(): Promise<OfficialAssetItem[]> {
    try {
        const res = await apiJson<Record<string, OfficialAssetItem[]> | OfficialAssetItem[]>('/api/assets/get', {});
        if (Array.isArray(res)) return res;
        if (res && typeof res === 'object') {
            const out: OfficialAssetItem[] = [];
            for (const [category, items] of Object.entries(res)) {
                if (!Array.isArray(items)) continue;
                for (const item of items) {
                    if (item && typeof item === 'object') {
                        out.push({ ...item, category: item.category || category });
                    }
                }
            }
            return out;
        }
        return [];
    } catch {
        return [];
    }
}

/** Shared helper mirroring `public/scripts/extensions/shared.js` */
export const sharedExtensionUtils = {
    parseCsv: (raw: string): string[] =>
        raw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
    downloadJson: (filename: string, data: unknown): void => {
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename.endsWith('.json') ? filename : `${filename}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    },
};
