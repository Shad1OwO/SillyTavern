'use client';

import { useState } from 'react';
import { KeyRound, Plug, RefreshCw, Trash2 } from 'lucide-react';
import { CHAT_COMPLETION_SOURCES, TEXTGEN_TYPES } from '@/lib/generation-api';
import { useConnectionStore, type MainApiType } from '@/stores/useConnectionStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';
import styles from './ApiConnectionsDrawer.module.css';

const MAIN_API_OPTIONS: Array<{ id: MainApiType; label: string }> = [
    { id: 'openai', label: 'Chat Completion' },
    { id: 'textgenerationwebui', label: 'Text Completion' },
    { id: 'kobold', label: 'KoboldAI Classic' },
    { id: 'novel', label: 'NovelAI' },
    { id: 'koboldhorde', label: 'AI Horde' },
];

const POST_PROCESSING_OPTIONS = [
    { id: '', label: 'None' },
    { id: 'merge', label: 'Merge consecutive roles' },
    { id: 'merge_tools', label: 'Merge consecutive roles (with tools)' },
    { id: 'semi', label: 'Semi-strict (alternating roles)' },
    { id: 'semi_tools', label: 'Semi-strict (with tools)' },
    { id: 'strict', label: 'Strict (alternating roles)' },
    { id: 'strict_tools', label: 'Strict (with tools)' },
    { id: 'single', label: 'Single user message' },
];

export function ApiConnectionsDrawer() {
    // Subscribe to rawSettings so store getters reflect live changes
    useSettingsStore((s) => s.rawSettings);
    const basicMode = useSettingsStore((s) => Boolean(s.powerUser.ui_basic_settings));
    const onlineStatus = useUiStore((s) => s.onlineStatus);

    const models = useConnectionStore((s) => s.models);
    const connecting = useConnectionStore((s) => s.connecting);
    const connectionError = useConnectionStore((s) => s.connectionError);
    const secrets = useConnectionStore((s) => s.secrets);
    const getMainApi = useConnectionStore((s) => s.getMainApi);
    const setMainApi = useConnectionStore((s) => s.setMainApi);
    const getOaiSettings = useConnectionStore((s) => s.getOaiSettings);
    const updateOaiSettings = useConnectionStore((s) => s.updateOaiSettings);
    const getActiveChatModel = useConnectionStore((s) => s.getActiveChatModel);
    const setActiveChatModel = useConnectionStore((s) => s.setActiveChatModel);
    const getTextGenSettings = useConnectionStore((s) => s.getTextGenSettings);
    const updateTextGenSettings = useConnectionStore((s) => s.updateTextGenSettings);
    const getActiveTextGenUrl = useConnectionStore((s) => s.getActiveTextGenUrl);
    const setActiveTextGenUrl = useConnectionStore((s) => s.setActiveTextGenUrl);
    const saveSecret = useConnectionStore((s) => s.saveSecret);
    const removeSecret = useConnectionStore((s) => s.removeSecret);
    const hasSecret = useConnectionStore((s) => s.hasSecret);
    const testConnection = useConnectionStore((s) => s.testConnection);

    const [apiKeyDraft, setApiKeyDraft] = useState('');
    const [savingKey, setSavingKey] = useState(false);

    const mainApi = getMainApi();
    const oai = getOaiSettings();
    const tg = getTextGenSettings();
    const activeChatModel = getActiveChatModel();
    const activeTextGenUrl = getActiveTextGenUrl();

    const activeChatSource =
        CHAT_COMPLETION_SOURCES.find((s) => s.id === oai.chat_completion_source) ?? CHAT_COMPLETION_SOURCES[0];
    const activeTextGenType = TEXTGEN_TYPES.find((t) => t.id === tg.type) ?? TEXTGEN_TYPES[0];

    const activeSecretKey =
        mainApi === 'openai'
            ? activeChatSource.secretKey
            : mainApi === 'textgenerationwebui'
                ? activeTextGenType.secretKey
                : mainApi === 'novel'
                    ? 'api_key_novel'
                    : mainApi === 'koboldhorde'
                        ? 'api_key_horde'
                        : '';

    // Reference secrets to keep badge reactive
    void secrets;
    const keyIsSaved = Boolean(activeSecretKey && hasSecret(activeSecretKey));
    const isConnected = onlineStatus !== 'no_connection';

    const handleSaveKey = async () => {
        if (!activeSecretKey || !apiKeyDraft.trim()) return;
        setSavingKey(true);
        const ok = await saveSecret(activeSecretKey, apiKeyDraft.trim());
        setSavingKey(false);
        if (ok) setApiKeyDraft('');
    };

    const handleRemoveKey = async () => {
        if (!activeSecretKey) return;
        setSavingKey(true);
        await removeSecret(activeSecretKey);
        setSavingKey(false);
    };

    return (
        <div className={styles.root}>
            <div className={styles.statusCard} role="status">
                <div className={styles.statusInfo}>
                    <span
                        className={`${styles.statusDot} ${isConnected ? styles.statusDotOnline : connectionError ? styles.statusDotError : ''}`}
                        aria-hidden="true"
                    />
                    <div className={styles.statusTextWrap}>
                        <span className={styles.statusTitle}>
                            {isConnected ? 'Connected' : 'Not connected'}
                        </span>
                        <span className={styles.statusSub}>
                            {isConnected ? onlineStatus : 'Select an API and connect'}
                        </span>
                    </div>
                </div>

                <button
                    id="api_button_openai"
                    type="button"
                    className={styles.primaryBtn}
                    disabled={connecting}
                    onClick={() => void testConnection()}
                >
                    {connecting ? (
                        <RefreshCw size={14} className={styles.spin} aria-hidden="true" />
                    ) : (
                        <Plug size={14} aria-hidden="true" />
                    )}
                    {connecting ? 'Connecting...' : 'Connect'}
                </button>
            </div>

            {connectionError && (
                <div className={styles.errorBox} role="alert">
                    {connectionError}
                </div>
            )}

            <section className={styles.section}>
                <label className={styles.field}>
                    <span className={styles.label}>API</span>
                    <select
                        id="main_api"
                        className={styles.select}
                        value={mainApi}
                        onChange={(e) => setMainApi(e.target.value as MainApiType)}
                    >
                        {MAIN_API_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                                {opt.label}
                            </option>
                        ))}
                    </select>
                </label>

                {mainApi === 'openai' && (
                    <>
                        <label className={styles.field}>
                            <span className={styles.label}>Chat Completion Source</span>
                            <select
                                id="chat_completion_source"
                                className={styles.select}
                                value={oai.chat_completion_source}
                                onChange={(e) => {
                                    updateOaiSettings({ chat_completion_source: e.target.value });
                                    setApiKeyDraft('');
                                }}
                            >
                                {CHAT_COMPLETION_SOURCES.map((src) => (
                                    <option key={src.id} value={src.id}>
                                        {src.label}
                                    </option>
                                ))}
                            </select>
                        </label>

                        {oai.chat_completion_source === 'custom' && (
                            <label className={styles.field}>
                                <span className={styles.label}>Custom Endpoint (Server URL)</span>
                                <input
                                    id="custom_api_url_text"
                                    type="url"
                                    className={styles.input}
                                    placeholder="http://127.0.0.1:5000/v1"
                                    value={oai.custom_url ?? ''}
                                    onChange={(e) => updateOaiSettings({ custom_url: e.target.value })}
                                />
                            </label>
                        )}

                        <div className={styles.field}>
                            <span className={styles.label}>Model</span>
                            {models.length > 0 && (
                                <select
                                    id="model_select_live"
                                    className={styles.select}
                                    value={models.some((m) => m.id === activeChatModel) ? activeChatModel : ''}
                                    onChange={(e) => {
                                        if (e.target.value) setActiveChatModel(e.target.value);
                                    }}
                                    aria-label="Available models"
                                >
                                    <option value="">Select a loaded model ({models.length})</option>
                                    {models.map((m) => (
                                        <option key={m.id} value={m.id}>
                                            {m.label}
                                        </option>
                                    ))}
                                </select>
                            )}
                            <input
                                id="custom_model_id"
                                type="text"
                                className={styles.input}
                                placeholder="Model ID (e.g. gpt-4o)"
                                value={activeChatModel}
                                onChange={(e) => setActiveChatModel(e.target.value)}
                            />
                        </div>
                    </>
                )}

                {mainApi === 'textgenerationwebui' && (
                    <>
                        <label className={styles.field}>
                            <span className={styles.label}>API Type</span>
                            <select
                                id="textgen_type"
                                className={styles.select}
                                value={tg.type}
                                onChange={(e) => {
                                    updateTextGenSettings({ type: e.target.value });
                                    setApiKeyDraft('');
                                }}
                            >
                                {TEXTGEN_TYPES.map((t) => (
                                    <option key={t.id} value={t.id}>
                                        {t.label}
                                    </option>
                                ))}
                            </select>
                        </label>

                        <label className={styles.field}>
                            <span className={styles.label}>Server URL</span>
                            <input
                                id="textgenerationwebui_api_url_text"
                                type="url"
                                className={styles.input}
                                placeholder={activeTextGenType.defaultUrl}
                                value={activeTextGenUrl}
                                onChange={(e) => setActiveTextGenUrl(e.target.value)}
                            />
                        </label>
                    </>
                )}

                {(mainApi === 'kobold' || mainApi === 'novel' || mainApi === 'koboldhorde') && (
                    <p className={styles.hint}>
                        Configure credentials below. Direct generation for {MAIN_API_OPTIONS.find((o) => o.id === mainApi)?.label}{' '}
                        uses the SillyTavern Express backend.
                    </p>
                )}
            </section>

            {activeSecretKey && (
                <section className={styles.section}>
                    <div className={styles.fieldHeader}>
                        <span className={styles.sectionHeading}>API Key</span>
                        <span className={keyIsSaved ? styles.badgeSaved : styles.badgeUnset}>
                            {keyIsSaved ? 'Saved' : 'Not set'}
                        </span>
                    </div>

                    <div className={styles.inlineRow}>
                        <input
                            id={`secret_${activeSecretKey}`}
                            type="password"
                            autoComplete="off"
                            className={styles.input}
                            placeholder={keyIsSaved ? 'Enter new key to replace' : 'Paste API key'}
                            value={apiKeyDraft}
                            onChange={(e) => setApiKeyDraft(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleSaveKey();
                                }
                            }}
                        />
                        <button
                            type="button"
                            className={styles.secondaryBtn}
                            disabled={savingKey || !apiKeyDraft.trim()}
                            onClick={() => void handleSaveKey()}
                            title="Save API key to server"
                        >
                            <KeyRound size={14} aria-hidden="true" />
                            Save
                        </button>
                        {keyIsSaved && (
                            <button
                                type="button"
                                className={styles.dangerBtn}
                                disabled={savingKey}
                                onClick={() => void handleRemoveKey()}
                                title="Delete saved API key"
                                aria-label="Delete saved API key"
                            >
                                <Trash2 size={14} aria-hidden="true" />
                            </button>
                        )}
                    </div>
                </section>
            )}

            {mainApi === 'openai' && !basicMode && (
                <section className={styles.section}>
                    <h3 className={styles.sectionHeading}>Advanced</h3>

                    <label className={styles.field}>
                        <span className={styles.label}>Prompt Post-Processing</span>
                        <select
                            id="custom_prompt_post_processing"
                            className={styles.select}
                            value={oai.custom_prompt_post_processing ?? ''}
                            onChange={(e) =>
                                updateOaiSettings({ custom_prompt_post_processing: e.target.value })
                            }
                        >
                            {POST_PROCESSING_OPTIONS.map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                    {opt.label}
                                </option>
                            ))}
                        </select>
                    </label>

                    {oai.chat_completion_source !== 'custom' && (
                        <>
                            <label className={styles.field}>
                                <span className={styles.label}>Reverse Proxy URL</span>
                                <input
                                    type="url"
                                    className={styles.input}
                                    placeholder="Optional proxy base URL"
                                    value={oai.reverse_proxy ?? ''}
                                    onChange={(e) => updateOaiSettings({ reverse_proxy: e.target.value })}
                                />
                            </label>
                            <label className={styles.field}>
                                <span className={styles.label}>Proxy Password</span>
                                <input
                                    type="password"
                                    autoComplete="off"
                                    className={styles.input}
                                    value={oai.proxy_password ?? ''}
                                    onChange={(e) => updateOaiSettings({ proxy_password: e.target.value })}
                                />
                            </label>
                        </>
                    )}

                    {oai.chat_completion_source === 'custom' && (
                        <details className={styles.details}>
                            <summary className={styles.detailsSummary}>Additional Parameters</summary>
                            <div className={styles.detailsBody}>
                                <label className={styles.field}>
                                    <span className={styles.label}>Include Body Parameters</span>
                                    <textarea
                                        id="custom_include_body"
                                        className={styles.textarea}
                                        rows={3}
                                        placeholder="stream_options: { include_usage: true }"
                                        value={oai.custom_include_body ?? ''}
                                        onChange={(e) =>
                                            updateOaiSettings({ custom_include_body: e.target.value })
                                        }
                                    />
                                </label>
                                <label className={styles.field}>
                                    <span className={styles.label}>Exclude Body Parameters</span>
                                    <textarea
                                        id="custom_exclude_body"
                                        className={styles.textarea}
                                        rows={2}
                                        placeholder="presence_penalty, frequency_penalty"
                                        value={oai.custom_exclude_body ?? ''}
                                        onChange={(e) =>
                                            updateOaiSettings({ custom_exclude_body: e.target.value })
                                        }
                                    />
                                </label>
                                <label className={styles.field}>
                                    <span className={styles.label}>Include Headers</span>
                                    <textarea
                                        id="custom_include_headers"
                                        className={styles.textarea}
                                        rows={2}
                                        placeholder="X-Title: SillyTavern"
                                        value={oai.custom_include_headers ?? ''}
                                        onChange={(e) =>
                                            updateOaiSettings({ custom_include_headers: e.target.value })
                                        }
                                    />
                                </label>
                            </div>
                        </details>
                    )}
                </section>
            )}
        </div>
    );
}
