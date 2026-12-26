/**
 * Built-in Extensions #4 (Memory / Summarize), #5 (Vectors / RAG), and #6 (Token Counter).
 */

import { apiJson } from '@/lib/api';
import { estimateTokens } from '@/lib/prompt-builder';
import { useChatStore } from '@/stores/useChatStore';
import { setExtensionPrompt, useGenerationStore } from '@/stores/useGenerationStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

/* ---------- #4 Memory / Summarize ---------- */

export interface MemorySettings {
    enabled: boolean;
    prompt: string;
    template: string;
    position: number;
    depth: number;
    role: 'system' | 'user' | 'assistant';
    autoSummarize: boolean;
    everyNMessages: number;
    maxWords: number;
}

export const DEFAULT_MEMORY_SETTINGS: MemorySettings = {
    enabled: true,
    prompt: 'Summarize the most important events, relationships, and current goals in the conversation so far concisely.',
    template: '[Summary: {{summary}}]',
    position: 1,
    depth: 4,
    role: 'system',
    autoSummarize: false,
    everyNMessages: 10,
    maxWords: 200,
};

export function getMemorySettings(): MemorySettings {
    const ext = useSettingsStore.getState().extensionSettings;
    const saved = (ext.memory && typeof ext.memory === 'object' ? ext.memory : {}) as Partial<MemorySettings>;
    return { ...DEFAULT_MEMORY_SETTINGS, ...saved };
}

export function updateMemorySettings(patch: Partial<MemorySettings>): void {
    const next = { ...getMemorySettings(), ...patch };
    useSettingsStore.getState().updateExtensionSettings({ memory: next });
}

export function getChatSummary(): string {
    const meta = useChatStore.getState().metadata;
    const mem = meta.memory as { summary?: string } | undefined;
    return typeof mem?.summary === 'string' ? mem.summary : '';
}

export async function setChatSummary(summary: string): Promise<void> {
    const meta = useChatStore.getState().metadata;
    const prev = (meta.memory && typeof meta.memory === 'object' ? meta.memory : {}) as Record<string, unknown>;
    await useChatStore.getState().updateMetadata({
        memory: { ...prev, summary },
    });
    syncMemoryExtensionPrompt();
}

export function syncMemoryExtensionPrompt(): void {
    const settings = getMemorySettings();
    const summary = getChatSummary().trim();
    if (!settings.enabled || !summary) {
        setExtensionPrompt('1_memory', '');
        return;
    }
    const formatted = (settings.template || '[Summary: {{summary}}]').replace(/\{\{summary\}\}/gi, summary);
    setExtensionPrompt('1_memory', formatted, settings.position, settings.depth, settings.role);
}

export async function summarizeActiveChat(): Promise<string> {
    const settings = getMemorySettings();
    const prompt = `${settings.prompt}\nKeep the summary under ${settings.maxWords} words.`;
    const result = await useGenerationStore.getState().generate('quiet', { quietPrompt: prompt });
    if (result.trim()) {
        await setChatSummary(result.trim());
        useUiStore.getState().pushToast('success', 'Chat summary updated.', 'Summarize');
    }
    return result;
}

/* ---------- #5 Vectors / RAG Storage ---------- */

export interface VectorsSettings {
    enabled: boolean;
    source: string;
    model: string;
    chunkSize: number;
    chunkOverlap: number;
    queryMessages: number;
    topK: number;
    scoreThreshold: number;
    depth: number;
    role: 'system' | 'user' | 'assistant';
    template: string;
}

export const DEFAULT_VECTORS_SETTINGS: VectorsSettings = {
    enabled: false,
    source: 'transformers',
    model: '',
    chunkSize: 500,
    chunkOverlap: 50,
    queryMessages: 3,
    topK: 3,
    scoreThreshold: 0.25,
    depth: 4,
    role: 'system',
    template: 'Past events that may be relevant:\n{{text}}',
};

export function getVectorsSettings(): VectorsSettings {
    const ext = useSettingsStore.getState().extensionSettings;
    const saved = (ext.vectors && typeof ext.vectors === 'object' ? ext.vectors : {}) as Partial<VectorsSettings>;
    return { ...DEFAULT_VECTORS_SETTINGS, ...saved };
}

export function updateVectorsSettings(patch: Partial<VectorsSettings>): void {
    const next = { ...getVectorsSettings(), ...patch };
    useSettingsStore.getState().updateExtensionSettings({ vectors: next });
}

function getChatCollectionId(): string {
    const chat = useChatStore.getState();
    const raw = `chat_${chat.characterAvatar ?? chat.groupId ?? 'none'}_${chat.chatId ?? 'default'}`;
    return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export async function indexCurrentChatVectors(): Promise<number> {
    const settings = getVectorsSettings();
    const messages = useChatStore.getState().messages.filter((m) => !m.is_system && m.mes?.trim());
    if (messages.length === 0) return 0;

    const items = messages.map((m, idx) => ({
        hash: idx + 1,
        text: `${m.name}: ${m.mes}`,
        index: idx,
    }));

    await apiJson('/api/vector/insert', {
        collectionId: getChatCollectionId(),
        source: settings.source,
        model: settings.model || undefined,
        items,
    });
    useUiStore.getState().pushToast('success', `Indexed ${items.length} message(s) into vector store.`, 'Vectors');
    return items.length;
}

export async function queryAndInjectVectors(): Promise<string[]> {
    const settings = getVectorsSettings();
    if (!settings.enabled) {
        setExtensionPrompt('3_vectors', '');
        return [];
    }

    const messages = useChatStore.getState().messages.filter((m) => !m.is_system);
    const queryText = messages
        .slice(-Math.max(1, settings.queryMessages))
        .map((m) => m.mes ?? '')
        .join('\n')
        .trim();

    if (!queryText) {
        setExtensionPrompt('3_vectors', '');
        return [];
    }

    try {
        const res = await apiJson<{ metadata?: Array<{ text?: string; score?: number }> }>('/api/vector/query', {
            collectionId: getChatCollectionId(),
            searchText: queryText,
            topK: settings.topK,
            threshold: settings.scoreThreshold,
            source: settings.source,
            model: settings.model || undefined,
        });
        const texts = (res?.metadata ?? [])
            .map((m) => String(m?.text ?? '').trim())
            .filter(Boolean);
        if (texts.length === 0) {
            setExtensionPrompt('3_vectors', '');
            return [];
        }
        const formatted = (settings.template || '{{text}}').replace(/\{\{text\}\}/gi, texts.join('\n'));
        setExtensionPrompt('3_vectors', formatted, 1, settings.depth, settings.role);
        return texts;
    } catch (error) {
        console.warn('[Vectors] Query failed:', error);
        setExtensionPrompt('3_vectors', '');
        return [];
    }
}

export async function purgeChatVectors(): Promise<void> {
    await apiJson('/api/vector/purge', { collectionId: getChatCollectionId() });
    setExtensionPrompt('3_vectors', '');
    useUiStore.getState().pushToast('info', 'Purged vector index for current chat.', 'Vectors');
}

export async function purgeAllVectors(): Promise<void> {
    await apiJson('/api/vector/purge-all', {});
    setExtensionPrompt('3_vectors', '');
    useUiStore.getState().pushToast('info', 'Purged all vector collections.', 'Vectors');
}

/* ---------- #6 Token Counter ---------- */

export const TOKENIZER_OPTIONS = [
    { id: 'openai', label: 'OpenAI (o200k / cl100k)', route: '/api/tokenizers/openai/encode?model=gpt-4o' },
    { id: 'claude', label: 'Claude', route: '/api/tokenizers/claude/encode' },
    { id: 'llama3', label: 'Llama 3', route: '/api/tokenizers/llama3/encode' },
    { id: 'llama', label: 'Llama / SentencePiece', route: '/api/tokenizers/llama/encode' },
    { id: 'mistral', label: 'Mistral', route: '/api/tokenizers/mistral/encode' },
    { id: 'gemma', label: 'Gemma', route: '/api/tokenizers/gemma/encode' },
    { id: 'deepseek', label: 'DeepSeek', route: '/api/tokenizers/deepseek/encode' },
    { id: 'qwen2', label: 'Qwen 2', route: '/api/tokenizers/qwen2/encode' },
] as const;

export interface TokenCountResult {
    count: number;
    ids: number[];
    chunks: string[];
    fallback: boolean;
}

export async function countTokensOnServer(text: string, tokenizerId = 'openai'): Promise<TokenCountResult> {
    if (!text) return { count: 0, ids: [], chunks: [], fallback: false };
    const found = TOKENIZER_OPTIONS.find((t) => t.id === tokenizerId) ?? TOKENIZER_OPTIONS[0];
    try {
        const res = await apiJson<{ count?: number; ids?: number[]; chunks?: string[] }>(found.route, { text });
        const ids = Array.isArray(res?.ids) ? res.ids : [];
        const chunks = Array.isArray(res?.chunks) ? res.chunks : [];
        const count = typeof res?.count === 'number' ? res.count : ids.length;
        return { count, ids, chunks, fallback: false };
    } catch {
        return { count: estimateTokens(text), ids: [], chunks: [], fallback: true };
    }
}
