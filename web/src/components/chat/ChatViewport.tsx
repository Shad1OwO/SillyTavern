'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type TouchEvent } from 'react';
import {
    ArrowLeft,
    Bookmark,
    BookOpen,
    Check,
    CheckSquare,
    ChevronLeft,
    ChevronRight,
    Copy,
    Eye,
    EyeOff,
    FastForward,
    FileCode2,
    FolderClock,
    Gauge,
    GitBranch,
    Languages,
    Menu,
    MoreVertical,
    Paperclip,
    Pencil,
    Plus,
    RotateCw,
    Send,
    Sparkles,
    Square,
    Trash2,
    UserCheck,
    Users,
    Volume2,
    X,
} from 'lucide-react';
import type { CharacterSummary, ChatMessage } from '@/types/sillytavern';
import { getCharacterThumbnailUrl, getPersonaThumbnailUrl } from '@/lib/api';
import {
    speakText,
    translateText,
    useExpressionsStore,
    type ExpressionsSettings,
} from '@/lib/extensions/media-extensions';
import {
    useQuickReplyStore,
    type QuickReplyConfig,
    type QuickReplyItem,
} from '@/lib/extensions/quick-replies';
import { formatMessageHtml } from '@/lib/formatter';
import { translate } from '@/lib/i18n';
import { useLorebookInspectorStore } from '@/lib/lorebook-inspector';
import { useMobileLayout } from '@/lib/mobile';
import { usePromptCacheStore } from '@/lib/prompt-cache-optimizer';
import { executeSlashCommands, getSlashCommandCompletions } from '@/lib/slash-commands';
import { getSwipeCount, getSwipeIndex } from '@/lib/swipes';
import { useCharacterStore } from '@/stores/useCharacterStore';
import { useChatStore } from '@/stores/useChatStore';
import { useGenerationStore } from '@/stores/useGenerationStore';
import { usePersonaStore } from '@/stores/usePersonaStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';
import styles from './ChatViewport.module.css';

export function ChatViewport() {
    const mode = useChatStore((s) => s.mode);
    const characterAvatar = useChatStore((s) => s.characterAvatar);
    const groupId = useChatStore((s) => s.groupId);
    const chatId = useChatStore((s) => s.chatId);
    const metadata = useChatStore((s) => s.metadata);
    const messages = useChatStore((s) => s.messages);
    const loadingChat = useChatStore((s) => s.loadingChat);
    const savingChat = useChatStore((s) => s.savingChat);

    const editingIndex = useChatStore((s) => s.editingIndex);
    const bulkEditMode = useChatStore((s) => s.bulkEditMode);
    const selectedIndices = useChatStore((s) => s.selectedIndices);
    const pendingAttachments = useChatStore((s) => s.pendingAttachments);
    const composerText = useChatStore((s) => s.composerText);

    const startNewChat = useChatStore((s) => s.startNewChat);
    const renameCurrentChat = useChatStore((s) => s.renameCurrentChat);
    const createBranchAt = useChatStore((s) => s.createBranchAt);
    const backToParentChat = useChatStore((s) => s.backToParentChat);
    const closeToWelcome = useChatStore((s) => s.closeToWelcome);
    const sendUserMessage = useChatStore((s) => s.sendUserMessage);
    const editMessage = useChatStore((s) => s.editMessage);
    const toggleHideMessage = useChatStore((s) => s.toggleHideMessage);
    const deleteMessage = useChatStore((s) => s.deleteMessage);
    const swipeMessage = useChatStore((s) => s.swipeMessage);
    const addMessageSwipe = useChatStore((s) => s.addMessageSwipe);
    const deleteMessageSwipe = useChatStore((s) => s.deleteMessageSwipe);
    const setComposerText = useChatStore((s) => s.setComposerText);
    const setEditingIndex = useChatStore((s) => s.setEditingIndex);
    const toggleBulkEdit = useChatStore((s) => s.toggleBulkEdit);
    const toggleSelectIndex = useChatStore((s) => s.toggleSelectIndex);
    const deleteSelectedMessages = useChatStore((s) => s.deleteSelectedMessages);
    const toggleHideSelectedMessages = useChatStore((s) => s.toggleHideSelectedMessages);
    const attachFiles = useChatStore((s) => s.attachFiles);
    const removePendingAttachment = useChatStore((s) => s.removePendingAttachment);

    const isGenerating = useGenerationStore((s) => s.isGenerating);
    const generationType = useGenerationStore((s) => s.generationType);
    const generate = useGenerationStore((s) => s.generate);
    const stopGeneration = useGenerationStore((s) => s.stopGeneration);
    const setItemizationOpen = useGenerationStore((s) => s.setItemizationOpen);

    const characters = useCharacterStore((s) => s.characters);
    const groups = useCharacterStore((s) => s.groups);
    const openCharacterEditor = useCharacterStore((s) => s.openCharacterEditor);
    const openGroupEditor = useCharacterStore((s) => s.openGroupEditor);

    const activePersonaName = usePersonaStore((s) => s.getActivePersonaName());
    const activePersonaAvatar = usePersonaStore((s) => s.getActivePersonaAvatar());

    const regexScriptsRaw = useSettingsStore((s) => s.extensionSettings.regex);
    const qrConfigRaw = useSettingsStore((s) => s.extensionSettings.quickReplyV2);
    const exprSettingsRaw = useSettingsStore((s) => s.extensionSettings.expressions);
    const qrSets = useQuickReplyStore((s) => s.sets);
    const executeQuickReply = useQuickReplyStore((s) => s.executeQuickReply);
    const activeSpritePath = useExpressionsStore((s) => s.activeSpritePath);
    const activeSpriteLabel = useExpressionsStore((s) => s.activeLabel);

    const onlineStatus = useUiStore((s) => s.onlineStatus);
    const openDrawer = useUiStore((s) => s.openDrawer);
    const setChatManagerOpen = useUiStore((s) => s.setChatManagerOpen);
    const showConfirm = useUiStore((s) => s.showConfirm);
    const showInput = useUiStore((s) => s.showInput);
    const pushToast = useUiStore((s) => s.pushToast);

    const { isMobileLayout, swipeGesturesEnabled, enterToSend } = useMobileLayout();

    const [optionsOpen, setOptionsOpen] = useState(false);
    const [expressionExpanded, setExpressionExpanded] = useState(false);
    const [slashSelectedIdx, setSlashSelectedIdx] = useState(0);
    const messagesEndRef = useRef<HTMLDivElement | null>(null);

    const isConnected = onlineStatus !== 'no_connection';

    const activeCharacter = useMemo(
        () => (characterAvatar ? characters.find((c) => c.avatar === characterAvatar) ?? null : null),
        [characterAvatar, characters],
    );
    const activeGroup = useMemo(
        () => (groupId ? groups.find((g) => g.id === groupId) ?? null : null),
        [groupId, groups],
    );

    const visibleQuickReplies = useMemo<QuickReplyItem[]>(() => {
        const cfg = (qrConfigRaw && typeof qrConfigRaw === 'object' ? qrConfigRaw : {}) as Partial<QuickReplyConfig>;
        if (cfg.isEnabled === false) return [];
        const setList = Array.isArray(cfg.config?.setList) ? cfg.config.setList : [];
        const activeNames = new Set(setList.filter((entry) => entry.isVisible).map((entry) => entry.set));
        const items: QuickReplyItem[] = [];
        for (const qrSet of qrSets) {
            if (!activeNames.has(qrSet.name)) continue;
            for (const q of qrSet.qrList) {
                if (!q.isHidden && q.label.trim()) items.push(q);
            }
        }
        return items;
    }, [qrConfigRaw, qrSets]);

    const expressionsEnabled = useMemo(() => {
        const cfg = (exprSettingsRaw && typeof exprSettingsRaw === 'object'
            ? exprSettingsRaw
            : {}) as Partial<ExpressionsSettings>;
        return cfg.enabled !== false;
    }, [exprSettingsRaw]);

    const entityName = activeCharacter?.name ?? activeGroup?.name ?? 'Chat';

    const slashCompletions = useMemo(() => {
        if (isGenerating || !composerText.trimStart().startsWith('/')) return [];
        return getSlashCommandCompletions(composerText).slice(0, 8);
    }, [composerText, isGenerating]);

    const lastMessageLen = messages[messages.length - 1]?.mes?.length ?? 0;

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: isGenerating ? 'auto' : 'smooth', block: 'end' });
    }, [messages.length, lastMessageLen, chatId, isGenerating]);

    useEffect(() => {
        if (!optionsOpen) return;
        const onKeyDown = (e: globalThis.KeyboardEvent) => {
            if (e.key === 'Escape') {
                setOptionsOpen(false);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [optionsOpen]);

    const handleSend = async () => {
        if (isGenerating) return;
        const trimmed = composerText.trim();

        // Execute STscript slash commands directly when input begins with /
        if (trimmed.startsWith('/')) {
            setComposerText('');
            setSlashSelectedIdx(0);
            await executeSlashCommands(trimmed);
            return;
        }

        if (!trimmed && pendingAttachments.length === 0) {
            if (isConnected) {
                void generate('normal');
            }
            return;
        }

        await sendUserMessage();
        if (isConnected) {
            void generate('normal');
        }
    };

    const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (slashCompletions.length > 0) {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSlashSelectedIdx((idx) => (idx + 1) % slashCompletions.length);
                return;
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSlashSelectedIdx((idx) => (idx - 1 + slashCompletions.length) % slashCompletions.length);
                return;
            }
            if (e.key === 'Tab') {
                e.preventDefault();
                const chosen = slashCompletions[Math.min(slashSelectedIdx, slashCompletions.length - 1)];
                if (chosen) {
                    setComposerText(`/${chosen.name} `);
                    setSlashSelectedIdx(0);
                }
                return;
            }
        }

        if (e.key === 'Enter') {
            if (isMobileLayout && !enterToSend) {
                if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    void handleSend();
                }
                return;
            }
            if (!e.shiftKey) {
                e.preventDefault();
                void handleSend();
            }
        }
    };

    const handleRenameChat = async () => {
        setOptionsOpen(false);
        const nextName = await showInput({
            title: 'Rename Chat',
            message: 'Enter a new filename for this chat.',
            defaultValue: chatId ?? '',
            okText: 'Rename',
        });
        if (nextName?.trim()) {
            await renameCurrentChat(nextName.trim());
        }
    };

    const handleAttachClick = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.onchange = () => {
            if (input.files && input.files.length > 0) {
                void attachFiles(Array.from(input.files));
            }
        };
        input.click();
    };

    const canRegenerate = !isGenerating && isConnected && messages.length > 0 && !messages[messages.length - 1].is_user;
    const canContinue = !isGenerating && isConnected && messages.length > 0;
    const canImpersonate = !isGenerating && isConnected;

    return (
        <div className={styles.container}>
            <header className={styles.chatHeader}>
                <div className={styles.chatHeaderLeft}>
                    <button
                        type="button"
                        className={styles.iconBtn}
                        onClick={closeToWelcome}
                        title="Close chat and return to Welcome Screen"
                        aria-label="Back to welcome screen"
                    >
                        <ArrowLeft size={17} aria-hidden="true" />
                    </button>

                    <span className={styles.headerAvatar}>
                        {mode === 'group' ? (
                            <Users size={18} aria-hidden="true" />
                        ) : (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                                src={getCharacterThumbnailUrl(characterAvatar ?? '')}
                                alt=""
                                className={styles.avatarImg}
                            />
                        )}
                    </span>

                    <div className={styles.headerTitleBlock}>
                        <h1 className={styles.headerTitle}>{entityName}</h1>
                        <button
                            type="button"
                            className={styles.chatFileLink}
                            onClick={() => setChatManagerOpen(true)}
                            title="Manage or switch chat files"
                        >
                            <span>{chatId ?? 'Untitled chat'}</span>
                            {savingChat && <span className={styles.savingBadge}>Saving...</span>}
                        </button>
                    </div>
                </div>

                <div className={styles.chatHeaderActions}>
                    {isGenerating && (
                        <span className={styles.generatingBadge} role="status">
                            {generationType === 'impersonate'
                                ? 'Impersonating...'
                                : generationType === 'continue'
                                    ? 'Continuing...'
                                    : generationType === 'regenerate'
                                        ? 'Regenerating...'
                                        : 'Generating...'}
                        </span>
                    )}

                    {metadata.main_chat && (
                        <button
                            id="option_back_to_main"
                            type="button"
                            className={styles.smallBtn}
                            onClick={() => void backToParentChat()}
                            title={`Back to parent chat (${metadata.main_chat})`}
                        >
                            <GitBranch size={14} aria-hidden="true" />
                            Parent chat
                        </button>
                    )}

                    {!isMobileLayout && (
                        <button
                            type="button"
                            className={styles.iconBtn}
                            onClick={() => void startNewChat()}
                            title="Start a new chat"
                            aria-label="Start new chat"
                        >
                            <Plus size={16} aria-hidden="true" />
                        </button>
                    )}

                    {isMobileLayout && expressionsEnabled && activeSpritePath && (
                        <button
                            type="button"
                            className={`${styles.mobileHeaderExprBtn} ${expressionExpanded ? styles.mobileHeaderExprBtnActive : ''}`}
                            onClick={() => setExpressionExpanded((v) => !v)}
                            title={translate('Toggle expression')}
                            aria-label={translate('Toggle expression')}
                            aria-expanded={expressionExpanded}
                        >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                                src={activeSpritePath}
                                alt={activeSpriteLabel}
                                className={styles.mobileHeaderExprImg}
                            />
                        </button>
                    )}

                    <button
                        type="button"
                        className={styles.iconBtn}
                        onClick={() => setChatManagerOpen(true)}
                        title="Manage chat files"
                        aria-label="Manage chat files"
                    >
                        <FolderClock size={isMobileLayout ? 18 : 16} aria-hidden="true" />
                    </button>

                    {!isMobileLayout && (
                        <button
                            type="button"
                            className={`${styles.iconBtn} ${bulkEditMode ? styles.iconBtnActive : ''}`}
                            onClick={toggleBulkEdit}
                            title="Bulk edit messages"
                            aria-pressed={bulkEditMode}
                        >
                            <CheckSquare size={16} aria-hidden="true" />
                        </button>
                    )}

                    <button
                        type="button"
                        className={styles.iconBtn}
                        onClick={() => {
                            if (characterAvatar) openCharacterEditor(characterAvatar);
                            else if (groupId) openGroupEditor(groupId);
                            openDrawer('characters');
                        }}
                        title="Edit character or group"
                        aria-label="Edit character"
                    >
                        <Pencil size={isMobileLayout ? 17 : 15} aria-hidden="true" />
                    </button>
                </div>
            </header>

            {isMobileLayout && expressionsEnabled && activeSpritePath && expressionExpanded && (
                <div className={styles.mobileExpressionTray}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                        src={activeSpritePath}
                        alt={activeSpriteLabel}
                        className={styles.mobileExpressionTrayImg}
                    />
                    <button
                        type="button"
                        className={styles.mobileExpressionClose}
                        onClick={() => setExpressionExpanded(false)}
                        aria-label="Hide expression"
                    >
                        <X size={16} aria-hidden="true" />
                    </button>
                </div>
            )}

            {bulkEditMode && (
                <div className={styles.bulkBar} role="region" aria-label="Bulk edit controls">
                    <span className={styles.bulkCount}>{selectedIndices.length} selected</span>
                    <div className={styles.bulkActions}>
                        <button
                            type="button"
                            className={styles.smallBtn}
                            disabled={selectedIndices.length === 0}
                            onClick={() => void toggleHideSelectedMessages()}
                        >
                            <EyeOff size={13} aria-hidden="true" />
                            Hide / Unhide
                        </button>
                        <button
                            type="button"
                            className={styles.dangerSmallBtn}
                            disabled={selectedIndices.length === 0}
                            onClick={async () => {
                                const ok = await showConfirm({
                                    title: 'Delete selected messages',
                                    message: `Delete ${selectedIndices.length} selected message(s)?`,
                                    okText: 'Delete',
                                    danger: true,
                                });
                                if (ok) await deleteSelectedMessages();
                            }}
                        >
                            <Trash2 size={13} aria-hidden="true" />
                            Delete
                        </button>
                        <button type="button" className={styles.smallBtn} onClick={toggleBulkEdit}>
                            Done
                        </button>
                    </div>
                </div>
            )}

            <div id="chat" className={styles.messageScroller}>
                <div className={styles.sheld}>
                    {loadingChat ? (
                        <div className={styles.emptyChat}>Loading chat messages...</div>
                    ) : messages.length === 0 ? (
                        <div className={styles.emptyChat}>
                            No messages yet. Type below to begin chatting with <strong>{entityName}</strong>.
                        </div>
                    ) : (
                        messages.map((message, index) => (
                            <ChatMessageRow
                                key={`${chatId}-${index}`}
                                index={index}
                                depth={messages.length - 1 - index}
                                message={message}
                                character={activeCharacter}
                                regexVersion={regexScriptsRaw}
                                isLast={index === messages.length - 1}
                                canSwipeGenerate={isConnected && !isGenerating}
                                isEditing={editingIndex === index}
                                bulkEditMode={bulkEditMode}
                                isSelected={selectedIndices.includes(index)}
                                isMobileLayout={isMobileLayout}
                                swipeGesturesEnabled={swipeGesturesEnabled}
                                userName={activePersonaName}
                                charName={entityName}
                                userAvatar={activePersonaAvatar}
                                charAvatar={characterAvatar}
                                onToggleSelect={() => toggleSelectIndex(index)}
                                onStartEdit={() => setEditingIndex(index)}
                                onCancelEdit={() => setEditingIndex(null)}
                                onSaveEdit={(nextText, nextReasoning) =>
                                    void editMessage(index, nextText, nextReasoning)
                                }
                                onToggleHide={() => void toggleHideMessage(index)}
                                onCopy={() => {
                                    void navigator.clipboard?.writeText(message.mes ?? '');
                                    pushToast('info', 'Message copied to clipboard.');
                                }}
                                onDelete={async (deleteFollowing) => {
                                    const ok = await showConfirm({
                                        title: deleteFollowing ? 'Delete message and following' : 'Delete message',
                                        message: deleteFollowing
                                            ? `Delete message #${index + 1} and all ${messages.length - index - 1} message(s) after it?`
                                            : `Delete message #${index + 1}?`,
                                        okText: 'Delete',
                                        danger: true,
                                    });
                                    if (ok) await deleteMessage(index, deleteFollowing);
                                }}
                                onSwipe={(target) => {
                                    const isLastBot = index === messages.length - 1 && !message.is_user;
                                    const atLastSwipe = getSwipeIndex(message) >= getSwipeCount(message) - 1;
                                    if (target === 'right' && isLastBot && atLastSwipe && isConnected && !isGenerating) {
                                        void generate('regenerate');
                                        return;
                                    }
                                    void swipeMessage(index, target);
                                }}
                                onAddSwipe={async () => {
                                    const draft = await showInput({
                                        title: 'Add swipe variant',
                                        message: 'Enter text for the new swipe variant.',
                                        defaultValue: '',
                                        okText: 'Add Swipe',
                                    });
                                    if (draft !== null) {
                                        await addMessageSwipe(index, draft);
                                    }
                                }}
                                onDeleteSwipe={async () => {
                                    const ok = await showConfirm({
                                        title: 'Delete swipe',
                                        message: 'Remove the currently visible swipe variant?',
                                        okText: 'Delete',
                                        danger: true,
                                    });
                                    if (ok) await deleteMessageSwipe(index);
                                }}
                                onBranch={() => void createBranchAt(index, true)}
                                onCheckpoint={() => void createBranchAt(index, false)}
                            />
                        ))
                    )}
                    <div ref={messagesEndRef} />
                </div>
            </div>

            {expressionsEnabled && activeSpritePath && !isMobileLayout && (
                <div className={styles.expressionOverlay} aria-hidden="true">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                        src={activeSpritePath}
                        alt={activeSpriteLabel}
                        className={styles.expressionSprite}
                    />
                </div>
            )}

            <footer id="send_form" className={styles.composerWrap}>
                <div className={styles.composerInner}>
                    {visibleQuickReplies.length > 0 && (
                        <div id="qr--bar" className={styles.quickReplyBar} role="toolbar" aria-label="Quick Replies">
                            {visibleQuickReplies.map((qr) => (
                                <button
                                    key={`${qr.id}-${qr.label}`}
                                    type="button"
                                    className={styles.quickReplyBtn}
                                    title={qr.title || qr.message}
                                    onClick={() => void executeQuickReply(qr)}
                                >
                                    {qr.label}
                                </button>
                            ))}
                        </div>
                    )}

                    {slashCompletions.length > 0 && (
                        <div className={styles.slashMenu} role="listbox" aria-label="Slash commands">
                            {slashCompletions.map((cmd, idx) => (
                                <button
                                    key={cmd.name}
                                    type="button"
                                    role="option"
                                    aria-selected={idx === slashSelectedIdx}
                                    className={`${styles.slashRow} ${idx === slashSelectedIdx ? styles.slashRowActive : ''}`}
                                    onMouseDown={(e) => {
                                        e.preventDefault();
                                        setComposerText(`/${cmd.name} `);
                                        setSlashSelectedIdx(0);
                                    }}
                                >
                                    <span className={styles.slashCmdName}>/{cmd.name}</span>
                                    <span className={styles.slashCmdHelp}>{cmd.helpString ?? ''}</span>
                                </button>
                            ))}
                        </div>
                    )}

                    {pendingAttachments.length > 0 && (
                        <div className={styles.attachmentsBar}>
                            {pendingAttachments.map((att, idx) => (
                                <span key={`${att.name}-${idx}`} className={styles.attachmentChip}>
                                    <Paperclip size={12} aria-hidden="true" />
                                    <span className={styles.attachmentName}>{att.name}</span>
                                    <button
                                        type="button"
                                        className={styles.chipRemove}
                                        onClick={() => removePendingAttachment(idx)}
                                        aria-label={`Remove attachment ${att.name}`}
                                    >
                                        <X size={11} aria-hidden="true" />
                                    </button>
                                </span>
                            ))}
                        </div>
                    )}

                    <div className={styles.composerRow}>
                        <div className={styles.optionsAnchor}>
                            <button
                                id="options_button"
                                type="button"
                                className={styles.composerIconBtn}
                                onClick={() => setOptionsOpen((v) => !v)}
                                title="Chat options"
                                aria-expanded={optionsOpen}
                                aria-label="Chat options"
                            >
                                <Menu size={18} aria-hidden="true" />
                            </button>

                            {optionsOpen && !isMobileLayout && (
                                <div id="options" className={styles.optionsMenu} role="menu">
                                    <button
                                        id="option_regenerate"
                                        type="button"
                                        role="menuitem"
                                        className={styles.optionItem}
                                        disabled={!canRegenerate}
                                        onClick={() => {
                                            setOptionsOpen(false);
                                            void generate('regenerate');
                                        }}
                                    >
                                        <RotateCw size={14} aria-hidden="true" />
                                        Regenerate
                                    </button>
                                    <button
                                        id="option_continue"
                                        type="button"
                                        role="menuitem"
                                        className={styles.optionItem}
                                        disabled={!canContinue}
                                        onClick={() => {
                                            setOptionsOpen(false);
                                            void generate('continue');
                                        }}
                                    >
                                        <FastForward size={14} aria-hidden="true" />
                                        Continue
                                    </button>
                                    <button
                                        id="option_impersonate"
                                        type="button"
                                        role="menuitem"
                                        className={styles.optionItem}
                                        disabled={!canImpersonate}
                                        onClick={() => {
                                            setOptionsOpen(false);
                                            void generate('impersonate');
                                        }}
                                    >
                                        <UserCheck size={14} aria-hidden="true" />
                                        Impersonate
                                    </button>
                                    <button
                                        id="option_prompt_itemization"
                                        type="button"
                                        role="menuitem"
                                        className={styles.optionItem}
                                        onClick={() => {
                                            setOptionsOpen(false);
                                            setItemizationOpen(true);
                                        }}
                                    >
                                        <FileCode2 size={14} aria-hidden="true" />
                                        Prompt itemization
                                    </button>
                                    <button
                                        id="option_lorebook_inspector"
                                        type="button"
                                        role="menuitem"
                                        className={styles.optionItem}
                                        onClick={() => {
                                            setOptionsOpen(false);
                                            useLorebookInspectorStore.getState().setOpen(true);
                                        }}
                                    >
                                        <BookOpen size={14} aria-hidden="true" />
                                        Lorebook inspector
                                    </button>
                                    <button
                                        id="option_prompt_cache"
                                        type="button"
                                        role="menuitem"
                                        className={styles.optionItem}
                                        onClick={() => {
                                            setOptionsOpen(false);
                                            usePromptCacheStore.getState().setDashboardOpen(true);
                                        }}
                                    >
                                        <Gauge size={14} aria-hidden="true" />
                                        Prompt cache
                                    </button>

                                    <div className={styles.optionDivider} />

                                    <button
                                        type="button"
                                        role="menuitem"
                                        className={styles.optionItem}
                                        onClick={() => {
                                            setOptionsOpen(false);
                                            void startNewChat();
                                        }}
                                    >
                                        <Plus size={14} aria-hidden="true" />
                                        Start new chat
                                    </button>
                                    <button
                                        type="button"
                                        role="menuitem"
                                        className={styles.optionItem}
                                        onClick={() => {
                                            setOptionsOpen(false);
                                            setChatManagerOpen(true);
                                        }}
                                    >
                                        <FolderClock size={14} aria-hidden="true" />
                                        Manage chat files
                                    </button>
                                    <button
                                        type="button"
                                        role="menuitem"
                                        className={styles.optionItem}
                                        onClick={() => void handleRenameChat()}
                                    >
                                        <Pencil size={14} aria-hidden="true" />
                                        Rename chat
                                    </button>
                                    <button
                                        type="button"
                                        role="menuitem"
                                        className={styles.optionItem}
                                        onClick={() => {
                                            setOptionsOpen(false);
                                            toggleBulkEdit();
                                        }}
                                    >
                                        <CheckSquare size={14} aria-hidden="true" />
                                        Bulk edit messages
                                    </button>
                                    {metadata.main_chat && (
                                        <button
                                            type="button"
                                            role="menuitem"
                                            className={styles.optionItem}
                                            onClick={() => {
                                                setOptionsOpen(false);
                                                void backToParentChat();
                                            }}
                                        >
                                            <GitBranch size={14} aria-hidden="true" />
                                            Back to parent chat
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        role="menuitem"
                                        className={styles.optionItem}
                                        onClick={() => {
                                            setOptionsOpen(false);
                                            closeToWelcome();
                                        }}
                                    >
                                        <ArrowLeft size={14} aria-hidden="true" />
                                        Close chat
                                    </button>
                                </div>
                            )}
                        </div>

                        <button
                            type="button"
                            className={styles.composerIconBtn}
                            onClick={handleAttachClick}
                            title="Attach file"
                            aria-label="Attach file"
                        >
                            <Paperclip size={18} aria-hidden="true" />
                        </button>

                        <textarea
                            id="send_textarea"
                            className={styles.textarea}
                            rows={1}
                            placeholder={
                                isMobileLayout
                                    ? `Message ${entityName}...`
                                    : `Message ${entityName}... or type / for commands`
                            }
                            value={composerText}
                            onChange={(e) => {
                                setComposerText(e.target.value);
                                setSlashSelectedIdx(0);
                            }}
                            onKeyDown={handleComposerKeyDown}
                        />

                        {isGenerating ? (
                            <button
                                id="mes_stop"
                                type="button"
                                className={styles.stopBtn}
                                onClick={stopGeneration}
                                title="Stop generation"
                                aria-label="Stop generation"
                            >
                                <Square size={15} aria-hidden="true" />
                            </button>
                        ) : (
                            <button
                                id="send_but"
                                type="button"
                                className={styles.sendBtn}
                                onClick={() => void handleSend()}
                                disabled={!composerText.trim() && pendingAttachments.length === 0 && !isConnected}
                                title={
                                    composerText.trim().startsWith('/')
                                        ? 'Run slash command'
                                        : !composerText.trim() && isConnected
                                            ? 'Generate reply'
                                            : 'Send message'
                                }
                                aria-label="Send message"
                            >
                                <Send size={17} aria-hidden="true" />
                            </button>
                        )}
                    </div>
                </div>
            </footer>

            {optionsOpen && isMobileLayout && (
                <div
                    className={styles.mobileSheetBackdrop}
                    role="dialog"
                    aria-modal="true"
                    aria-label="Chat options"
                    onClick={(e) => {
                        if (e.target === e.currentTarget) setOptionsOpen(false);
                    }}
                >
                    <div id="options" className={styles.mobileSheet}>
                        <div className={styles.mobileSheetHandle} aria-hidden="true" />
                        <div className={styles.mobileSheetHeader}>
                            <h2 className={styles.mobileSheetTitle}>{translate('Chat options')}</h2>
                            <button
                                type="button"
                                className={styles.iconBtn}
                                onClick={() => setOptionsOpen(false)}
                                aria-label="Close options"
                            >
                                <X size={18} aria-hidden="true" />
                            </button>
                        </div>

                        <div className={styles.mobileSheetGroup}>
                            <span className={styles.mobileSheetGroupLabel}>{translate('Generation')}</span>
                            <div className={styles.mobileSheetGrid3}>
                                <button
                                    id="option_regenerate"
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    disabled={!canRegenerate}
                                    onClick={() => {
                                        setOptionsOpen(false);
                                        void generate('regenerate');
                                    }}
                                >
                                    <RotateCw size={16} aria-hidden="true" />
                                    <span>Regenerate</span>
                                </button>
                                <button
                                    id="option_continue"
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    disabled={!canContinue}
                                    onClick={() => {
                                        setOptionsOpen(false);
                                        void generate('continue');
                                    }}
                                >
                                    <FastForward size={16} aria-hidden="true" />
                                    <span>Continue</span>
                                </button>
                                <button
                                    id="option_impersonate"
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    disabled={!canImpersonate}
                                    onClick={() => {
                                        setOptionsOpen(false);
                                        void generate('impersonate');
                                    }}
                                >
                                    <UserCheck size={16} aria-hidden="true" />
                                    <span>Impersonate</span>
                                </button>
                            </div>
                        </div>

                        <div className={styles.mobileSheetGroup}>
                            <span className={styles.mobileSheetGroupLabel}>{translate('Inspect')}</span>
                            <div className={styles.mobileSheetGrid}>
                                <button
                                    id="option_prompt_itemization"
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => {
                                        setOptionsOpen(false);
                                        setItemizationOpen(true);
                                    }}
                                >
                                    <FileCode2 size={15} aria-hidden="true" />
                                    <span>Prompt itemization</span>
                                </button>
                                <button
                                    id="option_lorebook_inspector"
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => {
                                        setOptionsOpen(false);
                                        useLorebookInspectorStore.getState().setOpen(true);
                                    }}
                                >
                                    <BookOpen size={15} aria-hidden="true" />
                                    <span>Lorebook inspector</span>
                                </button>
                                <button
                                    id="option_prompt_cache"
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => {
                                        setOptionsOpen(false);
                                        usePromptCacheStore.getState().setDashboardOpen(true);
                                    }}
                                >
                                    <Gauge size={15} aria-hidden="true" />
                                    <span>Prompt cache</span>
                                </button>
                            </div>
                        </div>

                        <div className={styles.mobileSheetGroup}>
                            <span className={styles.mobileSheetGroupLabel}>{translate('Chat')}</span>
                            <div className={styles.mobileSheetGrid}>
                                <button
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => {
                                        setOptionsOpen(false);
                                        void startNewChat();
                                    }}
                                >
                                    <Plus size={15} aria-hidden="true" />
                                    <span>Start new chat</span>
                                </button>
                                <button
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => {
                                        setOptionsOpen(false);
                                        setChatManagerOpen(true);
                                    }}
                                >
                                    <FolderClock size={15} aria-hidden="true" />
                                    <span>Manage chat files</span>
                                </button>
                                <button
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => void handleRenameChat()}
                                >
                                    <Pencil size={15} aria-hidden="true" />
                                    <span>Rename chat</span>
                                </button>
                                <button
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => {
                                        setOptionsOpen(false);
                                        toggleBulkEdit();
                                    }}
                                >
                                    <CheckSquare size={15} aria-hidden="true" />
                                    <span>Bulk edit</span>
                                </button>
                                <button
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => {
                                        setOptionsOpen(false);
                                        if (characterAvatar) openCharacterEditor(characterAvatar);
                                        else if (groupId) openGroupEditor(groupId);
                                        openDrawer('characters');
                                    }}
                                >
                                    <Users size={15} aria-hidden="true" />
                                    <span>{mode === 'group' ? 'Edit group' : 'Edit character'}</span>
                                </button>
                                {metadata.main_chat && (
                                    <button
                                        type="button"
                                        className={styles.mobileSheetBtn}
                                        onClick={() => {
                                            setOptionsOpen(false);
                                            void backToParentChat();
                                        }}
                                    >
                                        <GitBranch size={15} aria-hidden="true" />
                                        <span>Parent chat</span>
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => {
                                        setOptionsOpen(false);
                                        closeToWelcome();
                                    }}
                                >
                                    <ArrowLeft size={15} aria-hidden="true" />
                                    <span>Close chat</span>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

interface ChatMessageRowProps {
    index: number;
    depth: number;
    message: ChatMessage;
    character: CharacterSummary | null;
    regexVersion: unknown;
    isLast: boolean;
    canSwipeGenerate: boolean;
    isEditing: boolean;
    bulkEditMode: boolean;
    isSelected: boolean;
    isMobileLayout: boolean;
    swipeGesturesEnabled: boolean;
    userName: string;
    charName: string;
    userAvatar: string;
    charAvatar: string | null;
    onToggleSelect: () => void;
    onStartEdit: () => void;
    onCancelEdit: () => void;
    onSaveEdit: (nextText: string, nextReasoning?: string) => void;
    onToggleHide: () => void;
    onCopy: () => void;
    onDelete: (deleteFollowing: boolean) => void;
    onSwipe: (target: 'left' | 'right' | number) => void;
    onAddSwipe: () => void;
    onDeleteSwipe: () => void;
    onBranch: () => void;
    onCheckpoint: () => void;
}

function ChatMessageRow({
    index,
    depth,
    message,
    character,
    regexVersion,
    isLast,
    canSwipeGenerate,
    isEditing,
    bulkEditMode,
    isSelected,
    isMobileLayout,
    swipeGesturesEnabled,
    userName,
    charName,
    userAvatar,
    charAvatar,
    onToggleSelect,
    onStartEdit,
    onCancelEdit,
    onSaveEdit,
    onToggleHide,
    onCopy,
    onDelete,
    onSwipe,
    onAddSwipe,
    onDeleteSwipe,
    onBranch,
    onCheckpoint,
}: ChatMessageRowProps) {
    const [swipePickerOpen, setSwipePickerOpen] = useState(false);
    const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
    const [translatedText, setTranslatedText] = useState<string | null>(null);
    const [translating, setTranslating] = useState(false);
    const touchStartRef = useRef<{ x: number; y: number } | null>(null);

    useEffect(() => {
        if (!mobileActionsOpen) return;
        const onKeyDown = (e: globalThis.KeyboardEvent) => {
            if (e.key === 'Escape') {
                setMobileActionsOpen(false);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [mobileActionsOpen]);

    const formatted = useMemo(() => {
        void regexVersion;
        return formatMessageHtml(message.mes ?? '', {
            userName,
            charName,
            extraReasoning: message.extra?.reasoning,
            isUser: Boolean(message.is_user),
            depth,
            character,
        });
    }, [message.mes, message.extra?.reasoning, message.is_user, userName, charName, depth, character, regexVersion]);

    const handleTranslateMessage = async () => {
        if (translatedText !== null) {
            setTranslatedText(null);
            return;
        }
        if (!message.mes?.trim() || translating) return;
        setTranslating(true);
        try {
            const out = await translateText(message.mes);
            setTranslatedText(out || '(no translation)');
        } catch (error) {
            useUiStore
                .getState()
                .pushToast('error', error instanceof Error ? error.message : String(error), 'Translate');
        } finally {
            setTranslating(false);
        }
    };

    const swipeCount = getSwipeCount(message);
    const swipeIdx = getSwipeIndex(message);
    const showSwipes = !message.is_user && (swipeCount > 1 || isLast || index === 0);
    const canGenerateRightSwipe = isLast && !message.is_user && canSwipeGenerate && swipeIdx >= swipeCount - 1;

    const handleTouchStart = (e: TouchEvent<HTMLElement>) => {
        if (!isMobileLayout || !swipeGesturesEnabled || !showSwipes || isEditing) return;
        if (e.touches.length !== 1) return;
        touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };

    const handleTouchEnd = (e: TouchEvent<HTMLElement>) => {
        const start = touchStartRef.current;
        touchStartRef.current = null;
        if (!start || !isMobileLayout || !swipeGesturesEnabled || !showSwipes || isEditing) return;
        const touch = e.changedTouches[0];
        if (!touch) return;
        const dx = touch.clientX - start.x;
        const dy = touch.clientY - start.y;
        if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
        if (dx < 0) {
            if (swipeCount > 1 || canGenerateRightSwipe) {
                onSwipe('right');
            }
        } else if (swipeCount > 1) {
            onSwipe('left');
        }
    };

    const avatarSrc = message.force_avatar
        ? message.force_avatar
        : message.is_user
            ? getPersonaThumbnailUrl(userAvatar)
            : getCharacterThumbnailUrl(message.original_avatar ?? charAvatar ?? '');

    return (
        <article
            className={`${styles.mes} ${message.is_user ? styles.mesUser : styles.mesBot} ${message.is_system ? styles.mesHidden : ''} ${isSelected ? styles.mesSelected : ''}`}
            data-mes-id={index}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
        >
            {bulkEditMode && (
                <label className={styles.bulkCheck}>
                    <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={onToggleSelect}
                        aria-label={`Select message ${index + 1}`}
                    />
                </label>
            )}

            <div className={styles.mesAvatar}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={avatarSrc} alt="" className={styles.avatarImg} />
            </div>

            <div className={styles.mesContentCol}>
                <div className={styles.mesHeader}>
                    <div className={styles.mesIdentity}>
                        <span className={styles.mesName}>{message.name}</span>
                        <span className={styles.mesNum}>#{index}</span>
                        {message.send_date && (
                            <span className={styles.mesDate}>{String(message.send_date)}</span>
                        )}
                        {message.extra?.model && (
                            <span className={styles.mesModel}>{message.extra.model}</span>
                        )}
                        {message.is_system && (
                            <span className={styles.hiddenBadge}>Hidden from prompt</span>
                        )}
                    </div>

                    {!isEditing && (
                        isMobileLayout ? (
                            <button
                                type="button"
                                className={styles.mobileMesMenuBtn}
                                onClick={() => setMobileActionsOpen(true)}
                                title="Message actions"
                                aria-label="Message actions"
                                aria-expanded={mobileActionsOpen}
                                aria-haspopup="dialog"
                            >
                                <MoreVertical size={17} aria-hidden="true" />
                            </button>
                        ) : (
                            <div className={styles.mesActions}>
                                <button
                                    type="button"
                                    className={styles.mesActionBtn}
                                    onClick={() => void speakText(message.mes ?? '')}
                                    title="Speak message (TTS)"
                                    aria-label="Speak message"
                                >
                                    <Volume2 size={13} aria-hidden="true" />
                                </button>
                                <button
                                    type="button"
                                    className={styles.mesActionBtn}
                                    onClick={() => void handleTranslateMessage()}
                                    disabled={translating}
                                    title={translatedText ? 'Hide translation' : 'Translate message'}
                                    aria-label="Translate message"
                                >
                                    <Languages size={13} aria-hidden="true" />
                                </button>
                                <button type="button" className={styles.mesActionBtn} onClick={onStartEdit} title="Edit message">
                                    <Pencil size={13} aria-hidden="true" />
                                </button>
                                <button type="button" className={styles.mesActionBtn} onClick={onCopy} title="Copy text">
                                    <Copy size={13} aria-hidden="true" />
                                </button>
                                <button
                                    type="button"
                                    className={styles.mesActionBtn}
                                    onClick={onToggleHide}
                                    title={message.is_system ? 'Unhide in prompt' : 'Hide from prompt'}
                                >
                                    {message.is_system ? <Eye size={13} aria-hidden="true" /> : <EyeOff size={13} aria-hidden="true" />}
                                </button>
                                <button type="button" className={styles.mesActionBtn} onClick={onBranch} title="Branch chat here">
                                    <GitBranch size={13} aria-hidden="true" />
                                </button>
                                <button type="button" className={styles.mesActionBtn} onClick={onCheckpoint} title="Create checkpoint">
                                    <Bookmark size={13} aria-hidden="true" />
                                </button>
                                <button
                                    type="button"
                                    className={styles.mesActionDanger}
                                    onClick={() => onDelete(false)}
                                    title="Delete message"
                                >
                                    <Trash2 size={13} aria-hidden="true" />
                                </button>
                            </div>
                        )
                    )}
                </div>

                {isMobileLayout && mobileActionsOpen && (
                    <div
                        className={styles.mobileSheetBackdrop}
                        role="dialog"
                        aria-modal="true"
                        aria-label="Message actions"
                        onClick={(e) => {
                            if (e.target === e.currentTarget) setMobileActionsOpen(false);
                        }}
                    >
                        <div className={styles.mobileSheet}>
                            <div className={styles.mobileSheetHandle} aria-hidden="true" />
                            <div className={styles.mobileSheetHeader}>
                                <div className={styles.mobileSheetTitleCol}>
                                    <h2 className={styles.mobileSheetTitle}>
                                        {message.name} · #{index}
                                    </h2>
                                    <span className={styles.mobileSheetPreview}>
                                        {(message.mes ?? '').slice(0, 90) || '(empty)'}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    className={styles.iconBtn}
                                    onClick={() => setMobileActionsOpen(false)}
                                    aria-label="Close message actions"
                                >
                                    <X size={18} aria-hidden="true" />
                                </button>
                            </div>

                            <div className={styles.mobileSheetGrid}>
                                <button
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => {
                                        setMobileActionsOpen(false);
                                        onStartEdit();
                                    }}
                                >
                                    <Pencil size={15} aria-hidden="true" />
                                    <span>Edit</span>
                                </button>
                                <button
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => {
                                        setMobileActionsOpen(false);
                                        onCopy();
                                    }}
                                >
                                    <Copy size={15} aria-hidden="true" />
                                    <span>Copy</span>
                                </button>
                                <button
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => {
                                        setMobileActionsOpen(false);
                                        void speakText(message.mes ?? '');
                                    }}
                                >
                                    <Volume2 size={15} aria-hidden="true" />
                                    <span>Speak</span>
                                </button>
                                <button
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    disabled={translating}
                                    onClick={() => {
                                        setMobileActionsOpen(false);
                                        void handleTranslateMessage();
                                    }}
                                >
                                    <Languages size={15} aria-hidden="true" />
                                    <span>{translatedText ? 'Hide translation' : 'Translate'}</span>
                                </button>
                                <button
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => {
                                        setMobileActionsOpen(false);
                                        onToggleHide();
                                    }}
                                >
                                    {message.is_system ? <Eye size={15} aria-hidden="true" /> : <EyeOff size={15} aria-hidden="true" />}
                                    <span>{message.is_system ? 'Unhide in prompt' : 'Hide from prompt'}</span>
                                </button>
                                <button
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => {
                                        setMobileActionsOpen(false);
                                        onBranch();
                                    }}
                                >
                                    <GitBranch size={15} aria-hidden="true" />
                                    <span>Branch here</span>
                                </button>
                                <button
                                    type="button"
                                    className={styles.mobileSheetBtn}
                                    onClick={() => {
                                        setMobileActionsOpen(false);
                                        onCheckpoint();
                                    }}
                                >
                                    <Bookmark size={15} aria-hidden="true" />
                                    <span>Checkpoint</span>
                                </button>
                                <button
                                    type="button"
                                    className={styles.mobileSheetDangerBtn}
                                    onClick={() => {
                                        setMobileActionsOpen(false);
                                        onDelete(false);
                                    }}
                                >
                                    <Trash2 size={15} aria-hidden="true" />
                                    <span>Delete</span>
                                </button>
                                <button
                                    type="button"
                                    className={`${styles.mobileSheetDangerBtn} ${styles.mobileSheetSpanFull}`}
                                    onClick={() => {
                                        setMobileActionsOpen(false);
                                        onDelete(true);
                                    }}
                                >
                                    <Trash2 size={15} aria-hidden="true" />
                                    <span>Delete &amp; all below</span>
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {isEditing ? (
                    <MessageEditForm
                        initialText={message.mes ?? ''}
                        initialReasoning={message.extra?.reasoning ?? ''}
                        onSave={onSaveEdit}
                        onCancel={onCancelEdit}
                        onDeleteFollowing={() => onDelete(true)}
                    />
                ) : (
                    <>
                        {formatted.reasoning && (
                            <details className={styles.reasoningBox}>
                                <summary className={styles.reasoningSummary}>
                                    <Sparkles size={13} aria-hidden="true" />
                                    <span>Thought process</span>
                                </summary>
                                <div className={styles.reasoningBody}>{formatted.reasoning}</div>
                            </details>
                        )}

                        <div
                            className={styles.mesText}
                            dangerouslySetInnerHTML={{ __html: formatted.html }}
                        />

                        {translatedText !== null && (
                            <div className={styles.translationBox}>
                                <div className={styles.translationHeader}>
                                    <span>Translation</span>
                                    <button
                                        type="button"
                                        className={styles.chipRemove}
                                        onClick={() => setTranslatedText(null)}
                                        aria-label="Hide translation"
                                    >
                                        <X size={12} aria-hidden="true" />
                                    </button>
                                </div>
                                <div>{translatedText}</div>
                            </div>
                        )}

                        {message.extra?.file && (
                            <div className={styles.mesAttachment}>
                                <Paperclip size={13} aria-hidden="true" />
                                <a href={message.extra.file.url} target="_blank" rel="noreferrer">
                                    {message.extra.file.name}
                                </a>
                            </div>
                        )}

                        {showSwipes && (
                            <div className={styles.swipeBar}>
                                <button
                                    type="button"
                                    className={styles.swipeBtn}
                                    disabled={swipeCount <= 1}
                                    onClick={() => onSwipe('left')}
                                    title="Previous swipe"
                                    aria-label="Previous swipe"
                                >
                                    <ChevronLeft size={14} aria-hidden="true" />
                                </button>

                                <button
                                    type="button"
                                    className={styles.swipeCounter}
                                    onClick={() => setSwipePickerOpen((v) => !v)}
                                    title="Open swipe picker"
                                >
                                    {swipeIdx + 1} / {swipeCount}
                                </button>

                                <button
                                    type="button"
                                    className={styles.swipeBtn}
                                    disabled={swipeCount <= 1 && !canGenerateRightSwipe}
                                    onClick={() => onSwipe('right')}
                                    title={canGenerateRightSwipe ? 'Generate new swipe' : 'Next swipe'}
                                    aria-label={canGenerateRightSwipe ? 'Generate new swipe' : 'Next swipe'}
                                >
                                    <ChevronRight size={14} aria-hidden="true" />
                                </button>

                                <button
                                    type="button"
                                    className={styles.swipeActionBtn}
                                    onClick={onAddSwipe}
                                    title="Add swipe variant"
                                >
                                    <Plus size={12} aria-hidden="true" />
                                </button>

                                {swipeCount > 1 && (
                                    <button
                                        type="button"
                                        className={styles.swipeActionBtn}
                                        onClick={onDeleteSwipe}
                                        title="Delete current swipe"
                                    >
                                        <Trash2 size={12} aria-hidden="true" />
                                    </button>
                                )}
                            </div>
                        )}

                        {swipePickerOpen && Array.isArray(message.swipes) && message.swipes.length > 1 && (
                            <div className={styles.swipePicker}>
                                {message.swipes.map((variant, sIdx) => (
                                    <button
                                        key={sIdx}
                                        type="button"
                                        className={`${styles.swipePickerRow} ${sIdx === swipeIdx ? styles.swipePickerActive : ''}`}
                                        onClick={() => {
                                            onSwipe(sIdx);
                                            setSwipePickerOpen(false);
                                        }}
                                    >
                                        <span className={styles.swipePickerNum}>#{sIdx + 1}</span>
                                        <span className={styles.swipePickerPreview}>
                                            {variant.slice(0, 140) || '(empty)'}
                                        </span>
                                    </button>
                                ))}
                            </div>
                        )}
                    </>
                )}
            </div>
        </article>
    );
}

function MessageEditForm({
    initialText,
    initialReasoning,
    onSave,
    onCancel,
    onDeleteFollowing,
}: {
    initialText: string;
    initialReasoning: string;
    onSave: (nextText: string, nextReasoning?: string) => void;
    onCancel: () => void;
    onDeleteFollowing: () => void;
}) {
    const [draftText, setDraftText] = useState(initialText);
    const [draftReasoning, setDraftReasoning] = useState(initialReasoning);

    return (
        <div className={styles.editBlock}>
            {Boolean(initialReasoning || draftReasoning) && (
                <label className={styles.editField}>
                    <span className={styles.editLabel}>Reasoning / Thought</span>
                    <textarea
                        className={styles.editTextarea}
                        rows={3}
                        value={draftReasoning}
                        onChange={(e) => setDraftReasoning(e.target.value)}
                    />
                </label>
            )}
            <textarea
                className={styles.editTextarea}
                rows={5}
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                autoFocus
            />
            <div className={styles.editFooter}>
                <div className={styles.editFooterLeft}>
                    <button
                        type="button"
                        className={styles.saveEditBtn}
                        onClick={() => onSave(draftText, draftReasoning)}
                    >
                        <Check size={14} aria-hidden="true" />
                        Save
                    </button>
                    <button type="button" className={styles.smallBtn} onClick={onCancel}>
                        Cancel
                    </button>
                </div>
                <button
                    type="button"
                    className={styles.dangerSmallBtn}
                    onClick={onDeleteFollowing}
                >
                    Delete &amp; all below
                </button>
            </div>
        </div>
    );
}
