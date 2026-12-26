'use client';

import { X } from 'lucide-react';
import {
    clipText,
    getChatLorebookLog,
    useLorebookInspectorStore,
    type LorebookRecord,
} from '@/lib/lorebook-inspector';
import { world_info_position, type SentLorebookEntry } from '@/lib/world-info-engine';
import { useChatStore } from '@/stores/useChatStore';
import styles from './LorebookInspectorModal.module.css';

function formatPosition(entry: SentLorebookEntry): string {
    switch (entry.position) {
        case world_info_position.before:
            return 'Before Char';
        case world_info_position.after:
            return 'After Char';
        case world_info_position.ANTop:
            return 'Before AN';
        case world_info_position.ANBottom:
            return 'After AN';
        case world_info_position.atDepth:
            return `@Depth ${entry.depth ?? 4}`;
        case world_info_position.EMTop:
            return 'Before EM';
        case world_info_position.EMBottom:
            return 'After EM';
        case world_info_position.outlet:
            return `Outlet:${entry.outlet ?? ''}`;
        default:
            return `Pos ${entry.position}`;
    }
}

function RecordBlock({ record, heading }: { record: LorebookRecord; heading: string }) {
    const timeStr = record.time ? new Date(record.time).toLocaleTimeString() : '';
    return (
        <div className={styles.turnCard}>
            <div className={styles.turnHeader}>
                <span className={styles.turnTitle}>{heading}</span>
                <div className={styles.turnMeta}>
                    <span>{record.trigger}</span>
                    {timeStr && <span>· {timeStr}</span>}
                    <span>· {record.entries.length} entr{record.entries.length === 1 ? 'y' : 'ies'}</span>
                </div>
            </div>

            {record.replyTo && (
                <p className={styles.replyTo}>Reply to: &ldquo;{record.replyTo}&rdquo;</p>
            )}

            {record.entries.length === 0 ? (
                <p className={styles.replyTo}>No lorebook entries activated.</p>
            ) : (
                <div className={styles.entryList}>
                    {record.entries.map((entry, idx) => {
                        const preview = clipText(entry.content, 400);
                        return (
                            <details key={`${entry.world}-${entry.uid}-${idx}`} className={styles.entryDetails}>
                                <summary className={styles.entrySummary}>
                                    <span className={styles.entryLeft}>
                                        <span className={styles.entryTitle}>
                                            {entry.title || `Entry #${entry.uid}`}
                                        </span>
                                        <span className={styles.worldTag}>{entry.world}</span>
                                        <span className={styles.reasonTag}>
                                            {entry.reason}
                                            {entry.viaRecursion ? ' (rec)' : ''}
                                        </span>
                                        <span className={styles.worldTag}>{formatPosition(entry)}</span>
                                    </span>
                                    {entry.inPrompt !== undefined && (
                                        <span className={entry.inPrompt ? styles.sentTag : styles.omittedTag}>
                                            {entry.inPrompt ? 'Sent' : 'Not in prompt'}
                                        </span>
                                    )}
                                </summary>
                                <div className={styles.entryBody}>
                                    {(entry.keys.length > 0 || entry.secondaryKeys.length > 0) && (
                                        <div className={styles.keysLine}>
                                            Matched keys: {[...entry.keys, ...entry.secondaryKeys].join(', ')}
                                        </div>
                                    )}
                                    <pre className={styles.contentPre}>
                                        {preview.short}
                                        {preview.clipped ? '…' : ''}
                                    </pre>
                                </div>
                            </details>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

export function LorebookInspectorModal() {
    const open = useLorebookInspectorStore((s) => s.open);
    const setOpen = useLorebookInspectorStore((s) => s.setOpen);
    const chatId = useChatStore((s) => s.chatId);
    const messages = useChatStore((s) => s.messages);
    const metadata = useChatStore((s) => s.metadata);

    if (!open) return null;

    const logItems = getChatLorebookLog(messages, metadata);

    return (
        <div
            className={styles.backdrop}
            role="dialog"
            aria-modal="true"
            aria-label="Lorebook Inspector"
            onClick={(e) => {
                if (e.target === e.currentTarget) setOpen(false);
            }}
        >
            <div className={styles.card}>
                <header className={styles.header}>
                    <div className={styles.titleWrap}>
                        <h2 className={styles.title}>Lorebook Inspector</h2>
                        <span className={styles.subtitle}>{chatId || 'No chat open'}</span>
                    </div>
                    <button
                        type="button"
                        className={styles.iconBtn}
                        onClick={() => setOpen(false)}
                        aria-label="Close Lorebook Inspector"
                    >
                        <X size={16} aria-hidden="true" />
                    </button>
                </header>

                <div className={styles.body}>
                    {logItems.length === 0 ? (
                        <p className={styles.empty}>No generated replies recorded in this chat yet.</p>
                    ) : (
                        logItems.map((item, idx) => {
                            if (item.kind === 'message') {
                                if (!item.records || item.records.length === 0) {
                                    return (
                                        <div key={`msg-${item.messageId}-${idx}`} className={styles.turnCard}>
                                            <div className={styles.turnHeader}>
                                                <span className={styles.turnTitle}>Message #{item.messageId}</span>
                                                <span className={styles.turnMeta}>No inspector record</span>
                                            </div>
                                        </div>
                                    );
                                }
                                return item.records.map((rec, rIdx) => (
                                    <RecordBlock
                                        key={`msg-${item.messageId}-${rIdx}`}
                                        record={rec}
                                        heading={
                                            item.records && item.records.length > 1
                                                ? `Message #${item.messageId} (pass ${rIdx + 1})`
                                                : `Message #${item.messageId}`
                                        }
                                    />
                                ));
                            }
                            return (
                                <RecordBlock
                                    key={`bg-${item.afterMessage}-${idx}`}
                                    record={item.record}
                                    heading={
                                        item.kind === 'impersonate'
                                            ? `Impersonate (after #${item.afterMessage})`
                                            : `Background request (after #${item.afterMessage})`
                                    }
                                />
                            );
                        })
                    )}
                </div>
            </div>
        </div>
    );
}
