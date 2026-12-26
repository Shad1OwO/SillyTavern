/**
 * Lorebook Inspector: per-chat & per-message audit log of lorebook entries
 * actually sent in outgoing AI generation requests.
 */

import { create } from 'zustand';
import type { ChatMessage, ChatMetadataMap } from '@/types/sillytavern';
import type { SentLorebookEntry } from '@/lib/world-info-engine';

export interface LorebookRecord {
    trigger: string;
    time: number;
    replyTo: string;
    entries: SentLorebookEntry[];
}

export interface ChatLevelRecord extends LorebookRecord {
    afterMessage: number;
    kind: 'background' | 'impersonate';
}

export type LorebookLogItem =
    | { kind: 'message'; messageId: number; records: LorebookRecord[] | null }
    | { kind: 'background' | 'impersonate'; record: LorebookRecord; afterMessage: number };

export const LOREBOOK_MESSAGE_KEY = 'lorebook_inspector';
export const LOREBOOK_BACKGROUND_KEY = 'lorebook_inspector_background';
const CHAT_LEVEL_TRIGGERS = new Set(['quiet', 'impersonate']);

let pendingRecord: { entries: SentLorebookEntry[]; trigger: string } | null = null;

export function setPendingLorebookRecord(entries: SentLorebookEntry[], trigger: string): void {
    pendingRecord = { entries: structuredClone(entries), trigger };
}

export function getPendingLorebookRecord(): { entries: SentLorebookEntry[]; trigger: string } | null {
    return pendingRecord;
}

export function clearPendingLorebookRecord(): void {
    pendingRecord = null;
}

export function getPromptText(generateData: unknown): string {
    if (!generateData || typeof generateData !== 'object') return '';
    const data = generateData as Record<string, unknown>;
    if (typeof data.prompt === 'string') return data.prompt;
    if (typeof data.input === 'string') return data.input;
    const messages = Array.isArray(data.prompt) ? data.prompt : data.messages;
    if (!Array.isArray(messages)) return '';
    return messages
        .map((msg) => {
            const content = (msg as { content?: unknown })?.content;
            if (typeof content === 'string') return content;
            if (Array.isArray(content)) {
                return content
                    .filter((part): part is { text: string } => typeof (part as { text?: unknown })?.text === 'string')
                    .map((part) => part.text)
                    .join('\n');
            }
            return '';
        })
        .join('\n');
}

export function markInPrompt(entries: SentLorebookEntry[], promptText: string): SentLorebookEntry[] {
    return entries.map((entry) => {
        const text = entry.content.trim();
        return { ...entry, inPrompt: text !== '' && promptText.includes(text) };
    });
}

export function clipText(text: string, limit = 300): { short: string; clipped: boolean } {
    if (text.length <= limit) return { short: text, clipped: false };
    return { short: text.slice(0, limit), clipped: true };
}

export function trimBackground<T>(list: T[], max = 50): T[] {
    return list.slice(-max);
}

export function makeReplyTo(messages: Array<{ is_user?: boolean; mes?: string }>, beforeIndex: number): string {
    for (let i = Math.min(beforeIndex - 1, messages.length - 1); i >= 0; i--) {
        if (messages[i]?.is_user) return String(messages[i].mes ?? '').slice(0, 80);
    }
    return '';
}

export function buildLorebookRecord(
    messages: ChatMessage[],
    beforeIndex: number,
): LorebookRecord | null {
    if (!pendingRecord) return null;
    return {
        trigger: pendingRecord.trigger,
        time: Date.now(),
        replyTo: makeReplyTo(messages, beforeIndex),
        entries: structuredClone(pendingRecord.entries),
    };
}

export function finalizePendingForRequest(
    generateData: unknown,
    messages: ChatMessage[],
    metadata: ChatMetadataMap,
    isDryRun: boolean,
): { chatLevelUpdated?: ChatLevelRecord[] } {
    if (isDryRun || !pendingRecord) return {};
    pendingRecord.entries = markInPrompt(pendingRecord.entries, getPromptText(generateData));

    if (CHAT_LEVEL_TRIGGERS.has(pendingRecord.trigger)) {
        const record = buildLorebookRecord(messages, messages.length);
        if (!record) return {};
        const existing = Array.isArray(metadata[LOREBOOK_BACKGROUND_KEY])
            ? (metadata[LOREBOOK_BACKGROUND_KEY] as ChatLevelRecord[])
            : [];
        const item: ChatLevelRecord = {
            ...record,
            afterMessage: messages.length - 1,
            kind: pendingRecord.trigger === 'impersonate' ? 'impersonate' : 'background',
        };
        pendingRecord = null;
        return { chatLevelUpdated: trimBackground([...existing, item]) };
    }

    return {};
}

export function getChatLorebookLog(messages: ChatMessage[], metadata: ChatMetadataMap): LorebookLogItem[] {
    const rows: Array<{ order: number; time: number; item: LorebookLogItem }> = [];

    messages.forEach((message, messageId) => {
        if (!message || message.is_user || message.is_system) return;
        const raw = message.extra?.[LOREBOOK_MESSAGE_KEY];
        const records = Array.isArray(raw) && raw.length > 0 ? (raw as LorebookRecord[]) : null;
        rows.push({
            order: messageId,
            time: 0,
            item: { kind: 'message', messageId, records },
        });
    });

    const bg = Array.isArray(metadata[LOREBOOK_BACKGROUND_KEY])
        ? (metadata[LOREBOOK_BACKGROUND_KEY] as ChatLevelRecord[])
        : [];
    for (const entry of bg) {
        if (!entry || entry.afterMessage >= messages.length) continue;
        const { afterMessage, kind, ...record } = entry;
        rows.push({
            order: afterMessage + 0.5,
            time: record.time ?? 0,
            item: { kind, record, afterMessage },
        });
    }

    return rows
        .sort((a, b) => b.order - a.order || b.time - a.time)
        .map((row) => row.item);
}

export interface LorebookInspectorUiState {
    open: boolean;
    setOpen: (open: boolean) => void;
}

export const useLorebookInspectorStore = create<LorebookInspectorUiState>((set) => ({
    open: false,
    setOpen: (open) => set({ open }),
}));
