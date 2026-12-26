'use client';

import { useEffect, useMemo, useState } from 'react';
import {
    BookMarked,
    ChevronDown,
    ChevronRight,
    Database,
    Download,
    Eye,
    FileText,
    Gauge,
    Hash,
    Image as ImageIcon,
    Languages,
    Paperclip,
    Play,
    Plug,
    Plus,
    RefreshCw,
    Regex,
    Save,
    Search,
    Smile,
    Sparkles,
    Square,
    Trash2,
    Upload,
    Volume2,
    Zap,
} from 'lucide-react';
import {
    applyConnectionProfile,
    createConnectionProfile,
    deleteConnectionProfile,
    updateConnectionProfile,
    type ConnectionProfile,
} from '@/lib/extensions/connection-profiles';
import {
    DEFAULT_CAPTION_SETTINGS,
    DEFAULT_EXPRESSIONS_SETTINGS,
    DEFAULT_SD_SETTINGS,
    DEFAULT_TRANSLATE_SETTINGS,
    DEFAULT_TTS_SETTINGS,
    SD_SOURCES,
    TRANSLATE_PROVIDERS,
    TTS_PROVIDERS,
    captionImageFile,
    deleteGalleryImage,
    fetchAvailableAssets,
    fetchSdModels,
    generateImagePrompt,
    listGalleryImages,
    pingSdServer,
    speakText,
    stopTtsPlayback,
    translateText,
    updateAttachmentsSettings,
    updateCaptionSettings,
    updateExpressionsSettings,
    updateSdSettings,
    updateTranslateSettings,
    updateTtsSettings,
    uploadGalleryImage,
    useExpressionsStore,
    type AttachmentsSettings,
    type CaptionSettings,
    type ExpressionsSettings,
    type OfficialAssetItem,
    type SdSettings,
    type TranslateSettings,
    type TtsSettings,
} from '@/lib/extensions/media-extensions';
import {
    DEFAULT_MEMORY_SETTINGS,
    DEFAULT_VECTORS_SETTINGS,
    TOKENIZER_OPTIONS,
    countTokensOnServer,
    indexCurrentChatVectors,
    purgeAllVectors,
    purgeChatVectors,
    setChatSummary,
    summarizeActiveChat,
    updateMemorySettings,
    updateVectorsSettings,
    type MemorySettings,
    type TokenCountResult,
    type VectorsSettings,
} from '@/lib/extensions/memory-vectors';
import { useQuickReplyStore, type QuickReplyConfig } from '@/lib/extensions/quick-replies';
import {
    addGlobalRegexScript,
    deleteGlobalRegexScript,
    regex_placement,
    runSingleRegexScript,
    substitute_find_regex,
    updateGlobalRegexScript,
    type RegexScript,
} from '@/lib/extensions/regex-engine';
import { usePromptCacheStore } from '@/lib/prompt-cache-optimizer';
import { useCharacterStore } from '@/stores/useCharacterStore';
import { useChatStore } from '@/stores/useChatStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';
import { ThirdPartyExtensionsSection } from './ThirdPartyExtensionsSection';
import styles from './ExtensionsDrawer.module.css';

type SectionId =
    | 'connection-profiles'
    | 'quick-replies'
    | 'regex'
    | 'memory'
    | 'vectors'
    | 'token-counter'
    | 'tts'
    | 'sd'
    | 'expressions'
    | 'gallery'
    | 'translate'
    | 'caption'
    | 'attachments'
    | 'assets';

const PLACEMENT_OPTIONS: Array<{ id: number; label: string }> = [
    { id: regex_placement.USER_INPUT, label: 'User input' },
    { id: regex_placement.AI_OUTPUT, label: 'AI output' },
    { id: regex_placement.SLASH_COMMAND, label: 'Slash commands' },
    { id: regex_placement.WORLD_INFO, label: 'World Info' },
    { id: regex_placement.REASONING, label: 'Reasoning' },
];

const VECTOR_SOURCES = [
    'transformers',
    'openai',
    'ollama',
    'cohere',
    'togetherai',
    'vllm',
    'llamacpp',
    'mistral',
    'makersuite',
    'vertexai',
    'openrouter',
];

const EXPRESSION_PRESETS = ['neutral', 'joy', 'anger', 'sadness', 'surprise', 'fear', 'love', 'amusement'];

export function ExtensionsDrawer() {
    const extensionSettings = useSettingsStore((s) => s.extensionSettings);
    const pushToast = useUiStore((s) => s.pushToast);
    const showInput = useUiStore((s) => s.showInput);
    const showConfirm = useUiStore((s) => s.showConfirm);
    const onlineStatus = useUiStore((s) => s.onlineStatus);

    const chatMode = useChatStore((s) => s.mode);
    const chatMessages = useChatStore((s) => s.messages);
    const chatMetadata = useChatStore((s) => s.metadata);
    const characterAvatar = useChatStore((s) => s.characterAvatar);
    const characters = useCharacterStore((s) => s.characters);

    const qrSets = useQuickReplyStore((s) => s.sets);
    const activeQrSet = useQuickReplyStore((s) => s.activeEditorSet);
    const setActiveQrSet = useQuickReplyStore((s) => s.setActiveEditorSet);
    const updateQrConfig = useQuickReplyStore((s) => s.updateConfig);
    const toggleQrSetVisible = useQuickReplyStore((s) => s.toggleSetVisible);
    const createQrSet = useQuickReplyStore((s) => s.createSet);
    const deleteQrSet = useQuickReplyStore((s) => s.deleteSet);
    const addQuickReply = useQuickReplyStore((s) => s.addQuickReply);
    const updateQuickReply = useQuickReplyStore((s) => s.updateQuickReply);
    const deleteQuickReply = useQuickReplyStore((s) => s.deleteQuickReply);
    const executeQuickReply = useQuickReplyStore((s) => s.executeQuickReply);

    const sprites = useExpressionsStore((s) => s.sprites);
    const activeSpriteLabel = useExpressionsStore((s) => s.activeLabel);
    const loadSpritesForCharacter = useExpressionsStore((s) => s.loadSpritesForCharacter);
    const setActiveExpression = useExpressionsStore((s) => s.setActiveExpression);
    const uploadSprite = useExpressionsStore((s) => s.uploadSprite);
    const deleteSprite = useExpressionsStore((s) => s.deleteSprite);

    const openPromptCache = usePromptCacheStore((s) => s.setDashboardOpen);

    const [filterQuery, setFilterQuery] = useState('');
    const [openSections, setOpenSections] = useState<Record<SectionId, boolean>>({
        'connection-profiles': true,
        'quick-replies': false,
        regex: false,
        memory: false,
        vectors: false,
        'token-counter': false,
        tts: false,
        sd: false,
        expressions: false,
        gallery: false,
        translate: false,
        caption: false,
        attachments: false,
        assets: false,
    });

    // Quick Replies local state
    const [newQrLabel, setNewQrLabel] = useState('');
    const [newQrMessage, setNewQrMessage] = useState('');

    // Regex local state
    const [expandedRegexId, setExpandedRegexId] = useState<string | null>(null);
    const [regexTestInput, setRegexTestInput] = useState('Hello world from Seraphina!');

    // Memory local state
    const [summaryOverride, setSummaryOverride] = useState<string | null>(null);
    const [summarizing, setSummarizing] = useState(false);

    // Vectors local state
    const [indexingVectors, setIndexingVectors] = useState(false);

    // Token counter local state
    const [tokenizerId, setTokenizerId] = useState<string>('openai');
    const [tokenText, setTokenText] = useState('The quick brown fox jumps over the lazy dog.');
    const [tokenResult, setTokenResult] = useState<TokenCountResult | null>(null);
    const [countingTokens, setCountingTokens] = useState(false);

    // TTS local state
    const [ttsSample, setTtsSample] = useState('Hello from SillyTavern.');

    // SD local state
    const [sdModels, setSdModels] = useState<string[]>([]);
    const [sdQuickPrompt, setSdQuickPrompt] = useState('');
    const [sdGenerating, setSdGenerating] = useState(false);

    // Expressions local state
    const [spriteLabelDraft, setSpriteLabelDraft] = useState('neutral');

    // Gallery local state
    const [galleryFolderOverride, setGalleryFolderOverride] = useState<string | null>(null);
    const [galleryImages, setGalleryImages] = useState<string[]>([]);
    const [loadingGallery, setLoadingGallery] = useState(false);

    // Translate local state
    const [translateSample, setTranslateSample] = useState('');
    const [translateResult, setTranslateResult] = useState('');
    const [translating, setTranslating] = useState(false);

    // Caption local state
    const [captionResult, setCaptionResult] = useState('');
    const [captioning, setCaptioning] = useState(false);

    // Assets local state
    const [assets, setAssets] = useState<OfficialAssetItem[]>([]);
    const [loadingAssets, setLoadingAssets] = useState(false);

    const activeCharacter = useMemo(
        () => (characterAvatar ? characters.find((c) => c.avatar === characterAvatar) ?? null : null),
        [characterAvatar, characters],
    );

    // Stable derived extension settings (never allocate inside Zustand selectors)
    const connManager = useMemo(() => {
        const raw = extensionSettings.connectionManager as
            | { selectedProfile?: string | null; profiles?: ConnectionProfile[] }
            | undefined;
        return {
            selectedProfile: typeof raw?.selectedProfile === 'string' ? raw.selectedProfile : null,
            profiles: Array.isArray(raw?.profiles) ? raw.profiles : [],
        };
    }, [extensionSettings.connectionManager]);

    const qrConfig = useMemo<QuickReplyConfig>(() => {
        const saved = (extensionSettings.quickReplyV2 && typeof extensionSettings.quickReplyV2 === 'object'
            ? extensionSettings.quickReplyV2
            : {}) as Partial<QuickReplyConfig>;
        return {
            isEnabled: saved.isEnabled !== false,
            isCombined: Boolean(saved.isCombined),
            showPopoutButton: Boolean(saved.showPopoutButton),
            config: {
                setList: Array.isArray(saved.config?.setList) ? saved.config.setList : [],
            },
        };
    }, [extensionSettings.quickReplyV2]);

    const regexScripts = useMemo<RegexScript[]>(() => {
        const raw = extensionSettings.regex;
        if (!Array.isArray(raw)) return [];
        return raw.filter((item): item is RegexScript => Boolean(item && typeof item === 'object'));
    }, [extensionSettings.regex]);

    const memoryCfg = useMemo<MemorySettings>(() => {
        const saved = (extensionSettings.memory && typeof extensionSettings.memory === 'object'
            ? extensionSettings.memory
            : {}) as Partial<MemorySettings>;
        return { ...DEFAULT_MEMORY_SETTINGS, ...saved };
    }, [extensionSettings.memory]);

    const vectorsCfg = useMemo<VectorsSettings>(() => {
        const saved = (extensionSettings.vectors && typeof extensionSettings.vectors === 'object'
            ? extensionSettings.vectors
            : {}) as Partial<VectorsSettings>;
        return { ...DEFAULT_VECTORS_SETTINGS, ...saved };
    }, [extensionSettings.vectors]);

    const ttsCfg = useMemo<TtsSettings>(() => {
        const saved = (extensionSettings.tts && typeof extensionSettings.tts === 'object'
            ? extensionSettings.tts
            : {}) as Partial<TtsSettings>;
        return { ...DEFAULT_TTS_SETTINGS, ...saved };
    }, [extensionSettings.tts]);

    const sdCfg = useMemo<SdSettings>(() => {
        const saved = (extensionSettings.sd && typeof extensionSettings.sd === 'object'
            ? extensionSettings.sd
            : {}) as Partial<SdSettings>;
        return { ...DEFAULT_SD_SETTINGS, ...saved };
    }, [extensionSettings.sd]);

    const exprCfg = useMemo<ExpressionsSettings>(() => {
        const saved = (extensionSettings.expressions && typeof extensionSettings.expressions === 'object'
            ? extensionSettings.expressions
            : {}) as Partial<ExpressionsSettings>;
        return { ...DEFAULT_EXPRESSIONS_SETTINGS, ...saved };
    }, [extensionSettings.expressions]);

    const translateCfg = useMemo<TranslateSettings>(() => {
        const saved = (extensionSettings.translate && typeof extensionSettings.translate === 'object'
            ? extensionSettings.translate
            : {}) as Partial<TranslateSettings>;
        return { ...DEFAULT_TRANSLATE_SETTINGS, ...saved };
    }, [extensionSettings.translate]);

    const captionCfg = useMemo<CaptionSettings>(() => {
        const saved = (extensionSettings.caption && typeof extensionSettings.caption === 'object'
            ? extensionSettings.caption
            : {}) as Partial<CaptionSettings>;
        return { ...DEFAULT_CAPTION_SETTINGS, ...saved };
    }, [extensionSettings.caption]);

    const attachmentsCfg = useMemo<AttachmentsSettings>(() => {
        const saved = (extensionSettings.attachments && typeof extensionSettings.attachments === 'object'
            ? extensionSettings.attachments
            : {}) as Partial<AttachmentsSettings>;
        return {
            enabled: saved.enabled !== false,
            maxChunkChars: typeof saved.maxChunkChars === 'number' ? saved.maxChunkChars : 8000,
            includeInPrompt: saved.includeInPrompt !== false,
        };
    }, [extensionSettings.attachments]);

    const currentChatSummary = useMemo(() => {
        const mem = chatMetadata.memory as { summary?: string } | undefined;
        return typeof mem?.summary === 'string' ? mem.summary : '';
    }, [chatMetadata.memory]);

    const summaryValue = summaryOverride ?? currentChatSummary;
    const effectiveGalleryFolder = galleryFolderOverride ?? activeCharacter?.name ?? '';

    useEffect(() => {
        if (openSections.expressions && activeCharacter?.name) {
            void loadSpritesForCharacter(activeCharacter.name);
        }
    }, [openSections.expressions, activeCharacter?.name, loadSpritesForCharacter]);

    const refreshGallery = async (folderName: string) => {
        setLoadingGallery(true);
        try {
            const list = await listGalleryImages(folderName);
            setGalleryImages(list);
        } catch {
            setGalleryImages([]);
        } finally {
            setLoadingGallery(false);
        }
    };

    const selectedProfileObj = useMemo(
        () => connManager.profiles.find((p) => p.id === connManager.selectedProfile) ?? null,
        [connManager.profiles, connManager.selectedProfile],
    );

    const activeQrSetObj = useMemo(
        () => qrSets.find((s) => s.name === activeQrSet) ?? qrSets[0] ?? null,
        [qrSets, activeQrSet],
    );

    const regexTestOutput = useMemo(() => {
        let out = regexTestInput;
        for (const script of regexScripts) {
            if (!script.disabled && script.findRegex) {
                out = runSingleRegexScript(script, out);
            }
        }
        return out;
    }, [regexScripts, regexTestInput]);

    const toggleSection = (id: SectionId) => {
        const nextOpen = !openSections[id];
        setOpenSections((prev) => ({ ...prev, [id]: nextOpen }));
        if (id === 'gallery' && nextOpen) {
            void refreshGallery(effectiveGalleryFolder);
        }
    };

    const matchesFilter = (title: string, keywords: string): boolean => {
        const q = filterQuery.trim().toLowerCase();
        if (!q) return true;
        return title.toLowerCase().includes(q) || keywords.toLowerCase().includes(q);
    };

    const handleSaveNewProfile = async () => {
        const name = await showInput({
            title: 'Save Connection Profile',
            message: 'Profile name',
            defaultValue: 'My Profile',
            okText: 'Save',
        });
        if (name?.trim()) {
            createConnectionProfile(name.trim());
        }
    };

    const handleCreateQrSet = async () => {
        const name = await showInput({
            title: 'Create Quick Reply Set',
            message: 'Set name',
            defaultValue: 'Default',
            okText: 'Create',
        });
        if (name?.trim()) {
            await createQrSet(name.trim());
        }
    };

    const handleAddQrItem = async () => {
        let targetSet = activeQrSetObj?.name ?? null;
        if (!targetSet) {
            const ok = await createQrSet('Default');
            if (!ok) return;
            targetSet = 'Default';
        }
        if (!newQrLabel.trim() || !newQrMessage.trim()) {
            pushToast('warning', 'Enter both a button label and message/command.', 'Quick Replies');
            return;
        }
        await addQuickReply(targetSet, newQrLabel.trim(), newQrMessage.trim());
        setNewQrLabel('');
        setNewQrMessage('');
    };

    const handleAddRegex = () => {
        const created = addGlobalRegexScript({
            scriptName: `Regex Rule ${regexScripts.length + 1}`,
            placement: [regex_placement.AI_OUTPUT],
        });
        setExpandedRegexId(created.id);
    };

    const handleCountText = async (textOverride?: string) => {
        const target = textOverride ?? tokenText;
        setCountingTokens(true);
        try {
            const res = await countTokensOnServer(target, tokenizerId);
            setTokenResult(res);
        } finally {
            setCountingTokens(false);
        }
    };

    const handleCountActiveChat = async () => {
        const combined = chatMessages
            .filter((m) => !m.is_system)
            .map((m) => `${m.name}: ${m.mes ?? ''}`)
            .join('\n');
        setTokenText(combined);
        await handleCountText(combined);
    };

    const handleUploadSprite = () => {
        if (!activeCharacter?.name) {
            pushToast('warning', 'Open a character chat first to upload sprites.', 'Expressions');
            return;
        }
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.onchange = () => {
            const file = input.files?.[0];
            if (file) {
                void uploadSprite(activeCharacter.name, spriteLabelDraft.trim() || 'neutral', file);
            }
        };
        input.click();
    };

    const handleUploadGallery = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) return;
            try {
                const folder = effectiveGalleryFolder.trim() || 'gallery';
                const uploaded = await uploadGalleryImage(folder, file);
                if (uploaded) {
                    pushToast('success', 'Uploaded image to gallery.', 'Gallery');
                    await refreshGallery(folder);
                }
            } catch (error) {
                pushToast('error', error instanceof Error ? error.message : String(error), 'Gallery');
            }
        };
        input.click();
    };

    const handleCaptionUpload = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) return;
            setCaptioning(true);
            try {
                const caption = await captionImageFile(file);
                setCaptionResult(caption || '(empty caption)');
            } catch (error) {
                pushToast('error', error instanceof Error ? error.message : String(error), 'Caption');
            } finally {
                setCaptioning(false);
            }
        };
        input.click();
    };

    const isConnected = onlineStatus !== 'no_connection';

    return (
        <div className={styles.root} id="extensions_settings_root">
            <div className={styles.topBar}>
                <div className={styles.searchWrap}>
                    <Search size={14} aria-hidden="true" />
                    <input
                        type="search"
                        className={styles.searchInput}
                        placeholder="Filter extensions..."
                        value={filterQuery}
                        onChange={(e) => setFilterQuery(e.target.value)}
                        aria-label="Filter extensions"
                    />
                </div>
            </div>

            <button
                type="button"
                className={styles.cacheBanner}
                onClick={() => openPromptCache(true)}
            >
                <span className={styles.cacheBannerLeft}>
                    <Gauge size={15} aria-hidden="true" />
                    Prompt Cache Optimizer
                </span>
                <span className={styles.cacheBannerMeta}>Open dashboard</span>
            </button>

            <div className={styles.accordionList}>
                <ThirdPartyExtensionsSection filterQuery={filterQuery} />

                {/* #3 Connection Profiles */}
                {matchesFilter('Connection Profiles', 'connection manager api preset profile') && (
                    <section className={styles.card}>
                        <button
                            type="button"
                            className={styles.cardHeader}
                            onClick={() => toggleSection('connection-profiles')}
                            aria-expanded={openSections['connection-profiles']}
                        >
                            <span className={styles.cardTitleGroup}>
                                <Plug size={15} aria-hidden="true" />
                                <span className={styles.cardTitle}>Connection Profiles</span>
                                <span className={styles.badge}>{connManager.profiles.length}</span>
                            </span>
                            {openSections['connection-profiles'] ? (
                                <ChevronDown size={15} aria-hidden="true" />
                            ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                            )}
                        </button>

                        {openSections['connection-profiles'] && (
                            <div className={styles.cardBody}>
                                <label className={styles.field}>
                                    <span className={styles.label}>Active profile</span>
                                    <select
                                        className={styles.select}
                                        value={connManager.selectedProfile ?? ''}
                                        onChange={(e) => void applyConnectionProfile(e.target.value || null, false)}
                                    >
                                        <option value="">None selected</option>
                                        {connManager.profiles.map((p) => (
                                            <option key={p.id} value={p.id}>
                                                {p.name} ({p.mode.toUpperCase()} · {p.api})
                                            </option>
                                        ))}
                                    </select>
                                </label>

                                {selectedProfileObj && (
                                    <p className={styles.metaText}>
                                        API: <strong>{selectedProfileObj.api}</strong>
                                        {selectedProfileObj.model ? ` · Model: ${selectedProfileObj.model}` : ''}
                                        {selectedProfileObj.preset ? ` · Preset: ${selectedProfileObj.preset}` : ''}
                                    </p>
                                )}

                                <div className={styles.actionRow}>
                                    <button
                                        type="button"
                                        className={styles.primaryBtn}
                                        onClick={() => void handleSaveNewProfile()}
                                    >
                                        <Plus size={13} aria-hidden="true" />
                                        Save current
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.secondaryBtn}
                                        disabled={!selectedProfileObj}
                                        onClick={() => {
                                            if (selectedProfileObj) updateConnectionProfile(selectedProfileObj.id);
                                        }}
                                    >
                                        <Save size={13} aria-hidden="true" />
                                        Update
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.secondaryBtn}
                                        disabled={!selectedProfileObj}
                                        onClick={() => {
                                            if (selectedProfileObj) void applyConnectionProfile(selectedProfileObj.id, true);
                                        }}
                                    >
                                        <RefreshCw size={13} aria-hidden="true" />
                                        Apply &amp; connect
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.dangerBtn}
                                        disabled={!selectedProfileObj}
                                        onClick={() => {
                                            if (selectedProfileObj) deleteConnectionProfile(selectedProfileObj.id);
                                        }}
                                    >
                                        <Trash2 size={13} aria-hidden="true" />
                                        Delete
                                    </button>
                                </div>
                            </div>
                        )}
                    </section>
                )}

                {/* #2 Quick Replies */}
                {matchesFilter('Quick Replies', 'qr shortcuts buttons slash bar') && (
                    <section className={styles.card}>
                        <button
                            type="button"
                            className={styles.cardHeader}
                            onClick={() => toggleSection('quick-replies')}
                            aria-expanded={openSections['quick-replies']}
                        >
                            <span className={styles.cardTitleGroup}>
                                <Zap size={15} aria-hidden="true" />
                                <span className={styles.cardTitle}>Quick Replies</span>
                                <span className={`${styles.badge} ${qrConfig.isEnabled ? styles.badgeOn : ''}`}>
                                    {qrConfig.isEnabled ? 'On' : 'Off'}
                                </span>
                            </span>
                            {openSections['quick-replies'] ? (
                                <ChevronDown size={15} aria-hidden="true" />
                            ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                            )}
                        </button>

                        {openSections['quick-replies'] && (
                            <div className={styles.cardBody}>
                                <label className={styles.checkboxRow}>
                                    <input
                                        type="checkbox"
                                        checked={qrConfig.isEnabled}
                                        onChange={(e) => updateQrConfig({ isEnabled: e.target.checked })}
                                    />
                                    <span>Enable Quick Replies bar above chat input</span>
                                </label>

                                {qrSets.length > 0 && (
                                    <div className={styles.field}>
                                        <span className={styles.label}>Visible sets in chat bar</span>
                                        <div className={styles.chipRow}>
                                            {qrSets.map((s) => {
                                                const visible = qrConfig.config.setList.some(
                                                    (entry) => entry.set === s.name && entry.isVisible,
                                                );
                                                return (
                                                    <button
                                                        key={s.name}
                                                        type="button"
                                                        className={`${styles.chip} ${visible ? styles.chipActive : ''}`}
                                                        onClick={() => toggleQrSetVisible(s.name)}
                                                        aria-pressed={visible}
                                                    >
                                                        {s.name} ({s.qrList.length})
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}

                                <div className={styles.actionRow}>
                                    <select
                                        className={styles.select}
                                        style={{ flex: 1 }}
                                        value={activeQrSetObj?.name ?? ''}
                                        onChange={(e) => setActiveQrSet(e.target.value || null)}
                                        aria-label="Edit Quick Reply set"
                                    >
                                        {qrSets.length === 0 && <option value="">No sets yet</option>}
                                        {qrSets.map((s) => (
                                            <option key={s.name} value={s.name}>
                                                {s.name}
                                            </option>
                                        ))}
                                    </select>
                                    <button
                                        type="button"
                                        className={styles.secondaryBtn}
                                        onClick={() => void handleCreateQrSet()}
                                    >
                                        <Plus size={13} aria-hidden="true" />
                                        New set
                                    </button>
                                    {activeQrSetObj && (
                                        <button
                                            type="button"
                                            className={styles.dangerIconBtn}
                                            title="Delete set"
                                            aria-label="Delete set"
                                            onClick={async () => {
                                                const ok = await showConfirm({
                                                    title: 'Delete Quick Reply Set',
                                                    message: `Delete set "${activeQrSetObj.name}"?`,
                                                    okText: 'Delete',
                                                    danger: true,
                                                });
                                                if (ok) await deleteQrSet(activeQrSetObj.name);
                                            }}
                                        >
                                            <Trash2 size={13} aria-hidden="true" />
                                        </button>
                                    )}
                                </div>

                                <div className={styles.row2}>
                                    <input
                                        type="text"
                                        className={styles.input}
                                        placeholder="Button label (e.g. Wave)"
                                        value={newQrLabel}
                                        onChange={(e) => setNewQrLabel(e.target.value)}
                                    />
                                    <input
                                        type="text"
                                        className={styles.input}
                                        placeholder="Message or /slash command"
                                        value={newQrMessage}
                                        onChange={(e) => setNewQrMessage(e.target.value)}
                                    />
                                </div>

                                <button
                                    type="button"
                                    className={styles.primaryBtn}
                                    onClick={() => void handleAddQrItem()}
                                >
                                    <Plus size={13} aria-hidden="true" />
                                    Add Quick Reply
                                </button>

                                {activeQrSetObj && activeQrSetObj.qrList.length > 0 && (
                                    <div className={styles.list}>
                                        {activeQrSetObj.qrList.map((item) => (
                                            <div key={item.id} className={styles.listItem}>
                                                <div className={styles.listItemHeader}>
                                                    <span className={styles.listItemTitle}>
                                                        <strong className={styles.truncate}>{item.label}</strong>
                                                    </span>
                                                    <div className={styles.actionRow}>
                                                        <button
                                                            type="button"
                                                            className={styles.iconBtn}
                                                            title="Run Quick Reply"
                                                            aria-label={`Run ${item.label}`}
                                                            onClick={() => void executeQuickReply(item)}
                                                        >
                                                            <Play size={12} aria-hidden="true" />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className={styles.dangerIconBtn}
                                                            title="Delete Quick Reply"
                                                            aria-label={`Delete ${item.label}`}
                                                            onClick={() => void deleteQuickReply(activeQrSetObj.name, item.id)}
                                                        >
                                                            <Trash2 size={12} aria-hidden="true" />
                                                        </button>
                                                    </div>
                                                </div>
                                                <input
                                                    type="text"
                                                    className={`${styles.input} ${styles.mono}`}
                                                    value={item.message}
                                                    onChange={(e) =>
                                                        void updateQuickReply(activeQrSetObj.name, item.id, {
                                                            message: e.target.value,
                                                        })
                                                    }
                                                    aria-label={`Command for ${item.label}`}
                                                />
                                                <label className={styles.checkboxRow}>
                                                    <input
                                                        type="checkbox"
                                                        checked={Boolean(item.preventAutoExecute)}
                                                        onChange={(e) =>
                                                            void updateQuickReply(activeQrSetObj.name, item.id, {
                                                                preventAutoExecute: e.target.checked,
                                                            })
                                                        }
                                                    />
                                                    <span>Insert into input box instead of sending</span>
                                                </label>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </section>
                )}

                {/* #1 Regex */}
                {matchesFilter('Regex', 'regular expressions replace markdown prompt filter') && (
                    <section className={styles.card}>
                        <button
                            type="button"
                            className={styles.cardHeader}
                            onClick={() => toggleSection('regex')}
                            aria-expanded={openSections.regex}
                        >
                            <span className={styles.cardTitleGroup}>
                                <Regex size={15} aria-hidden="true" />
                                <span className={styles.cardTitle}>Regex</span>
                                <span className={styles.badge}>{regexScripts.length}</span>
                            </span>
                            {openSections.regex ? (
                                <ChevronDown size={15} aria-hidden="true" />
                            ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                            )}
                        </button>

                        {openSections.regex && (
                            <div className={styles.cardBody}>
                                <div className={styles.actionRow}>
                                    <button type="button" className={styles.primaryBtn} onClick={handleAddRegex}>
                                        <Plus size={13} aria-hidden="true" />
                                        Add regex script
                                    </button>
                                </div>

                                {regexScripts.length === 0 ? (
                                    <p className={styles.metaText}>
                                        No global regex scripts configured. Rules transform chat display or outgoing prompts.
                                    </p>
                                ) : (
                                    <div className={styles.list}>
                                        {regexScripts.map((script) => {
                                            const expanded = expandedRegexId === script.id;
                                            return (
                                                <div key={script.id} className={styles.listItem}>
                                                    <div className={styles.listItemHeader}>
                                                        <label className={styles.listItemTitle}>
                                                            <input
                                                                type="checkbox"
                                                                checked={!script.disabled}
                                                                onChange={(e) =>
                                                                    updateGlobalRegexScript(script.id, {
                                                                        disabled: !e.target.checked,
                                                                    })
                                                                }
                                                            />
                                                            <span className={styles.truncate}>
                                                                {script.scriptName || 'Untitled Regex'}
                                                            </span>
                                                        </label>
                                                        <div className={styles.actionRow}>
                                                            <button
                                                                type="button"
                                                                className={styles.iconBtn}
                                                                onClick={() =>
                                                                    setExpandedRegexId(expanded ? null : script.id)
                                                                }
                                                                aria-expanded={expanded}
                                                                aria-label={`Edit ${script.scriptName}`}
                                                            >
                                                                {expanded ? (
                                                                    <ChevronDown size={13} aria-hidden="true" />
                                                                ) : (
                                                                    <ChevronRight size={13} aria-hidden="true" />
                                                                )}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className={styles.dangerIconBtn}
                                                                onClick={() => deleteGlobalRegexScript(script.id)}
                                                                aria-label={`Delete ${script.scriptName}`}
                                                            >
                                                                <Trash2 size={13} aria-hidden="true" />
                                                            </button>
                                                        </div>
                                                    </div>

                                                    {expanded && (
                                                        <>
                                                            <label className={styles.field}>
                                                                <span className={styles.label}>Script name</span>
                                                                <input
                                                                    type="text"
                                                                    className={styles.input}
                                                                    value={script.scriptName}
                                                                    onChange={(e) =>
                                                                        updateGlobalRegexScript(script.id, {
                                                                            scriptName: e.target.value,
                                                                        })
                                                                    }
                                                                />
                                                            </label>

                                                            <label className={styles.field}>
                                                                <span className={styles.label}>Find regex (e.g. /word/gi)</span>
                                                                <input
                                                                    type="text"
                                                                    className={`${styles.input} ${styles.mono}`}
                                                                    value={script.findRegex}
                                                                    placeholder="/Seraphina/gi"
                                                                    onChange={(e) =>
                                                                        updateGlobalRegexScript(script.id, {
                                                                            findRegex: e.target.value,
                                                                        })
                                                                    }
                                                                />
                                                            </label>

                                                            <label className={styles.field}>
                                                                <span className={styles.label}>
                                                                    Replace with ({'{{match}}'}, $1)
                                                                </span>
                                                                <textarea
                                                                    className={`${styles.textarea} ${styles.mono}`}
                                                                    rows={2}
                                                                    value={script.replaceString}
                                                                    onChange={(e) =>
                                                                        updateGlobalRegexScript(script.id, {
                                                                            replaceString: e.target.value,
                                                                        })
                                                                    }
                                                                />
                                                            </label>

                                                            <div className={styles.field}>
                                                                <span className={styles.label}>Affects</span>
                                                                <div className={styles.checkGrid}>
                                                                    {PLACEMENT_OPTIONS.map((opt) => {
                                                                        const checked =
                                                                            Array.isArray(script.placement) &&
                                                                            script.placement.includes(opt.id);
                                                                        return (
                                                                            <label key={opt.id} className={styles.checkboxRow}>
                                                                                <input
                                                                                    type="checkbox"
                                                                                    checked={checked}
                                                                                    onChange={(e) => {
                                                                                        const cur = Array.isArray(script.placement)
                                                                                            ? script.placement
                                                                                            : [];
                                                                                        const next = e.target.checked
                                                                                            ? Array.from(new Set([...cur, opt.id]))
                                                                                            : cur.filter((p) => p !== opt.id);
                                                                                        updateGlobalRegexScript(script.id, {
                                                                                            placement: next,
                                                                                        });
                                                                                    }}
                                                                                />
                                                                                <span>{opt.label}</span>
                                                                            </label>
                                                                        );
                                                                    })}
                                                                </div>
                                                            </div>

                                                            <div className={styles.checkGrid}>
                                                                <label className={styles.checkboxRow}>
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={Boolean(script.markdownOnly)}
                                                                        onChange={(e) =>
                                                                            updateGlobalRegexScript(script.id, {
                                                                                markdownOnly: e.target.checked,
                                                                            })
                                                                        }
                                                                    />
                                                                    <span>Alter display only</span>
                                                                </label>
                                                                <label className={styles.checkboxRow}>
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={Boolean(script.promptOnly)}
                                                                        onChange={(e) =>
                                                                            updateGlobalRegexScript(script.id, {
                                                                                promptOnly: e.target.checked,
                                                                            })
                                                                        }
                                                                    />
                                                                    <span>Alter prompt only</span>
                                                                </label>
                                                            </div>

                                                            <div className={styles.row3}>
                                                                <label className={styles.field}>
                                                                    <span className={styles.label}>Macros</span>
                                                                    <select
                                                                        className={styles.select}
                                                                        value={script.substituteRegex ?? 0}
                                                                        onChange={(e) =>
                                                                            updateGlobalRegexScript(script.id, {
                                                                                substituteRegex: Number(e.target.value),
                                                                            })
                                                                        }
                                                                    >
                                                                        <option value={substitute_find_regex.NONE}>None</option>
                                                                        <option value={substitute_find_regex.RAW}>Raw</option>
                                                                        <option value={substitute_find_regex.ESCAPED}>
                                                                            Escaped
                                                                        </option>
                                                                    </select>
                                                                </label>
                                                                <label className={styles.field}>
                                                                    <span className={styles.label}>Min depth</span>
                                                                    <input
                                                                        type="number"
                                                                        className={styles.input}
                                                                        value={script.minDepth ?? ''}
                                                                        placeholder="Any"
                                                                        onChange={(e) =>
                                                                            updateGlobalRegexScript(script.id, {
                                                                                minDepth:
                                                                                    e.target.value === ''
                                                                                        ? null
                                                                                        : Number(e.target.value),
                                                                            })
                                                                        }
                                                                    />
                                                                </label>
                                                                <label className={styles.field}>
                                                                    <span className={styles.label}>Max depth</span>
                                                                    <input
                                                                        type="number"
                                                                        className={styles.input}
                                                                        value={script.maxDepth ?? ''}
                                                                        placeholder="Any"
                                                                        onChange={(e) =>
                                                                            updateGlobalRegexScript(script.id, {
                                                                                maxDepth:
                                                                                    e.target.value === ''
                                                                                        ? null
                                                                                        : Number(e.target.value),
                                                                            })
                                                                        }
                                                                    />
                                                                </label>
                                                            </div>
                                                        </>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}

                                <div className={styles.divider} />
                                <label className={styles.field}>
                                    <span className={styles.label}>Test Regex input</span>
                                    <input
                                        type="text"
                                        className={styles.input}
                                        value={regexTestInput}
                                        onChange={(e) => setRegexTestInput(e.target.value)}
                                    />
                                </label>
                                <div className={styles.previewBox} aria-label="Test Regex output">
                                    {regexTestOutput}
                                </div>
                            </div>
                        )}
                    </section>
                )}

                {/* #4 Summarize (Memory) */}
                {matchesFilter('Summarize', 'memory summary recap context') && (
                    <section className={styles.card}>
                        <button
                            type="button"
                            className={styles.cardHeader}
                            onClick={() => toggleSection('memory')}
                            aria-expanded={openSections.memory}
                        >
                            <span className={styles.cardTitleGroup}>
                                <BookMarked size={15} aria-hidden="true" />
                                <span className={styles.cardTitle}>Summarize (Memory)</span>
                                <span className={`${styles.badge} ${memoryCfg.enabled ? styles.badgeOn : ''}`}>
                                    {memoryCfg.enabled ? 'On' : 'Off'}
                                </span>
                            </span>
                            {openSections.memory ? (
                                <ChevronDown size={15} aria-hidden="true" />
                            ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                            )}
                        </button>

                        {openSections.memory && (
                            <div className={styles.cardBody}>
                                <label className={styles.checkboxRow}>
                                    <input
                                        type="checkbox"
                                        checked={memoryCfg.enabled}
                                        onChange={(e) => updateMemorySettings({ enabled: e.target.checked })}
                                    />
                                    <span>Inject summary into prompt</span>
                                </label>

                                <label className={styles.field}>
                                    <span className={styles.label}>Current chat summary</span>
                                    <textarea
                                        className={styles.textarea}
                                        rows={3}
                                        value={summaryValue}
                                        placeholder="Summary of the active conversation..."
                                        onChange={(e) => setSummaryOverride(e.target.value)}
                                    />
                                </label>

                                <div className={styles.actionRow}>
                                    <button
                                        type="button"
                                        className={styles.primaryBtn}
                                        disabled={summarizing || !isConnected || chatMode === 'welcome'}
                                        onClick={async () => {
                                            setSummarizing(true);
                                            try {
                                                await summarizeActiveChat();
                                                setSummaryOverride(null);
                                            } finally {
                                                setSummarizing(false);
                                            }
                                        }}
                                    >
                                        <Sparkles size={13} aria-hidden="true" />
                                        {summarizing ? 'Summarizing...' : 'Summarize now'}
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.secondaryBtn}
                                        disabled={chatMode === 'welcome'}
                                        onClick={() => {
                                            void setChatSummary(summaryValue);
                                            setSummaryOverride(null);
                                            pushToast('success', 'Saved chat summary.', 'Summarize');
                                        }}
                                    >
                                        <Save size={13} aria-hidden="true" />
                                        Save summary
                                    </button>
                                </div>

                                <div className={styles.row2}>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Injection depth</span>
                                        <input
                                            type="number"
                                            min={0}
                                            max={99}
                                            className={styles.input}
                                            value={memoryCfg.depth}
                                            onChange={(e) => updateMemorySettings({ depth: Number(e.target.value) || 0 })}
                                        />
                                    </label>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Target max words</span>
                                        <input
                                            type="number"
                                            min={30}
                                            max={2000}
                                            className={styles.input}
                                            value={memoryCfg.maxWords}
                                            onChange={(e) =>
                                                updateMemorySettings({ maxWords: Number(e.target.value) || 200 })
                                            }
                                        />
                                    </label>
                                </div>

                                <label className={styles.checkboxRow}>
                                    <input
                                        type="checkbox"
                                        checked={memoryCfg.autoSummarize}
                                        onChange={(e) => updateMemorySettings({ autoSummarize: e.target.checked })}
                                    />
                                    <span>Auto-summarize every {memoryCfg.everyNMessages} messages</span>
                                </label>
                            </div>
                        )}
                    </section>
                )}

                {/* #5 Vectors (RAG) */}
                {matchesFilter('Vector Storage', 'vectors rag embeddings memory search') && (
                    <section className={styles.card}>
                        <button
                            type="button"
                            className={styles.cardHeader}
                            onClick={() => toggleSection('vectors')}
                            aria-expanded={openSections.vectors}
                        >
                            <span className={styles.cardTitleGroup}>
                                <Database size={15} aria-hidden="true" />
                                <span className={styles.cardTitle}>Vector Storage (RAG)</span>
                                <span className={`${styles.badge} ${vectorsCfg.enabled ? styles.badgeOn : ''}`}>
                                    {vectorsCfg.enabled ? 'On' : 'Off'}
                                </span>
                            </span>
                            {openSections.vectors ? (
                                <ChevronDown size={15} aria-hidden="true" />
                            ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                            )}
                        </button>

                        {openSections.vectors && (
                            <div className={styles.cardBody}>
                                <label className={styles.checkboxRow}>
                                    <input
                                        type="checkbox"
                                        checked={vectorsCfg.enabled}
                                        onChange={(e) => updateVectorsSettings({ enabled: e.target.checked })}
                                    />
                                    <span>Enable vector retrieval before generation</span>
                                </label>

                                <div className={styles.row2}>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Embedding source</span>
                                        <select
                                            className={styles.select}
                                            value={vectorsCfg.source}
                                            onChange={(e) => updateVectorsSettings({ source: e.target.value })}
                                        >
                                            {VECTOR_SOURCES.map((src) => (
                                                <option key={src} value={src}>
                                                    {src}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Model (optional)</span>
                                        <input
                                            type="text"
                                            className={styles.input}
                                            value={vectorsCfg.model}
                                            placeholder="Default"
                                            onChange={(e) => updateVectorsSettings({ model: e.target.value })}
                                        />
                                    </label>
                                </div>

                                <div className={styles.row3}>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Top K</span>
                                        <input
                                            type="number"
                                            min={1}
                                            max={20}
                                            className={styles.input}
                                            value={vectorsCfg.topK}
                                            onChange={(e) => updateVectorsSettings({ topK: Number(e.target.value) || 3 })}
                                        />
                                    </label>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Threshold</span>
                                        <input
                                            type="number"
                                            min={0}
                                            max={1}
                                            step={0.05}
                                            className={styles.input}
                                            value={vectorsCfg.scoreThreshold}
                                            onChange={(e) =>
                                                updateVectorsSettings({ scoreThreshold: Number(e.target.value) || 0.25 })
                                            }
                                        />
                                    </label>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Depth</span>
                                        <input
                                            type="number"
                                            min={0}
                                            max={99}
                                            className={styles.input}
                                            value={vectorsCfg.depth}
                                            onChange={(e) => updateVectorsSettings({ depth: Number(e.target.value) || 4 })}
                                        />
                                    </label>
                                </div>

                                <div className={styles.actionRow}>
                                    <button
                                        type="button"
                                        className={styles.primaryBtn}
                                        disabled={indexingVectors || chatMode === 'welcome'}
                                        onClick={async () => {
                                            setIndexingVectors(true);
                                            try {
                                                await indexCurrentChatVectors();
                                            } catch (error) {
                                                pushToast(
                                                    'error',
                                                    error instanceof Error ? error.message : String(error),
                                                    'Vectors',
                                                );
                                            } finally {
                                                setIndexingVectors(false);
                                            }
                                        }}
                                    >
                                        {indexingVectors ? 'Indexing...' : 'Index current chat'}
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.secondaryBtn}
                                        disabled={chatMode === 'welcome'}
                                        onClick={() => void purgeChatVectors()}
                                    >
                                        Purge chat
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.dangerBtn}
                                        onClick={() => void purgeAllVectors()}
                                    >
                                        Purge all
                                    </button>
                                </div>
                            </div>
                        )}
                    </section>
                )}

                {/* #6 Token Counter */}
                {matchesFilter('Token Counter', 'tokenizer encode openai claude llama mistral count') && (
                    <section className={styles.card}>
                        <button
                            type="button"
                            className={styles.cardHeader}
                            onClick={() => toggleSection('token-counter')}
                            aria-expanded={openSections['token-counter']}
                        >
                            <span className={styles.cardTitleGroup}>
                                <Hash size={15} aria-hidden="true" />
                                <span className={styles.cardTitle}>Token Counter</span>
                                {tokenResult && <span className={styles.badge}>{tokenResult.count} tokens</span>}
                            </span>
                            {openSections['token-counter'] ? (
                                <ChevronDown size={15} aria-hidden="true" />
                            ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                            )}
                        </button>

                        {openSections['token-counter'] && (
                            <div className={styles.cardBody}>
                                <label className={styles.field}>
                                    <span className={styles.label}>Tokenizer</span>
                                    <select
                                        className={styles.select}
                                        value={tokenizerId}
                                        onChange={(e) => setTokenizerId(e.target.value)}
                                    >
                                        {TOKENIZER_OPTIONS.map((t) => (
                                            <option key={t.id} value={t.id}>
                                                {t.label}
                                            </option>
                                        ))}
                                    </select>
                                </label>

                                <textarea
                                    className={styles.textarea}
                                    rows={3}
                                    value={tokenText}
                                    onChange={(e) => setTokenText(e.target.value)}
                                    placeholder="Paste text to tokenize..."
                                    aria-label="Text to count tokens"
                                />

                                <div className={styles.actionRow}>
                                    <button
                                        type="button"
                                        className={styles.primaryBtn}
                                        disabled={countingTokens}
                                        onClick={() => void handleCountText()}
                                    >
                                        {countingTokens ? 'Counting...' : 'Count text'}
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.secondaryBtn}
                                        disabled={countingTokens || chatMode === 'welcome'}
                                        onClick={() => void handleCountActiveChat()}
                                    >
                                        Count active chat
                                    </button>
                                </div>

                                {tokenResult && (
                                    <div className={styles.previewBox} data-testid="token-count-result">
                                        <div>
                                            <strong>{tokenResult.count}</strong> tokens · {tokenText.length} chars
                                            {tokenResult.fallback ? ' (estimated fallback)' : ' (server tokenizer)'}
                                        </div>
                                        {tokenResult.chunks.length > 0 && (
                                            <div className={styles.tokenChunks} style={{ marginTop: 6 }}>
                                                {tokenResult.chunks.slice(0, 80).map((chunk, idx) => (
                                                    <span key={idx} className={styles.tokenChunk}>
                                                        {chunk}
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                    </section>
                )}

                {/* #7 Text-to-Speech (TTS) */}
                {matchesFilter('Text-to-Speech', 'tts voice audio fish google native voxsherpa elevenlabs openai') && (
                    <section className={styles.card}>
                        <button
                            type="button"
                            className={styles.cardHeader}
                            onClick={() => toggleSection('tts')}
                            aria-expanded={openSections.tts}
                        >
                            <span className={styles.cardTitleGroup}>
                                <Volume2 size={15} aria-hidden="true" />
                                <span className={styles.cardTitle}>Text-to-Speech (TTS)</span>
                                <span className={`${styles.badge} ${ttsCfg.enabled ? styles.badgeOn : ''}`}>
                                    {ttsCfg.enabled ? ttsCfg.currentProvider : 'Off'}
                                </span>
                            </span>
                            {openSections.tts ? (
                                <ChevronDown size={15} aria-hidden="true" />
                            ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                            )}
                        </button>

                        {openSections.tts && (
                            <div className={styles.cardBody}>
                                <label className={styles.checkboxRow}>
                                    <input
                                        type="checkbox"
                                        checked={ttsCfg.enabled}
                                        onChange={(e) => updateTtsSettings({ enabled: e.target.checked })}
                                    />
                                    <span>Enable Text-to-Speech</span>
                                </label>

                                <label className={styles.field}>
                                    <span className={styles.label}>TTS provider ({TTS_PROVIDERS.length} supported)</span>
                                    <select
                                        className={styles.select}
                                        value={ttsCfg.currentProvider}
                                        onChange={(e) => updateTtsSettings({ currentProvider: e.target.value })}
                                    >
                                        {TTS_PROVIDERS.map((p) => (
                                            <option key={p.id} value={p.id}>
                                                {p.label}
                                            </option>
                                        ))}
                                    </select>
                                </label>

                                <div className={styles.row2}>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Voice / Reference ID</span>
                                        <input
                                            type="text"
                                            className={styles.input}
                                            value={ttsCfg.voice}
                                            onChange={(e) => updateTtsSettings({ voice: e.target.value })}
                                        />
                                    </label>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Speed ({ttsCfg.speed}x)</span>
                                        <input
                                            type="number"
                                            min={0.5}
                                            max={2}
                                            step={0.1}
                                            className={styles.input}
                                            value={ttsCfg.speed}
                                            onChange={(e) => updateTtsSettings({ speed: Number(e.target.value) || 1 })}
                                        />
                                    </label>
                                </div>

                                <label className={styles.checkboxRow}>
                                    <input
                                        type="checkbox"
                                        checked={ttsCfg.auto_generation}
                                        onChange={(e) => updateTtsSettings({ auto_generation: e.target.checked })}
                                    />
                                    <span>Auto-narrate incoming AI messages</span>
                                </label>
                                <label className={styles.checkboxRow}>
                                    <input
                                        type="checkbox"
                                        checked={ttsCfg.narrate_quotes_only}
                                        onChange={(e) => updateTtsSettings({ narrate_quotes_only: e.target.checked })}
                                    />
                                    <span>Narrate quoted dialogue only</span>
                                </label>

                                <div className={styles.actionRow}>
                                    <input
                                        type="text"
                                        className={styles.input}
                                        style={{ flex: 1 }}
                                        value={ttsSample}
                                        onChange={(e) => setTtsSample(e.target.value)}
                                        aria-label="Test TTS text"
                                    />
                                    <button
                                        type="button"
                                        className={styles.primaryBtn}
                                        onClick={() => void speakText(ttsSample)}
                                    >
                                        <Volume2 size={13} aria-hidden="true" />
                                        Test
                                    </button>
                                    <button type="button" className={styles.secondaryBtn} onClick={stopTtsPlayback}>
                                        <Square size={12} aria-hidden="true" />
                                        Stop
                                    </button>
                                </div>
                            </div>
                        )}
                    </section>
                )}

                {/* #8 Image Generation (Stable Diffusion) */}
                {matchesFilter('Image Generation', 'sd stable diffusion comfyui flux dalle imagine') && (
                    <section className={styles.card}>
                        <button
                            type="button"
                            className={styles.cardHeader}
                            onClick={() => toggleSection('sd')}
                            aria-expanded={openSections.sd}
                        >
                            <span className={styles.cardTitleGroup}>
                                <ImageIcon size={15} aria-hidden="true" />
                                <span className={styles.cardTitle}>Image Generation</span>
                                <span className={styles.badge}>{sdCfg.source}</span>
                            </span>
                            {openSections.sd ? (
                                <ChevronDown size={15} aria-hidden="true" />
                            ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                            )}
                        </button>

                        {openSections.sd && (
                            <div className={styles.cardBody}>
                                <label className={styles.field}>
                                    <span className={styles.label}>Source</span>
                                    <select
                                        className={styles.select}
                                        value={sdCfg.source}
                                        onChange={(e) => updateSdSettings({ source: e.target.value })}
                                    >
                                        {SD_SOURCES.map((s) => (
                                            <option key={s.id} value={s.id}>
                                                {s.label}
                                            </option>
                                        ))}
                                    </select>
                                </label>

                                <label className={styles.field}>
                                    <span className={styles.label}>Server URL</span>
                                    <input
                                        type="url"
                                        className={styles.input}
                                        value={sdCfg.api_url}
                                        onChange={(e) => updateSdSettings({ api_url: e.target.value })}
                                    />
                                </label>

                                <div className={styles.actionRow}>
                                    <button
                                        type="button"
                                        className={styles.secondaryBtn}
                                        onClick={() => void pingSdServer()}
                                    >
                                        Ping server
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.secondaryBtn}
                                        onClick={async () => {
                                            const list = await fetchSdModels();
                                            setSdModels(list);
                                            pushToast(
                                                'info',
                                                list.length > 0 ? `Loaded ${list.length} model(s).` : 'No models returned.',
                                                'Image Generation',
                                            );
                                        }}
                                    >
                                        Load models
                                    </button>
                                </div>

                                {sdModels.length > 0 && (
                                    <label className={styles.field}>
                                        <span className={styles.label}>Model</span>
                                        <select
                                            className={styles.select}
                                            value={sdCfg.model}
                                            onChange={(e) => updateSdSettings({ model: e.target.value })}
                                        >
                                            {sdModels.map((m) => (
                                                <option key={m} value={m}>
                                                    {m}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                )}

                                <div className={styles.row2}>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Width</span>
                                        <input
                                            type="number"
                                            className={styles.input}
                                            value={sdCfg.width}
                                            onChange={(e) => updateSdSettings({ width: Number(e.target.value) || 512 })}
                                        />
                                    </label>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Height</span>
                                        <input
                                            type="number"
                                            className={styles.input}
                                            value={sdCfg.height}
                                            onChange={(e) => updateSdSettings({ height: Number(e.target.value) || 768 })}
                                        />
                                    </label>
                                </div>

                                <div className={styles.row2}>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Steps</span>
                                        <input
                                            type="number"
                                            className={styles.input}
                                            value={sdCfg.steps}
                                            onChange={(e) => updateSdSettings({ steps: Number(e.target.value) || 24 })}
                                        />
                                    </label>
                                    <label className={styles.field}>
                                        <span className={styles.label}>CFG Scale</span>
                                        <input
                                            type="number"
                                            step={0.5}
                                            className={styles.input}
                                            value={sdCfg.scale}
                                            onChange={(e) => updateSdSettings({ scale: Number(e.target.value) || 7 })}
                                        />
                                    </label>
                                </div>

                                <label className={styles.field}>
                                    <span className={styles.label}>Prompt prefix</span>
                                    <input
                                        type="text"
                                        className={styles.input}
                                        value={sdCfg.prompt_prefix}
                                        onChange={(e) => updateSdSettings({ prompt_prefix: e.target.value })}
                                    />
                                </label>

                                <label className={styles.field}>
                                    <span className={styles.label}>Negative prompt</span>
                                    <input
                                        type="text"
                                        className={styles.input}
                                        value={sdCfg.negative_prompt}
                                        onChange={(e) => updateSdSettings({ negative_prompt: e.target.value })}
                                    />
                                </label>

                                <div className={styles.actionRow}>
                                    <input
                                        type="text"
                                        className={styles.input}
                                        style={{ flex: 1 }}
                                        placeholder="Quick image prompt..."
                                        value={sdQuickPrompt}
                                        onChange={(e) => setSdQuickPrompt(e.target.value)}
                                    />
                                    <button
                                        type="button"
                                        className={styles.primaryBtn}
                                        disabled={sdGenerating || !sdQuickPrompt.trim()}
                                        onClick={async () => {
                                            setSdGenerating(true);
                                            try {
                                                await generateImagePrompt(sdQuickPrompt);
                                            } finally {
                                                setSdGenerating(false);
                                            }
                                        }}
                                    >
                                        {sdGenerating ? 'Generating...' : 'Generate'}
                                    </button>
                                </div>
                            </div>
                        )}
                    </section>
                )}

                {/* #9 Expressions (Sprites) */}
                {matchesFilter('Expressions', 'sprites emotions avatar visual novel') && (
                    <section className={styles.card}>
                        <button
                            type="button"
                            className={styles.cardHeader}
                            onClick={() => toggleSection('expressions')}
                            aria-expanded={openSections.expressions}
                        >
                            <span className={styles.cardTitleGroup}>
                                <Smile size={15} aria-hidden="true" />
                                <span className={styles.cardTitle}>Expressions (Sprites)</span>
                                <span className={`${styles.badge} ${exprCfg.enabled ? styles.badgeOn : ''}`}>
                                    {sprites.length}
                                </span>
                            </span>
                            {openSections.expressions ? (
                                <ChevronDown size={15} aria-hidden="true" />
                            ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                            )}
                        </button>

                        {openSections.expressions && (
                            <div className={styles.cardBody}>
                                <label className={styles.checkboxRow}>
                                    <input
                                        type="checkbox"
                                        checked={exprCfg.enabled}
                                        onChange={(e) => updateExpressionsSettings({ enabled: e.target.checked })}
                                    />
                                    <span>Display character expression sprites in chat</span>
                                </label>

                                <label className={styles.field}>
                                    <span className={styles.label}>Fallback expression</span>
                                    <select
                                        className={styles.select}
                                        value={exprCfg.fallback_expression}
                                        onChange={(e) =>
                                            updateExpressionsSettings({ fallback_expression: e.target.value })
                                        }
                                    >
                                        {EXPRESSION_PRESETS.map((label) => (
                                            <option key={label} value={label}>
                                                {label}
                                            </option>
                                        ))}
                                    </select>
                                </label>

                                <div className={styles.actionRow}>
                                    <input
                                        type="text"
                                        className={styles.input}
                                        style={{ flex: 1 }}
                                        value={spriteLabelDraft}
                                        onChange={(e) => setSpriteLabelDraft(e.target.value)}
                                        placeholder="Emotion label (e.g. joy)"
                                    />
                                    <button type="button" className={styles.secondaryBtn} onClick={handleUploadSprite}>
                                        <Upload size={13} aria-hidden="true" />
                                        Upload sprite
                                    </button>
                                </div>

                                {!activeCharacter ? (
                                    <p className={styles.metaText}>Open a character chat to manage their sprites.</p>
                                ) : sprites.length === 0 ? (
                                    <p className={styles.metaText}>
                                        No sprites uploaded for {activeCharacter.name} yet.
                                    </p>
                                ) : (
                                    <div className={styles.mediaGrid}>
                                        {sprites.map((sp) => (
                                            <div
                                                key={sp.label}
                                                className={`${styles.mediaTile} ${activeSpriteLabel === sp.label ? styles.mediaTileActive : ''}`}
                                            >
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                <img
                                                    src={sp.path}
                                                    alt={sp.label}
                                                    className={styles.mediaThumb}
                                                    onClick={() => setActiveExpression(sp.label)}
                                                />
                                                <div className={styles.mediaFooter}>
                                                    <span className={styles.truncate}>{sp.label}</span>
                                                    <button
                                                        type="button"
                                                        className={styles.dangerIconBtn}
                                                        aria-label={`Delete ${sp.label} sprite`}
                                                        onClick={() =>
                                                            void deleteSprite(activeCharacter.name, sp.label)
                                                        }
                                                    >
                                                        <Trash2 size={11} aria-hidden="true" />
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </section>
                )}

                {/* #10 Gallery */}
                {matchesFilter('Gallery', 'images photos media library') && (
                    <section className={styles.card}>
                        <button
                            type="button"
                            className={styles.cardHeader}
                            onClick={() => toggleSection('gallery')}
                            aria-expanded={openSections.gallery}
                        >
                            <span className={styles.cardTitleGroup}>
                                <FileText size={15} aria-hidden="true" />
                                <span className={styles.cardTitle}>Image Gallery</span>
                                <span className={styles.badge}>{galleryImages.length}</span>
                            </span>
                            {openSections.gallery ? (
                                <ChevronDown size={15} aria-hidden="true" />
                            ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                            )}
                        </button>

                        {openSections.gallery && (
                            <div className={styles.cardBody}>
                                <div className={styles.actionRow}>
                                    <input
                                        type="text"
                                        className={styles.input}
                                        style={{ flex: 1 }}
                                        placeholder="Folder (character name)"
                                        value={effectiveGalleryFolder}
                                        onChange={(e) => setGalleryFolderOverride(e.target.value)}
                                    />
                                    <button
                                        type="button"
                                        className={styles.secondaryBtn}
                                        onClick={() => void refreshGallery(effectiveGalleryFolder)}
                                        aria-label="Refresh gallery"
                                    >
                                        <RefreshCw size={13} aria-hidden="true" />
                                    </button>
                                    <button type="button" className={styles.primaryBtn} onClick={handleUploadGallery}>
                                        <Upload size={13} aria-hidden="true" />
                                        Upload
                                    </button>
                                </div>

                                {loadingGallery ? (
                                    <p className={styles.metaText}>Loading gallery...</p>
                                ) : galleryImages.length === 0 ? (
                                    <p className={styles.metaText}>No images in this folder.</p>
                                ) : (
                                    <div className={styles.mediaGrid}>
                                        {galleryImages.map((imgPath) => (
                                            <div key={imgPath} className={styles.mediaTile}>
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                <img src={imgPath} alt="" className={styles.mediaThumb} />
                                                <div className={styles.mediaFooter}>
                                                    <span className={styles.truncate}>
                                                        {imgPath.split('/').pop()}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        className={styles.dangerIconBtn}
                                                        aria-label={`Delete ${imgPath}`}
                                                        onClick={async () => {
                                                            await deleteGalleryImage(imgPath);
                                                            setGalleryImages((prev) =>
                                                                prev.filter((p) => p !== imgPath),
                                                            );
                                                        }}
                                                    >
                                                        <Trash2 size={11} aria-hidden="true" />
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </section>
                )}

                {/* #12 Translate */}
                {matchesFilter('Translate', 'language google deepl bing libre yandex') && (
                    <section className={styles.card}>
                        <button
                            type="button"
                            className={styles.cardHeader}
                            onClick={() => toggleSection('translate')}
                            aria-expanded={openSections.translate}
                        >
                            <span className={styles.cardTitleGroup}>
                                <Languages size={15} aria-hidden="true" />
                                <span className={styles.cardTitle}>Translate</span>
                                <span className={styles.badge}>
                                    {translateCfg.provider} → {translateCfg.target_language}
                                </span>
                            </span>
                            {openSections.translate ? (
                                <ChevronDown size={15} aria-hidden="true" />
                            ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                            )}
                        </button>

                        {openSections.translate && (
                            <div className={styles.cardBody}>
                                <div className={styles.row2}>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Provider</span>
                                        <select
                                            className={styles.select}
                                            value={translateCfg.provider}
                                            onChange={(e) => updateTranslateSettings({ provider: e.target.value })}
                                        >
                                            {TRANSLATE_PROVIDERS.map((p) => (
                                                <option key={p.id} value={p.id}>
                                                    {p.label}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Target language</span>
                                        <input
                                            type="text"
                                            className={styles.input}
                                            value={translateCfg.target_language}
                                            placeholder="en, th, ja..."
                                            onChange={(e) =>
                                                updateTranslateSettings({ target_language: e.target.value })
                                            }
                                        />
                                    </label>
                                </div>

                                <label className={styles.field}>
                                    <span className={styles.label}>Auto-translate mode</span>
                                    <select
                                        className={styles.select}
                                        value={translateCfg.auto_mode}
                                        onChange={(e) =>
                                            updateTranslateSettings({
                                                auto_mode: e.target.value as TranslateSettings['auto_mode'],
                                            })
                                        }
                                    >
                                        <option value="none">Manual (button on message)</option>
                                        <option value="responses">Incoming AI responses</option>
                                        <option value="inputs">Outgoing user inputs</option>
                                        <option value="both">Both</option>
                                    </select>
                                </label>

                                <div className={styles.actionRow}>
                                    <input
                                        type="text"
                                        className={styles.input}
                                        style={{ flex: 1 }}
                                        placeholder="Quick test phrase..."
                                        value={translateSample}
                                        onChange={(e) => setTranslateSample(e.target.value)}
                                    />
                                    <button
                                        type="button"
                                        className={styles.secondaryBtn}
                                        disabled={translating || !translateSample.trim()}
                                        onClick={async () => {
                                            setTranslating(true);
                                            try {
                                                const out = await translateText(translateSample);
                                                setTranslateResult(out);
                                            } catch (error) {
                                                pushToast(
                                                    'error',
                                                    error instanceof Error ? error.message : String(error),
                                                    'Translate',
                                                );
                                            } finally {
                                                setTranslating(false);
                                            }
                                        }}
                                    >
                                        {translating ? '...' : 'Translate'}
                                    </button>
                                </div>

                                {translateResult && <div className={styles.previewBox}>{translateResult}</div>}
                            </div>
                        )}
                    </section>
                )}

                {/* #11 Image Captioning */}
                {matchesFilter('Image Captioning', 'vision describe image multimodal') && (
                    <section className={styles.card}>
                        <button
                            type="button"
                            className={styles.cardHeader}
                            onClick={() => toggleSection('caption')}
                            aria-expanded={openSections.caption}
                        >
                            <span className={styles.cardTitleGroup}>
                                <Eye size={15} aria-hidden="true" />
                                <span className={styles.cardTitle}>Image Captioning</span>
                                <span className={styles.badge}>{captionCfg.source}</span>
                            </span>
                            {openSections.caption ? (
                                <ChevronDown size={15} aria-hidden="true" />
                            ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                            )}
                        </button>

                        {openSections.caption && (
                            <div className={styles.cardBody}>
                                <label className={styles.field}>
                                    <span className={styles.label}>Source</span>
                                    <select
                                        className={styles.select}
                                        value={captionCfg.source}
                                        onChange={(e) => updateCaptionSettings({ source: e.target.value })}
                                    >
                                        <option value="local">Local (Server Transformers)</option>
                                        <option value="multimodal">Multimodal Chat API</option>
                                        <option value="ollama">Ollama Vision</option>
                                        <option value="extras">Extras API</option>
                                    </select>
                                </label>

                                <label className={styles.field}>
                                    <span className={styles.label}>Prompt template</span>
                                    <input
                                        type="text"
                                        className={styles.input}
                                        value={captionCfg.prompt}
                                        onChange={(e) => updateCaptionSettings({ prompt: e.target.value })}
                                    />
                                </label>

                                <label className={styles.checkboxRow}>
                                    <input
                                        type="checkbox"
                                        checked={captionCfg.autoCaption}
                                        onChange={(e) => updateCaptionSettings({ autoCaption: e.target.checked })}
                                    />
                                    <span>Auto-caption attached images</span>
                                </label>

                                <button
                                    type="button"
                                    className={styles.secondaryBtn}
                                    disabled={captioning}
                                    onClick={handleCaptionUpload}
                                >
                                    <Upload size={13} aria-hidden="true" />
                                    {captioning ? 'Captioning...' : 'Upload image to caption'}
                                </button>

                                {captionResult && <div className={styles.previewBox}>{captionResult}</div>}
                            </div>
                        )}
                    </section>
                )}

                {/* #13 Attachments / Data Bank */}
                {matchesFilter('Attachments', 'data bank files document pdf txt') && (
                    <section className={styles.card}>
                        <button
                            type="button"
                            className={styles.cardHeader}
                            onClick={() => toggleSection('attachments')}
                            aria-expanded={openSections.attachments}
                        >
                            <span className={styles.cardTitleGroup}>
                                <Paperclip size={15} aria-hidden="true" />
                                <span className={styles.cardTitle}>Attachments &amp; Data Bank</span>
                                <span className={`${styles.badge} ${attachmentsCfg.enabled ? styles.badgeOn : ''}`}>
                                    {attachmentsCfg.enabled ? 'On' : 'Off'}
                                </span>
                            </span>
                            {openSections.attachments ? (
                                <ChevronDown size={15} aria-hidden="true" />
                            ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                            )}
                        </button>

                        {openSections.attachments && (
                            <div className={styles.cardBody}>
                                <label className={styles.checkboxRow}>
                                    <input
                                        type="checkbox"
                                        checked={attachmentsCfg.enabled}
                                        onChange={(e) => updateAttachmentsSettings({ enabled: e.target.checked })}
                                    />
                                    <span>Enable file attachment parsing</span>
                                </label>
                                <label className={styles.checkboxRow}>
                                    <input
                                        type="checkbox"
                                        checked={attachmentsCfg.includeInPrompt}
                                        onChange={(e) =>
                                            updateAttachmentsSettings({ includeInPrompt: e.target.checked })
                                        }
                                    />
                                    <span>Include attached text content in prompt</span>
                                </label>
                                <label className={styles.field}>
                                    <span className={styles.label}>Max characters per attachment</span>
                                    <input
                                        type="number"
                                        min={500}
                                        max={100000}
                                        className={styles.input}
                                        value={attachmentsCfg.maxChunkChars}
                                        onChange={(e) =>
                                            updateAttachmentsSettings({
                                                maxChunkChars: Number(e.target.value) || 8000,
                                            })
                                        }
                                    />
                                </label>
                            </div>
                        )}
                    </section>
                )}

                {/* #14 Download Assets */}
                {matchesFilter('Download Assets', 'official assets characters backgrounds themes extensions') && (
                    <section className={styles.card}>
                        <button
                            type="button"
                            className={styles.cardHeader}
                            onClick={() => toggleSection('assets')}
                            aria-expanded={openSections.assets}
                        >
                            <span className={styles.cardTitleGroup}>
                                <Download size={15} aria-hidden="true" />
                                <span className={styles.cardTitle}>Download Assets</span>
                                {assets.length > 0 && <span className={styles.badge}>{assets.length}</span>}
                            </span>
                            {openSections.assets ? (
                                <ChevronDown size={15} aria-hidden="true" />
                            ) : (
                                <ChevronRight size={15} aria-hidden="true" />
                            )}
                        </button>

                        {openSections.assets && (
                            <div className={styles.cardBody}>
                                <button
                                    type="button"
                                    className={styles.secondaryBtn}
                                    disabled={loadingAssets}
                                    onClick={async () => {
                                        setLoadingAssets(true);
                                        try {
                                            const list = await fetchAvailableAssets();
                                            setAssets(list);
                                            if (list.length === 0) {
                                                pushToast('info', 'No official assets catalog returned.', 'Assets');
                                            }
                                        } finally {
                                            setLoadingAssets(false);
                                        }
                                    }}
                                >
                                    <RefreshCw size={13} aria-hidden="true" />
                                    {loadingAssets ? 'Loading catalog...' : 'Load official assets'}
                                </button>

                                {assets.length > 0 && (
                                    <div className={styles.list}>
                                        {assets.slice(0, 24).map((asset, idx) => (
                                            <div key={`${asset.id || asset.name}-${idx}`} className={styles.listItem}>
                                                <div className={styles.listItemHeader}>
                                                    <strong className={styles.truncate}>{asset.name}</strong>
                                                    <span className={styles.badge}>{asset.category}</span>
                                                </div>
                                                {asset.description && (
                                                    <p className={styles.metaText}>{asset.description}</p>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </section>
                )}
            </div>
        </div>
    );
}
