'use client';

import { RotateCcw, X } from 'lucide-react';
import {
    createStatsBucket,
    describeBreak,
    formatPercent,
    getHitRate,
    usePromptCacheStore,
} from '@/lib/prompt-cache-optimizer';
import { useChatStore } from '@/stores/useChatStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import styles from './PromptCacheModal.module.css';

export function PromptCacheModal() {
    useSettingsStore((s) => s.extensionSettings);
    const open = usePromptCacheStore((s) => s.dashboardOpen);
    const setOpen = usePromptCacheStore((s) => s.setDashboardOpen);
    const sessionStats = usePromptCacheStore((s) => s.sessionStats);
    const chatStats = usePromptCacheStore((s) => s.chatStats);
    const lastUsage = usePromptCacheStore((s) => s.lastUsage);
    const lastComparison = usePromptCacheStore((s) => s.lastComparison);
    const lastBreakReport = usePromptCacheStore((s) => s.lastBreakReport);
    const lastMovedCount = usePromptCacheStore((s) => s.lastMovedCount);
    const getSettings = usePromptCacheStore((s) => s.getSettings);
    const updateSettings = usePromptCacheStore((s) => s.updateSettings);
    const resetSessionStats = usePromptCacheStore((s) => s.resetSessionStats);
    const resetLifetimeStats = usePromptCacheStore((s) => s.resetLifetimeStats);

    const chatId = useChatStore((s) => s.chatId);
    const charAvatar = useChatStore((s) => s.characterAvatar);
    const groupId = useChatStore((s) => s.groupId);

    if (!open) return null;

    const settings = getSettings();
    const chatKey = `${charAvatar ?? groupId ?? 'none'}::${chatId ?? 'default'}`;
    const currentChatStats = chatStats[chatKey] ?? createStatsBucket();

    return (
        <div
            className={styles.backdrop}
            role="dialog"
            aria-modal="true"
            aria-label="Prompt Cache Optimizer"
            onClick={(e) => {
                if (e.target === e.currentTarget) setOpen(false);
            }}
        >
            <div className={styles.card}>
                <header className={styles.header}>
                    <h2 className={styles.title}>Prompt Cache Optimizer</h2>
                    <button
                        type="button"
                        className={styles.iconBtn}
                        onClick={() => setOpen(false)}
                        aria-label="Close Prompt Cache Optimizer"
                    >
                        <X size={16} aria-hidden="true" />
                    </button>
                </header>

                <div className={styles.body}>
                    <div className={styles.statsGrid}>
                        <div className={styles.statCard}>
                            <span className={styles.statLabel}>Session Hit Rate</span>
                            <span className={styles.statValue}>{formatPercent(getHitRate(sessionStats))}</span>
                            <span className={styles.statMeta}>
                                {sessionStats.cachedTokens.toLocaleString()} / {sessionStats.promptTokens.toLocaleString()} tok · {sessionStats.requests} req
                            </span>
                        </div>
                        <div className={styles.statCard}>
                            <span className={styles.statLabel}>Current Chat</span>
                            <span className={styles.statValue}>{formatPercent(getHitRate(currentChatStats))}</span>
                            <span className={styles.statMeta}>
                                {currentChatStats.cachedTokens.toLocaleString()} / {currentChatStats.promptTokens.toLocaleString()} tok · {currentChatStats.requests} req
                            </span>
                        </div>
                        <div className={styles.statCard}>
                            <span className={styles.statLabel}>Lifetime</span>
                            <span className={styles.statValue}>{formatPercent(getHitRate(settings.lifetime))}</span>
                            <span className={styles.statMeta}>
                                {settings.lifetime.cachedTokens.toLocaleString()} / {settings.lifetime.promptTokens.toLocaleString()} tok
                            </span>
                        </div>
                    </div>

                    <div className={styles.diagCard}>
                        <div className={styles.diagRow}>
                            <span className={styles.diagLabel}>Last Request Usage</span>
                            <span>
                                {lastUsage
                                    ? `${lastUsage.cachedTokens.toLocaleString()} cached / ${lastUsage.promptTokens.toLocaleString()} prompt (${formatPercent(getHitRate(lastUsage))})`
                                    : 'No cache-aware response yet'}
                            </span>
                        </div>
                        <div className={styles.diagRow}>
                            <span className={styles.diagLabel}>Prefix Stability (Request Diff)</span>
                            <span>
                                {lastComparison
                                    ? `${formatPercent(lastComparison.estimate)} shared (${lastComparison.sharedChars.toLocaleString()} / ${lastComparison.totalChars.toLocaleString()} chars)`
                                    : 'Need 2+ requests in the same chat'}
                            </span>
                        </div>
                        <div className={styles.diagRow}>
                            <span className={styles.diagLabel}>Break Diagnosis</span>
                            <span>{lastBreakReport ? describeBreak(lastBreakReport) : '—'}</span>
                        </div>
                        <div className={styles.diagRow}>
                            <span className={styles.diagLabel}>Dynamic Lorebook Entries Relocated</span>
                            <span>{lastMovedCount}</span>
                        </div>
                    </div>

                    <section className={styles.section}>
                        <h3 className={styles.sectionHeading}>Optimization Controls</h3>

                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={settings.enabled}
                                onChange={(e) => updateSettings({ enabled: e.target.checked })}
                            />
                            <span>Enable Prompt Cache Optimizer</span>
                        </label>

                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={settings.moveLorebookEntries}
                                onChange={(e) => updateSettings({ moveLorebookEntries: e.target.checked })}
                            />
                            <span>Move dynamic lorebook entries from top to chat depth</span>
                        </label>

                        <div className={styles.row2}>
                            <label className={styles.field}>
                                <span className={styles.label}>Lorebook Move Depth (0–10)</span>
                                <input
                                    type="number"
                                    min={0}
                                    max={10}
                                    className={styles.input}
                                    value={settings.moveDepth}
                                    onChange={(e) =>
                                        updateSettings({
                                            moveDepth: Math.min(10, Math.max(0, Number(e.target.value) || 0)),
                                        })
                                    }
                                />
                            </label>
                            <label className={styles.field}>
                                <span className={styles.label}>Cache Breakpoint Depth</span>
                                <input
                                    type="number"
                                    min={0}
                                    max={10}
                                    className={styles.input}
                                    value={settings.cacheDepth}
                                    onChange={(e) =>
                                        updateSettings({
                                            cacheDepth: Math.min(10, Math.max(0, Number(e.target.value) || 0)),
                                        })
                                    }
                                />
                            </label>
                        </div>

                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={settings.sendPromptCacheKey}
                                onChange={(e) => updateSettings({ sendPromptCacheKey: e.target.checked })}
                            />
                            <span>Send stable per-chat prompt_cache_key</span>
                        </label>
                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={settings.extendedRetention}
                                onChange={(e) => updateSettings({ extendedRetention: e.target.checked })}
                            />
                            <span>Request 24h extended cache retention</span>
                        </label>
                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={settings.requestStreamUsage}
                                onChange={(e) => updateSettings({ requestStreamUsage: e.target.checked })}
                            />
                            <span>Request streaming token usage (stream_options.include_usage)</span>
                        </label>
                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={settings.requestCustomUsage}
                                onChange={(e) => updateSettings({ requestCustomUsage: e.target.checked })}
                            />
                            <span>Inject stream_options.include_usage into Custom Include Body</span>
                        </label>
                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={settings.claudeCacheBreakpoints}
                                onChange={(e) => updateSettings({ claudeCacheBreakpoints: e.target.checked })}
                            />
                            <span>Insert Anthropic cache_control breakpoints (Custom source)</span>
                        </label>
                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={settings.forceCustom}
                                onChange={(e) => updateSettings({ forceCustom: e.target.checked })}
                            />
                            <span>Apply OpenAI/Claude cache parameters to Custom endpoints</span>
                        </label>
                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={settings.showToasts}
                                onChange={(e) => updateSettings({ showToasts: e.target.checked })}
                            />
                            <span>Show toast notification with cache hit rate per reply</span>
                        </label>
                    </section>

                    <div className={styles.footerRow}>
                        <button type="button" className={styles.smallBtn} onClick={resetSessionStats}>
                            <RotateCcw size={13} aria-hidden="true" />
                            Reset Session Stats
                        </button>
                        <button type="button" className={styles.smallBtn} onClick={resetLifetimeStats}>
                            <RotateCcw size={13} aria-hidden="true" />
                            Reset Lifetime Stats
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
