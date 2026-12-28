'use client';

import {
    CheckCircle2,
    Circle,
    MessageSquare,
    Plug,
    Smile,
    UserPlus,
    Users,
    Upload,
    Clock,
} from 'lucide-react';
import type { UiStyle } from '@/types/sillytavern';
import { getCharacterThumbnailUrl } from '@/lib/api';
import { translate } from '@/lib/i18n';
import { useCharacterStore } from '@/stores/useCharacterStore';
import { useChatStore } from '@/stores/useChatStore';
import { usePersonaStore } from '@/stores/usePersonaStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';
import styles from './WelcomeScreen.module.css';

const STYLE_CHOICES: { id: UiStyle; label: string }[] = [
    { id: 'classic', label: 'Classic' },
    { id: 'enhanced', label: 'Enhanced' },
    { id: 'sidebar', label: 'Sidebar' },
    { id: 'mobile', label: 'Mobile' },
];

export function WelcomeScreen() {
    const characters = useCharacterStore((s) => s.characters);
    const groups = useCharacterStore((s) => s.groups);
    const startCreateCharacter = useCharacterStore((s) => s.startCreateCharacter);
    const importDroppedFiles = useCharacterStore((s) => s.importDroppedFiles);

    const recentChats = useChatStore((s) => s.recentChats);
    const loadingRecent = useChatStore((s) => s.loadingRecent);
    const openCharacterChat = useChatStore((s) => s.openCharacterChat);
    const openGroupChat = useChatStore((s) => s.openGroupChat);

    const powerUser = useSettingsStore((s) => s.powerUser);
    const setUiStyle = useSettingsStore((s) => s.setUiStyle);
    const updatePowerUser = useSettingsStore((s) => s.updatePowerUser);

    const onlineStatus = useUiStore((s) => s.onlineStatus);
    const openDrawer = useUiStore((s) => s.openDrawer);
    const activePersonaName = usePersonaStore((s) => s.getActivePersonaName());

    const uiStyle: UiStyle = powerUser.ui_style ?? 'classic';
    const isModern = uiStyle === 'enhanced' || uiStyle === 'sidebar' || uiStyle === 'mobile';
    const dismissed = Boolean(powerUser.ui_checklist_dismissed);

    const checklistSteps = [
        {
            id: 'persona',
            label: translate('Set your persona name'),
            done: Boolean(activePersonaName && activePersonaName !== 'User'),
            icon: Smile,
            onClick: () => openDrawer('personas'),
        },
        {
            id: 'api',
            label: translate('Connect to an AI'),
            done: onlineStatus !== 'no_connection',
            icon: Plug,
            onClick: () => openDrawer('api-connections'),
        },
        {
            id: 'character',
            label: translate('Pick a character'),
            done: characters.length > 0,
            icon: Users,
            onClick: () => openDrawer('characters'),
        },
    ];

    const handleImportClick = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.accept = '.png,.json,.yaml,.yml,.charx,.byaf,.lorebook';
        input.onchange = () => {
            if (input.files && input.files.length > 0) {
                void importDroppedFiles(Array.from(input.files), { allowLorebooks: true });
            }
        };
        input.click();
    };

    return (
        <div className={styles.welcome}>
            <div className={styles.inner}>
                <header className={styles.header}>
                    <div>
                        <h1 className={styles.title}>Welcome back, {activePersonaName}</h1>
                        <p className={styles.subtitle}>
                            Resume a recent chat, pick a character, or drop character cards and lorebooks anywhere on this window.
                        </p>
                    </div>
                    <div className={styles.quickActions}>
                        <button
                            type="button"
                            className={styles.primaryBtn}
                            onClick={() => {
                                startCreateCharacter();
                                openDrawer('characters');
                            }}
                        >
                            <UserPlus size={15} aria-hidden="true" />
                            New Character
                        </button>
                        <button type="button" className={styles.secondaryBtn} onClick={handleImportClick}>
                            <Upload size={15} aria-hidden="true" />
                            Import Card / Lorebook
                        </button>
                    </div>
                </header>

                {!dismissed && (
                    <section className={`${styles.gettingStarted} uxGettingStarted`} aria-label="Getting started">
                        <div className={styles.gettingStartedHeader}>
                            <h2 className={styles.sectionTitle}>{translate('Choose your interface')}</h2>
                            <button
                                type="button"
                                className={styles.dismissBtn}
                                onClick={() => updatePowerUser({ ui_checklist_dismissed: true })}
                                title="Hide this from the welcome screen. You can still change the interface in User Settings."
                            >
                                {translate('Dismiss')}
                            </button>
                        </div>

                        <div className={styles.stylePills} role="radiogroup" aria-label="Interface style">
                            {STYLE_CHOICES.map((choice) => (
                                <button
                                    key={choice.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={uiStyle === choice.id}
                                    className={`${styles.stylePill} ${uiStyle === choice.id ? styles.stylePillActive : ''}`}
                                    onClick={() => setUiStyle(choice.id)}
                                >
                                    {translate(choice.label)}
                                </button>
                            ))}
                        </div>

                        {isModern && (
                            <div className={styles.checklistWrap}>
                                <h3 className={styles.checklistHeading}>{translate('Getting started')}</h3>
                                <ol className={styles.checklist}>
                                    {checklistSteps.map((step) => {
                                        const Icon = step.icon;
                                        return (
                                            <li
                                                key={step.id}
                                                data-step={step.id}
                                                className={`${styles.checklistItem} ${step.done ? styles.checklistDone : ''}`}
                                            >
                                                {step.done ? (
                                                    <CheckCircle2 size={16} className={styles.doneIcon} aria-hidden="true" />
                                                ) : (
                                                    <Circle size={16} className={styles.pendingIcon} aria-hidden="true" />
                                                )}
                                                <button
                                                    type="button"
                                                    className={styles.checklistBtn}
                                                    onClick={step.onClick}
                                                >
                                                    <Icon size={15} aria-hidden="true" />
                                                    <span>{step.label}</span>
                                                </button>
                                            </li>
                                        );
                                    })}
                                </ol>
                            </div>
                        )}
                    </section>
                )}

                <section className={styles.section} aria-label="Recent chats">
                    <div className={styles.sectionHeader}>
                        <h2 className={styles.sectionTitle}>
                            <Clock size={15} aria-hidden="true" />
                            Recent Chats
                        </h2>
                        <button
                            type="button"
                            className={styles.linkBtn}
                            onClick={() => openDrawer('characters')}
                        >
                            Browse all ({characters.length + groups.length})
                        </button>
                    </div>

                    {loadingRecent && recentChats.length === 0 ? (
                        <p className={styles.emptyState}>Loading recent chats...</p>
                    ) : recentChats.length === 0 ? (
                        <div className={styles.emptyCard}>
                            <p>No chats yet. Pick a character below to start your first conversation.</p>
                        </div>
                    ) : (
                        <div className={styles.recentList}>
                            {recentChats.map((item) => {
                                const isGroup = Boolean(item.group);
                                const char = item.avatar ? characters.find((c) => c.avatar === item.avatar) : null;
                                const group = item.group ? groups.find((g) => g.id === item.group) : null;
                                const displayName = isGroup
                                    ? group?.name ?? 'Group Chat'
                                    : char?.name ?? item.avatar?.replace(/\.png$/i, '') ?? 'Character';
                                const key = `${item.group ?? item.avatar ?? ''}-${item.file_name}`;

                                return (
                                    <button
                                        key={key}
                                        type="button"
                                        className={styles.recentCard}
                                        onClick={() => {
                                            if (isGroup && item.group) {
                                                void openGroupChat(item.group, item.file_id ?? item.file_name);
                                            } else if (item.avatar) {
                                                void openCharacterChat(item.avatar, item.file_name);
                                            }
                                        }}
                                    >
                                        <span className={styles.avatarWrap}>
                                            {isGroup ? (
                                                <Users size={20} aria-hidden="true" />
                                            ) : (
                                                // eslint-disable-next-line @next/next/no-img-element
                                                <img
                                                    src={getCharacterThumbnailUrl(item.avatar ?? '')}
                                                    alt=""
                                                    className={styles.avatarImg}
                                                />
                                            )}
                                        </span>
                                        <span className={styles.recentBody}>
                                            <span className={styles.recentTop}>
                                                <span className={styles.recentName}>{displayName}</span>
                                                <span className={styles.recentCount}>
                                                    <MessageSquare size={12} aria-hidden="true" />
                                                    {item.chat_items ?? 0}
                                                </span>
                                            </span>
                                            <span className={styles.recentPreview}>
                                                {item.is_empty
                                                    ? translate('No messages, only chat details')
                                                    : (item.mes || item.file_name)}
                                            </span>
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </section>

                {characters.length > 0 && (
                    <section className={styles.section} aria-label="Characters">
                        <div className={styles.sectionHeader}>
                            <h2 className={styles.sectionTitle}>Characters</h2>
                        </div>
                        <div className={styles.charStrip}>
                            {characters.slice(0, 12).map((char) => (
                                <button
                                    key={char.avatar}
                                    type="button"
                                    className={styles.charTile}
                                    onClick={() => void openCharacterChat(char.avatar)}
                                >
                                    <span className={styles.charAvatarWrap}>
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img
                                            src={getCharacterThumbnailUrl(char.avatar)}
                                            alt=""
                                            className={styles.avatarImg}
                                        />
                                    </span>
                                    <span className={styles.charTileName}>{char.name}</span>
                                </button>
                            ))}
                        </div>
                    </section>
                )}
            </div>
        </div>
    );
}
