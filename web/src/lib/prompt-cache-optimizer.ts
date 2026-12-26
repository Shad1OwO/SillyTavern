'use client';

/**
 * UX+ Prompt Cache Optimizer Engine & Store.
 *
 * Implements:
 * - Provider cache usage extraction (OpenAI, DeepSeek, OpenRouter, Anthropic, Gemini)
 * - Anthropic-style `cache_control` breakpoint insertion (`markCacheControl`)
 * - Dynamic lorebook entry relocation (`shouldMoveEntry` / `moveEntry`) during `WORLDINFO_SCAN_DONE`
 * - Request prefix diff & break reason classifier (`compareRequests`, `classifyBreak`, `describeBreak`)
 * - Custom endpoint `custom_include_body` usage injection (`mergeUsageIntoIncludeBody`)
 * - Live session, per-chat, and persisted lifetime statistics dashboard store
 */

import { create } from 'zustand';
import { getStringHash, world_info_position, type WorldInfoEntry } from '@/lib/world-info-engine';
import { useSettingsStore } from '@/stores/useSettingsStore';

export const PCO_MODULE_NAME = 'promptCacheOptimizer';

export interface CacheUsage {
    promptTokens: number;
    cachedTokens: number;
    cacheCreationTokens: number;
    cacheAware: boolean;
}

export interface StatsBucket {
    requests: number;
    cacheAwareRequests: number;
    promptTokens: number;
    cachedTokens: number;
    cacheCreationTokens: number;
}

export interface PromptCacheSettings {
    enabled: boolean;
    freezeTimeMacros: boolean;
    sendPromptCacheKey: boolean;
    extendedRetention: boolean;
    requestStreamUsage: boolean;
    claudeCacheBreakpoints: boolean;
    cacheDepth: number;
    forceCustom: boolean;
    trackCacheStats: boolean;
    showToasts: boolean;
    moveLorebookEntries: boolean;
    moveDepth: number;
    requestCustomUsage: boolean;
    lifetime: StatsBucket;
}

export interface PromptSegment {
    role: string;
    text: string;
}

export interface RequestComparison {
    estimate: number;
    sharedChars: number;
    totalChars: number;
    breakSegment: number;
    breakOffset: number;
    appendOnly: boolean;
}

export interface PromptEntryRef {
    world: string;
    uid: number | string;
    title: string;
    content: string;
}

export interface BreakContext {
    prevEntries?: PromptEntryRef[];
    curEntries?: PromptEntryRef[];
    prevChatTexts?: string[];
    curChatTexts?: string[];
    depth?: number;
}

export interface BreakReport {
    kind: 'none' | 'recent' | 'lorebook' | 'message-edited' | 'message-removed' | 'history-trimmed' | 'other';
    segment: number;
    role: string;
    entry?: { title: string; world: string; change: 'appeared' | 'removed' | 'changed' };
    messageNumber?: number;
    snippet?: { before: string; after: string };
}

export function createStatsBucket(): StatsBucket {
    return {
        requests: 0,
        cacheAwareRequests: 0,
        promptTokens: 0,
        cachedTokens: 0,
        cacheCreationTokens: 0,
    };
}

export const DEFAULT_PCO_SETTINGS: PromptCacheSettings = {
    enabled: true,
    freezeTimeMacros: true,
    sendPromptCacheKey: true,
    extendedRetention: false,
    requestStreamUsage: true,
    claudeCacheBreakpoints: false,
    cacheDepth: 2,
    forceCustom: false,
    trackCacheStats: true,
    showToasts: false,
    moveLorebookEntries: true,
    moveDepth: 4,
    requestCustomUsage: false,
    lifetime: createStatsBucket(),
};

export const STREAM_USAGE_SOURCES = new Set([
    'openai',
    'deepseek',
    'openrouter',
    'xai',
    'groq',
    'mistralai',
    'moonshot',
    'fireworks',
    'siliconflow',
    'zai',
    'aimlapi',
    'nanogpt',
    'chutes',
    'cometapi',
    'pollinations',
    'electronhub',
]);

export function normalizeMoveDepth(value: unknown): number {
    const n = Number(value);
    return Number.isInteger(n) && n >= 0 && n <= 10 ? n : 4;
}

export function extractCacheUsage(data: unknown): CacheUsage | null {
    if (!data || typeof data !== 'object') return null;
    const obj = data as Record<string, unknown>;
    const u = (obj.usage && typeof obj.usage === 'object' ? obj.usage : obj) as Record<string, unknown>;

    if (typeof u.prompt_tokens === 'number') {
        const details = u.prompt_tokens_details as { cached_tokens?: unknown } | undefined;
        const detailsCached = details?.cached_tokens;
        const deepseekCached = u.prompt_cache_hit_tokens;
        const cached = Number(detailsCached ?? deepseekCached ?? 0) || 0;
        const cacheAware = detailsCached != null || deepseekCached != null;
        return {
            promptTokens: u.prompt_tokens,
            cachedTokens: cached,
            cacheCreationTokens: 0,
            cacheAware,
        };
    }

    if (
        typeof u.input_tokens === 'number' ||
        u.cache_read_input_tokens != null ||
        u.cache_creation_input_tokens != null
    ) {
        const input = Number(u.input_tokens ?? 0) || 0;
        const read = Number(u.cache_read_input_tokens ?? 0) || 0;
        const created = Number(u.cache_creation_input_tokens ?? 0) || 0;
        return {
            promptTokens: input + read + created,
            cachedTokens: read,
            cacheCreationTokens: created,
            cacheAware: true,
        };
    }

    const g = (obj.usageMetadata && typeof obj.usageMetadata === 'object' ? obj.usageMetadata : null) as Record<
        string,
        unknown
    > | null;
    if (g && typeof g.promptTokenCount === 'number') {
        return {
            promptTokens: g.promptTokenCount,
            cachedTokens: Number(g.cachedContentTokenCount ?? 0) || 0,
            cacheCreationTokens: 0,
            cacheAware: g.cachedContentTokenCount != null,
        };
    }

    return null;
}

export function addUsageToBucket(bucket: StatsBucket, usage: CacheUsage | null): StatsBucket {
    const next: StatsBucket = { ...bucket, requests: bucket.requests + 1 };
    if (!usage || !usage.cacheAware) return next;
    next.cacheAwareRequests += 1;
    next.promptTokens += usage.promptTokens;
    next.cachedTokens += usage.cachedTokens;
    next.cacheCreationTokens += usage.cacheCreationTokens;
    return next;
}

export function getHitRate(bucket: { promptTokens: number; cachedTokens: number }): number | null {
    return bucket.promptTokens > 0 ? bucket.cachedTokens / bucket.promptTokens : null;
}

export function formatPercent(ratio: number | null): string {
    return ratio == null ? '—' : `${(ratio * 100).toFixed(1)}%`;
}

export function getStableCacheKey(chatId: string | null, entityKey: string): string {
    const basis = `st|${chatId ?? 'no-chat'}|${entityKey || 'no-char'}`;
    return `st-pco-${getStringHash(basis)}`;
}

/* ---------- Anthropic-style cache_control Breakpoints ---------- */

export function markCacheControl(
    messages: Array<{ role?: string; content?: unknown; cache_control?: unknown }>,
    depth: number,
    ttl = '5m',
): number {
    if (!Array.isArray(messages)) return 0;
    let marked = 0;

    const markMessage = (message: { content?: unknown; cache_control?: unknown } | undefined) => {
        if (!message || typeof message !== 'object' || message.cache_control) return;
        if (typeof message.content === 'string') {
            if (!message.content) return;
            message.content = [{ type: 'text', text: message.content }];
        }
        if (!Array.isArray(message.content) || message.content.length === 0) return;
        const last = message.content[message.content.length - 1] as Record<string, unknown> | undefined;
        if (!last || typeof last !== 'object' || last.cache_control) return;
        if (last.type !== 'text') return;
        last.cache_control = { type: 'ephemeral', ttl };
        marked += 1;
    };

    for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]?.role === 'system') {
            markMessage(messages[i]);
            break;
        }
    }

    if (Number.isInteger(depth) && depth >= 0) {
        let passedPrefill = false;
        let currentDepth = 0;
        let previousRole = '';

        for (let i = messages.length - 1; i >= 0; i--) {
            const msg = messages[i];
            if (!msg) continue;
            if (!passedPrefill && msg.role === 'assistant') continue;
            passedPrefill = true;

            if (msg.role !== previousRole) {
                if (currentDepth === depth || currentDepth === depth + 2) {
                    markMessage(msg);
                }
                if (currentDepth === depth + 2) break;
                currentDepth += 1;
                previousRole = msg.role ?? '';
            }
        }
    }

    return marked;
}

/* ---------- Dynamic Lorebook Relocation ---------- */

export function shouldMoveEntry(entry: Partial<WorldInfoEntry> | null | undefined): boolean {
    if (!entry || (entry.position !== world_info_position.before && entry.position !== world_info_position.after)) {
        return false;
    }
    const rollsChance = Boolean(entry.useProbability) && entry.probability !== 100;
    return !entry.constant || rollsChance;
}

export function moveEntry<T extends WorldInfoEntry>(entry: T, depth: number): T & { pcoMoved: true } {
    return {
        ...entry,
        position: world_info_position.atDepth,
        depth,
        role: 0,
        pcoMoved: true,
    };
}

/* ---------- Custom Endpoint Usage Injection ---------- */

export function mergeUsageIntoIncludeBody(text: string): string {
    const source = typeof text === 'string' ? text : '';
    const trimmed = source.trim();
    if (!trimmed) {
        return 'stream_options:\n  include_usage: true\n';
    }
    if (/(?:^|\n)\s*["']?stream_options["']?\s*:/.test(source)) {
        return source;
    }
    // JSON object format
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
            const parsed = JSON.parse(trimmed) as unknown;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                const record = parsed as Record<string, unknown>;
                if (Object.hasOwn(record, 'stream_options')) return source;
                return JSON.stringify({ ...record, stream_options: { include_usage: true } }, null, 2);
            }
        } catch {
            return source;
        }
    }
    // Simple YAML object lines (`key: value`)
    if (/^[a-zA-Z0-9_-]+\s*:/.test(trimmed)) {
        const sep = source.endsWith('\n') ? '' : '\n';
        return `${source}${sep}stream_options:\n  include_usage: true\n`;
    }
    return source;
}

/* ---------- Request Comparison & Break Classifier ---------- */

function contentText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        return content
            .filter((part): part is { text: string } => typeof (part as { text?: unknown })?.text === 'string')
            .map((part) => part.text)
            .join('\n');
    }
    return '';
}

export function toSegments(prompt: unknown): PromptSegment[] {
    if (typeof prompt === 'string') return [{ role: '', text: prompt }];
    if (!Array.isArray(prompt)) return [];
    return prompt.map((msg) => ({
        role: String((msg as { role?: unknown })?.role ?? ''),
        text: contentText((msg as { content?: unknown })?.content),
    }));
}

function flattenSegments(segments: PromptSegment[]): { text: string; starts: number[] } {
    const parts: string[] = [];
    const starts: number[] = [];
    let offset = 0;
    for (const seg of segments) {
        const block = `${seg.role}\n${seg.text}\n`;
        starts.push(offset);
        parts.push(block);
        offset += block.length;
    }
    return { text: parts.join(''), starts };
}

function segmentAt(starts: number[], offset: number, length: number): number {
    if (offset >= length) return starts.length;
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (starts[mid] <= offset) low = mid;
        else high = mid - 1;
    }
    return low;
}

function commonPrefixLength(a: string, b: string): number {
    const max = Math.min(a.length, b.length);
    let i = 0;
    while (i < max && a.charCodeAt(i) === b.charCodeAt(i)) i += 1;
    return i;
}

export function compareRequests(prev: PromptSegment[], cur: PromptSegment[]): RequestComparison {
    const previous = flattenSegments(prev);
    const current = flattenSegments(cur);
    const sharedChars = commonPrefixLength(previous.text, current.text);
    const totalChars = current.text.length;
    const identical = sharedChars === previous.text.length && sharedChars === totalChars;
    const breakSegment = identical ? -1 : segmentAt(current.starts, sharedChars, totalChars);
    return {
        estimate: totalChars > 0 ? sharedChars / totalChars : 0,
        sharedChars,
        totalChars,
        breakSegment,
        breakOffset:
            breakSegment >= 0 && breakSegment < current.starts.length
                ? sharedChars - current.starts[breakSegment]
                : 0,
        appendOnly: !identical && sharedChars === previous.text.length,
    };
}

function findChatSpans(text: string, chatTexts: string[]): Map<number, { start: number; end: number }> {
    const spans = new Map<number, { start: number; end: number }>();
    let cursor = text.length;
    for (let n = chatTexts.length - 1; n >= 0; n--) {
        const chatText = typeof chatTexts[n] === 'string' ? chatTexts[n].trim() : '';
        if (!chatText || cursor - chatText.length < 0) continue;
        const start = text.lastIndexOf(chatText, cursor - chatText.length);
        if (start < 0) continue;
        spans.set(n, { start, end: start + chatText.length });
        cursor = start;
    }
    return spans;
}

function findChangedEntry(
    previous: { text: string; starts: number[] },
    current: { text: string; starts: number[] },
    position: number,
    prevEntries: PromptEntryRef[],
    curEntries: PromptEntryRef[],
): BreakReport['entry'] | null {
    const keyOf = (e: PromptEntryRef) => `${e.world}.${e.uid}`;
    const textOf = (e: PromptEntryRef) => String(e?.content ?? '').trim();

    const spansBreak = (flat: { text: string; starts: number[] }, entry: PromptEntryRef) => {
        const content = textOf(entry);
        if (!content) return false;
        const start = flat.text.lastIndexOf(content, position);
        if (start >= 0 && position <= start + content.length) return true;
        const segEnd = flat.starts[segmentAt(flat.starts, position, flat.text.length) + 1] ?? flat.text.length;
        const next = flat.text.indexOf(content, position);
        return next >= 0 && next + content.length <= segEnd;
    };

    const describe = (entry: PromptEntryRef, change: 'appeared' | 'removed' | 'changed') => ({
        title: entry.title || `Entry ${entry.uid}`,
        world: entry.world,
        change,
    });

    const prevMap = new Map(prevEntries.map((e) => [keyOf(e), e]));
    const curMap = new Map(curEntries.map((e) => [keyOf(e), e]));

    for (const entry of curEntries) {
        if (!spansBreak(current, entry)) continue;
        const before = prevMap.get(keyOf(entry));
        if (!before) return describe(entry, 'appeared');
        if (textOf(before) !== textOf(entry)) return describe(entry, 'changed');
    }
    for (const entry of prevEntries) {
        if (!spansBreak(previous, entry)) continue;
        const after = curMap.get(keyOf(entry));
        if (!after) return describe(entry, 'removed');
        if (textOf(after) !== textOf(entry)) return describe(entry, 'changed');
    }
    return null;
}

function findMessageAt(
    previous: { text: string; starts: number[] },
    spans: Map<number, { start: number; end: number }>,
    position: number,
    bySegment: boolean,
): number | null {
    for (const [msgNum, span] of spans) {
        if (span.start <= position && position <= span.end) return msgNum;
    }
    if (!bySegment) return null;
    const index = segmentAt(previous.starts, position, previous.text.length);
    const start = previous.starts[index] ?? previous.text.length;
    const end = previous.starts[index + 1] ?? previous.text.length;
    for (const [msgNum, span] of spans) {
        if (span.start >= start && span.end <= end) return msgNum;
    }
    return null;
}

export function classifyBreak(
    prev: PromptSegment[],
    cur: PromptSegment[],
    comparison: RequestComparison,
    context: BreakContext,
): BreakReport {
    const segment = comparison.breakSegment;
    const role = cur[segment]?.role ?? '';
    if (segment === -1 || comparison.appendOnly) return { kind: 'none', segment, role };

    const previous = flattenSegments(prev);
    const current = flattenSegments(cur);
    const position = comparison.sharedChars;
    const prevChatTexts = context.prevChatTexts ?? [];
    const curChatTexts = context.curChatTexts ?? [];
    const prevSpans = findChatSpans(previous.text, prevChatTexts);

    const depth = Math.max(0, Number(context.depth) || 0);
    let messagesAfter = 0;
    for (const span of prevSpans.values()) {
        if (span.end > position) messagesAfter += 1;
    }
    if (messagesAfter < depth + 2) return { kind: 'recent', segment, role };

    const entry = findChangedEntry(previous, current, position, context.prevEntries ?? [], context.curEntries ?? []);
    if (entry) return { kind: 'lorebook', segment, role, entry };

    const messageNumber = findMessageAt(previous, prevSpans, position, prev.length > 1);
    if (messageNumber !== null) {
        const before = prevChatTexts[messageNumber];
        const now = curChatTexts[messageNumber];
        if (now === before) {
            const firstInPrompt = Math.min(...prevSpans.keys());
            if (messageNumber === firstInPrompt && !current.text.includes(String(before).trim())) {
                return { kind: 'history-trimmed', segment, role };
            }
        } else if (now === undefined || now === prevChatTexts[messageNumber + 1]) {
            return { kind: 'message-removed', segment, role, messageNumber };
        } else {
            return { kind: 'message-edited', segment, role, messageNumber };
        }
    }

    return {
        kind: 'other',
        segment,
        role,
        snippet: {
            before: current.text.slice(Math.max(0, position - 40), position),
            after: current.text.slice(position, position + 40),
        },
    };
}

export function describeBreak(report: BreakReport): string {
    const where = report.role ? `, in request message #${report.segment + 1} (${report.role})` : '';
    switch (report.kind) {
        case 'none':
            return 'Nothing broke';
        case 'recent':
            return 'Only the recent part changed';
        case 'lorebook': {
            const change =
                report.entry?.change === 'appeared'
                    ? 'appeared'
                    : report.entry?.change === 'removed'
                        ? 'was removed'
                        : 'changed';
            return `Lorebook entry "${report.entry?.title}" (${report.entry?.world}) ${change}${where}`;
        }
        case 'message-edited':
            return `Chat message #${report.messageNumber} was edited${where}`;
        case 'message-removed':
            return `Chat message #${report.messageNumber} was removed${where}`;
        case 'history-trimmed':
            return `Old messages were trimmed (context full)${where}`;
        default:
            return report.role ? `Request message #${report.segment + 1} (${report.role})` : 'The prompt text changed';
    }
}

/* ---------- Reactive Zustand Store ---------- */

export interface PromptCacheStoreState {
    dashboardOpen: boolean;
    sessionStats: StatsBucket;
    chatStats: Record<string, StatsBucket>;
    lastUsage: CacheUsage | null;
    lastComparison: RequestComparison | null;
    lastBreakReport: BreakReport | null;
    lastMovedCount: number;

    setDashboardOpen: (open: boolean) => void;
    getSettings: () => PromptCacheSettings;
    updateSettings: (patch: Partial<PromptCacheSettings>) => void;
    recordUsage: (chatKey: string, usage: CacheUsage | null) => void;
    recordComparison: (comparison: RequestComparison | null, report: BreakReport | null) => void;
    setLastMovedCount: (count: number) => void;
    resetSessionStats: () => void;
    resetLifetimeStats: () => void;
}

export const usePromptCacheStore = create<PromptCacheStoreState>((set, get) => ({
    dashboardOpen: false,
    sessionStats: createStatsBucket(),
    chatStats: {},
    lastUsage: null,
    lastComparison: null,
    lastBreakReport: null,
    lastMovedCount: 0,

    setDashboardOpen: (open) => set({ dashboardOpen: open }),

    getSettings: () => {
        const ext = useSettingsStore.getState().extensionSettings;
        const saved = (ext[PCO_MODULE_NAME] && typeof ext[PCO_MODULE_NAME] === 'object'
            ? ext[PCO_MODULE_NAME]
            : {}) as Partial<PromptCacheSettings>;
        return {
            ...DEFAULT_PCO_SETTINGS,
            ...saved,
            lifetime: {
                ...createStatsBucket(),
                ...(saved.lifetime ?? {}),
            },
        };
    },

    updateSettings: (patch) => {
        const current = get().getSettings();
        const next: PromptCacheSettings = { ...current, ...patch };
        useSettingsStore.getState().updateExtensionSettings({
            [PCO_MODULE_NAME]: next,
        });
    },

    recordUsage: (chatKey, usage) => {
        const settings = get().getSettings();
        if (!settings.trackCacheStats) return;

        const nextSession = addUsageToBucket(get().sessionStats, usage);
        const curChat = get().chatStats[chatKey] ?? createStatsBucket();
        const nextChat = addUsageToBucket(curChat, usage);
        const nextLifetime = addUsageToBucket(settings.lifetime, usage);

        set((state) => ({
            sessionStats: nextSession,
            chatStats: { ...state.chatStats, [chatKey]: nextChat },
            lastUsage: usage,
        }));
        get().updateSettings({ lifetime: nextLifetime });
    },

    recordComparison: (comparison, report) =>
        set({ lastComparison: comparison, lastBreakReport: report }),

    setLastMovedCount: (count) => set({ lastMovedCount: count }),

    resetSessionStats: () =>
        set({
            sessionStats: createStatsBucket(),
            chatStats: {},
            lastUsage: null,
            lastComparison: null,
            lastBreakReport: null,
        }),

    resetLifetimeStats: () => {
        get().updateSettings({ lifetime: createStatsBucket() });
    },
}));
