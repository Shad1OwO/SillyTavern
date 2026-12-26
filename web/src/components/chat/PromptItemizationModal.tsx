'use client';

import { useState } from 'react';
import { Copy, X } from 'lucide-react';
import { useConnectionStore } from '@/stores/useConnectionStore';
import { useGenerationStore } from '@/stores/useGenerationStore';
import { useUiStore } from '@/stores/useUiStore';
import styles from './PromptItemizationModal.module.css';

export function PromptItemizationModal() {
    const open = useGenerationStore((s) => s.itemizationOpen);
    const setOpen = useGenerationStore((s) => s.setItemizationOpen);
    const snapshot = useGenerationStore((s) => s.lastPromptSnapshot);
    const lastUsage = useGenerationStore((s) => s.lastUsage);
    const mainApi = useConnectionStore((s) => s.getMainApi());
    const pushToast = useUiStore((s) => s.pushToast);

    const [tab, setTab] = useState<'sections' | 'raw'>('sections');

    if (!open) return null;

    const rawText = snapshot
        ? mainApi === 'openai'
            ? JSON.stringify(snapshot.chatMessages, null, 2)
            : snapshot.textPrompt
        : '';

    const handleCopyRaw = () => {
        if (!rawText) return;
        void navigator.clipboard?.writeText(rawText);
        pushToast('info', 'Prompt copied to clipboard.');
    };

    const promptTokens = typeof lastUsage?.prompt_tokens === 'number' ? lastUsage.prompt_tokens : null;
    const completionTokens =
        typeof lastUsage?.completion_tokens === 'number' ? lastUsage.completion_tokens : null;
    const totalTokens = typeof lastUsage?.total_tokens === 'number' ? lastUsage.total_tokens : null;

    return (
        <div
            className={styles.backdrop}
            role="dialog"
            aria-modal="true"
            aria-label="Prompt Itemization"
            onClick={(e) => {
                if (e.target === e.currentTarget) setOpen(false);
            }}
        >
            <div className={styles.card}>
                <header className={styles.header}>
                    <h2 className={styles.title}>Prompt Itemization</h2>
                    <div className={styles.headerActions}>
                        {snapshot && (
                            <div className={styles.tabGroup} role="tablist">
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={tab === 'sections'}
                                    className={`${styles.tabBtn} ${tab === 'sections' ? styles.tabBtnActive : ''}`}
                                    onClick={() => setTab('sections')}
                                >
                                    Sections
                                </button>
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={tab === 'raw'}
                                    className={`${styles.tabBtn} ${tab === 'raw' ? styles.tabBtnActive : ''}`}
                                    onClick={() => setTab('raw')}
                                >
                                    Raw
                                </button>
                            </div>
                        )}
                        <button
                            type="button"
                            className={styles.iconBtn}
                            onClick={() => setOpen(false)}
                            aria-label="Close prompt itemization"
                        >
                            <X size={16} aria-hidden="true" />
                        </button>
                    </div>
                </header>

                {snapshot && (
                    <div className={styles.statsBar}>
                        <span className={styles.statChip}>
                            <span className={styles.statLabel}>Est. tokens</span>
                            <span className={styles.statValue}>{snapshot.estimatedTokens}</span>
                        </span>
                        <span className={styles.statChip}>
                            <span className={styles.statLabel}>Messages</span>
                            <span className={styles.statValue}>{snapshot.includedMessageCount}</span>
                        </span>
                        <span className={styles.statChip}>
                            <span className={styles.statLabel}>Sections</span>
                            <span className={styles.statValue}>{snapshot.sections.length}</span>
                        </span>
                        {promptTokens !== null && (
                            <span className={styles.statChip}>
                                <span className={styles.statLabel}>Prompt</span>
                                <span className={styles.statValue}>{promptTokens}</span>
                            </span>
                        )}
                        {completionTokens !== null && (
                            <span className={styles.statChip}>
                                <span className={styles.statLabel}>Completion</span>
                                <span className={styles.statValue}>{completionTokens}</span>
                            </span>
                        )}
                        {totalTokens !== null && (
                            <span className={styles.statChip}>
                                <span className={styles.statLabel}>Total</span>
                                <span className={styles.statValue}>{totalTokens}</span>
                            </span>
                        )}
                    </div>
                )}

                <div className={styles.body}>
                    {!snapshot ? (
                        <p className={styles.empty}>
                            No prompt sent yet. Generate a reply to inspect the prompt breakdown.
                        </p>
                    ) : tab === 'sections' ? (
                        snapshot.sections.map((sec, idx) => (
                            <details key={`${sec.label}-${idx}`} className={styles.sectionItem}>
                                <summary className={styles.sectionSummary}>
                                    <span className={styles.sectionLeft}>
                                        <span className={styles.roleBadge}>{sec.role}</span>
                                        <span className={styles.sectionLabel}>{sec.label}</span>
                                    </span>
                                    <span className={styles.sectionChars}>{sec.chars} chars</span>
                                </summary>
                                <pre className={styles.sectionContent}>{sec.content}</pre>
                            </details>
                        ))
                    ) : (
                        <div className={styles.rawWrap}>
                            <div className={styles.rawToolbar}>
                                <button type="button" className={styles.copyBtn} onClick={handleCopyRaw}>
                                    <Copy size={13} aria-hidden="true" />
                                    Copy raw prompt
                                </button>
                            </div>
                            <pre className={styles.rawPre}>{rawText}</pre>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
