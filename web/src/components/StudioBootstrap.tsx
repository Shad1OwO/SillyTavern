'use client';

import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
    SlidersHorizontal,
    Plug,
    Type,
    Code2,
    BookOpen,
    Settings,
    Puzzle,
    UserCircle2,
    Users,
    Search,
    LogOut,
    ExternalLink,
    Check,
    X,
    Menu,
    RefreshCw,
    Upload,
} from 'lucide-react';
import type { DrawerId, UiStyle } from '@/types/sillytavern';
import {
    ApiError,
    ensureCsrfToken,
    fetchCurrentUser,
    fetchScriptsList,
    fetchVersion,
    logoutUser,
} from '@/lib/api';
import { installSillyTavernBridge } from '@/lib/bridge';
import { eventSource, event_types } from '@/lib/events';
import {
    getAvailableLanguages,
    getCurrentLocale,
    initLocales,
    setLanguage,
    subscribeLocaleChange,
    translate,
} from '@/lib/i18n';
import { initMilestone3Hooks } from '@/lib/generation-hooks';
import { useLorebookInspectorStore } from '@/lib/lorebook-inspector';
import { usePromptCacheStore } from '@/lib/prompt-cache-optimizer';
import { useCharacterStore } from '@/stores/useCharacterStore';
import { useChatStore } from '@/stores/useChatStore';
import { useConnectionStore } from '@/stores/useConnectionStore';
import { useGenerationStore } from '@/stores/useGenerationStore';
import { usePersonaStore } from '@/stores/usePersonaStore';
import { useScriptsStore } from '@/stores/useScriptsStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';
import { useWorldInfoStore } from '@/stores/useWorldInfoStore';
import { WelcomeScreen } from '@/components/WelcomeScreen';
import { ChatViewport } from '@/components/chat/ChatViewport';
import { ChatManagerModal } from '@/components/chat/ChatManagerModal';
import { LorebookInspectorModal } from '@/components/chat/LorebookInspectorModal';
import { PromptCacheModal } from '@/components/chat/PromptCacheModal';
import { PromptItemizationModal } from '@/components/chat/PromptItemizationModal';
import { AiConfigDrawer } from '@/components/drawers/AiConfigDrawer';
import { ApiConnectionsDrawer } from '@/components/drawers/ApiConnectionsDrawer';
import { CharactersDrawer } from '@/components/drawers/CharactersDrawer';
import { FormattingDrawer } from '@/components/drawers/FormattingDrawer';
import { PersonaDrawer } from '@/components/drawers/PersonaDrawer';
import { ScriptsDrawer } from '@/components/drawers/ScriptsDrawer';
import { WorldInfoDrawer } from '@/components/drawers/WorldInfoDrawer';
import styles from './StudioBootstrap.module.css';

interface NavDrawerItem {
    id: DrawerId;
    domId: string;
    label: string;
    milestone: string;
    icon: React.ComponentType<{ size?: number; 'aria-hidden'?: boolean }>;
}

const NAV_ITEMS: NavDrawerItem[] = [
    { id: 'ai-config', domId: 'ai-config-button', label: 'AI Settings', milestone: 'Active', icon: SlidersHorizontal },
    { id: 'api-connections', domId: 'sys-settings-button', label: 'API', milestone: 'Active', icon: Plug },
    { id: 'formatting', domId: 'advanced-formatting-button', label: 'Formatting', milestone: 'Active', icon: Type },
    { id: 'scripts', domId: 'Scripts-SP-button', label: 'Scripts', milestone: 'Active', icon: Code2 },
    { id: 'world-info', domId: 'WI-SP-button', label: 'World Info', milestone: 'Active', icon: BookOpen },
    { id: 'user-settings', domId: 'user-settings-button', label: 'Settings', milestone: 'Active', icon: Settings },
    { id: 'extensions', domId: 'extensions-settings-button', label: 'Extensions', milestone: 'Milestone 4', icon: Puzzle },
    { id: 'personas', domId: 'persona-management-button', label: 'Persona', milestone: 'Active', icon: UserCircle2 },
    { id: 'characters', domId: 'rightNavHolder', label: 'Characters', milestone: 'Active', icon: Users },
];

const UI_STYLE_OPTIONS: { id: UiStyle; label: string; summary: string }[] = [
    { id: 'classic', label: 'Classic', summary: 'Compact top icon bar matching original SillyTavern.' },
    { id: 'enhanced', label: 'Enhanced', summary: 'Labeled navigation bar, quick search, bottom-right toasts.' },
    { id: 'sidebar', label: 'Sidebar', summary: 'Enhanced layout with left navigation rail on wide screens.' },
];

export function StudioBootstrap() {
    const router = useRouter();
    const bootstrapStatus = useUiStore((s) => s.bootstrapStatus);
    const bootstrapError = useUiStore((s) => s.bootstrapError);
    const version = useUiStore((s) => s.version);
    const currentUser = useUiStore((s) => s.currentUser);
    const activeDrawer = useUiStore((s) => s.activeDrawer);
    const searchOpen = useUiStore((s) => s.searchOpen);
    const mobileNavOpen = useUiStore((s) => s.mobileNavOpen);
    const setBootstrapState = useUiStore((s) => s.setBootstrapState);
    const setServerInfo = useUiStore((s) => s.setServerInfo);
    const toggleDrawer = useUiStore((s) => s.toggleDrawer);
    const closeDrawer = useUiStore((s) => s.closeDrawer);
    const setSearchOpen = useUiStore((s) => s.setSearchOpen);
    const setMobileNavOpen = useUiStore((s) => s.setMobileNavOpen);
    const pushToast = useUiStore((s) => s.pushToast);

    const saving = useSettingsStore((s) => s.saving);
    const saveError = useSettingsStore((s) => s.saveError);
    const powerUser = useSettingsStore((s) => s.powerUser);
    const themes = useSettingsStore((s) => s.themes);
    const enableAccounts = useSettingsStore((s) => s.enableAccounts);
    const loadFromServer = useSettingsStore((s) => s.loadFromServer);
    const setUiStyle = useSettingsStore((s) => s.setUiStyle);
    const setBasicMode = useSettingsStore((s) => s.setBasicMode);
    const applyThemePreset = useSettingsStore((s) => s.applyThemePreset);
    const updatePowerUser = useSettingsStore((s) => s.updatePowerUser);

    const loadAllCharacters = useCharacterStore((s) => s.loadAll);
    const importDroppedFiles = useCharacterStore((s) => s.importDroppedFiles);
    const loadPersonaAvatars = usePersonaStore((s) => s.loadAvatars);

    const chatMode = useChatStore((s) => s.mode);
    const loadRecentChats = useChatStore((s) => s.loadRecentChats);
    const closeToWelcome = useChatStore((s) => s.closeToWelcome);

    const [searchQuery, setSearchQuery] = useState('');
    const [dragDepth, setDragDepth] = useState(0);
    const [, setLocaleTick] = useState(0);

    const uiStyle: UiStyle = powerUser.ui_style ?? 'classic';
    const basicMode = Boolean(powerUser.ui_basic_settings);
    const isModern = uiStyle === 'enhanced' || uiStyle === 'sidebar';

    useEffect(() => {
        return subscribeLocaleChange(() => setLocaleTick((n) => n + 1));
    }, []);

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyK') {
                const target = e.target as HTMLElement | null;
                if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
                e.preventDefault();
                setSearchOpen(!useUiStore.getState().searchOpen);
                return;
            }
            if (e.key === 'Escape') {
                if (useUiStore.getState().searchOpen) {
                    setSearchOpen(false);
                } else if (useLorebookInspectorStore.getState().open) {
                    useLorebookInspectorStore.getState().setOpen(false);
                } else if (usePromptCacheStore.getState().dashboardOpen) {
                    usePromptCacheStore.getState().setDashboardOpen(false);
                } else if (useGenerationStore.getState().itemizationOpen) {
                    useGenerationStore.getState().setItemizationOpen(false);
                } else if (useUiStore.getState().chatManagerOpen) {
                    useUiStore.getState().setChatManagerOpen(false);
                } else if (useUiStore.getState().activeDrawer) {
                    closeDrawer();
                }
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [closeDrawer, setSearchOpen]);

    const runBootstrap = async () => {
        setBootstrapState('loading', null);
        try {
            installSillyTavernBridge();
            initMilestone3Hooks();
            await ensureCsrfToken(true);
            await initLocales();

            const user = await fetchCurrentUser();
            if (!user) {
                setBootstrapState('unauthenticated', null);
                router.replace('/login');
                return;
            }

            await loadFromServer();
            const [ver, scriptList] = await Promise.all([
                fetchVersion().catch(() => null),
                fetchScriptsList().catch(() => []),
                useConnectionStore.getState().loadSecrets(),
                useWorldInfoStore.getState().loadBookList(),
                useScriptsStore.getState().loadAll(),
                loadAllCharacters(),
                loadPersonaAvatars(),
                loadRecentChats(),
            ]);

            setServerInfo({
                version: ver,
                currentUser: user,
                scripts: scriptList,
            });

            setBootstrapState('ready', null);
            await eventSource.emit(event_types.APP_INITIALIZED);
            await eventSource.emit(event_types.APP_READY);
        } catch (error) {
            if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
                setBootstrapState('unauthenticated', null);
                router.replace('/login');
                return;
            }
            const msg = error instanceof Error ? error.message : String(error);
            setBootstrapState('error', msg);
        }
    };

    useEffect(() => {
        void runBootstrap();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const filteredNav = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return NAV_ITEMS;
        return NAV_ITEMS.filter(
            (item) =>
                item.label.toLowerCase().includes(q) ||
                item.id.toLowerCase().includes(q) ||
                item.milestone.toLowerCase().includes(q),
        );
    }, [searchQuery]);

    const handleLogout = async () => {
        try {
            await logoutUser();
            router.replace('/login?noauto=1');
        } catch (error) {
            pushToast('error', error instanceof Error ? error.message : 'Logout failed', 'Account');
        }
    };

    const handleThemeSelect = (themeName: string) => {
        applyThemePreset(themeName);
        pushToast('success', `Applied theme "${themeName}"`, 'UI Theme');
    };

    const handleStyleSelect = (nextStyle: UiStyle) => {
        setUiStyle(nextStyle);
        pushToast('info', `Interface style set to ${nextStyle}`, 'UX+');
    };

    const handleLanguageSelect = async (lang: string) => {
        await setLanguage(lang);
        pushToast('info', `Language switched to ${lang || 'Browser default'}`, 'Localization');
    };

    const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
        setDragDepth((d) => d + 1);
    };

    const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
    };

    const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
        setDragDepth((d) => Math.max(0, d - 1));
    };

    const handleDrop = (e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        setDragDepth(0);
        const files = Array.from(e.dataTransfer?.files ?? []);
        if (files.length > 0) {
            void importDroppedFiles(files, { allowLorebooks: true });
        }
    };

    const languages = getAvailableLanguages();
    const activeLocale = getCurrentLocale();

    const shellClassName = [
        styles.shell,
        uiStyle === 'sidebar' ? styles.shellSidebar : '',
        uiStyle === 'enhanced' ? styles.shellEnhanced : '',
    ]
        .filter(Boolean)
        .join(' ');

    return (
        <div
            className={shellClassName}
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
        >
            <header className={styles.navBar} id="top-settings-holder" aria-label="Workspace navigation">
                <div className={styles.navHeader}>
                    <button
                        type="button"
                        className={styles.mobileMenuBtn}
                        onClick={() => setMobileNavOpen(!mobileNavOpen)}
                        aria-label="Toggle navigation menu"
                        aria-expanded={mobileNavOpen}
                    >
                        <Menu size={18} aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        className={styles.brandBtn}
                        onClick={closeToWelcome}
                        title="Return to Welcome Screen"
                    >
                        SillyTavern <span className={styles.brandTag}>UX+</span>
                    </button>
                </div>

                <nav
                    className={`${styles.navItems} ${mobileNavOpen ? styles.navItemsOpen : ''}`}
                    aria-label="Primary drawers"
                >
                    {NAV_ITEMS.map((item) => {
                        const Icon = item.icon;
                        const isActive = activeDrawer === item.id;
                        return (
                            <button
                                key={item.id}
                                id={item.domId}
                                type="button"
                                className={`${styles.navButton} ${isActive ? styles.navButtonActive : ''}`}
                                onClick={() => toggleDrawer(item.id)}
                                title={translate(item.label)}
                                aria-pressed={isActive}
                            >
                                <Icon size={18} aria-hidden={true} />
                                {isModern && (
                                    <span className={styles.navLabel}>{translate(item.label)}</span>
                                )}
                            </button>
                        );
                    })}
                </nav>

                <div className={styles.navFooter}>
                    {isModern && (
                        <button
                            id="ux_settings_search_button"
                            type="button"
                            className={styles.searchTrigger}
                            onClick={() => setSearchOpen(true)}
                            title="Search panels and settings (Ctrl+K)"
                        >
                            <Search size={15} aria-hidden="true" />
                            <span>Search</span>
                            <kbd className={styles.kbd}>Ctrl+K</kbd>
                        </button>
                    )}
                    <a href="/legacy" className={styles.legacyLink} title="Open legacy SillyTavern UI">
                        <ExternalLink size={14} aria-hidden="true" />
                        {isModern && <span>Legacy UI</span>}
                    </a>
                </div>
            </header>

            <div className={styles.workspace}>
                {activeDrawer && (
                    <aside className={styles.drawerPanel} aria-label="Active drawer">
                        <div className={styles.drawerHeader}>
                            <h2 className={styles.drawerTitle}>
                                {translate(NAV_ITEMS.find((i) => i.id === activeDrawer)?.label ?? 'Panel')}
                            </h2>
                            <button
                                type="button"
                                className={styles.iconBtn}
                                onClick={closeDrawer}
                                aria-label="Close panel"
                            >
                                <X size={16} aria-hidden="true" />
                            </button>
                        </div>

                        {activeDrawer === 'ai-config' ? (
                            <div className={styles.drawerBody}>
                                <AiConfigDrawer />
                            </div>
                        ) : activeDrawer === 'api-connections' ? (
                            <div className={styles.drawerBody}>
                                <ApiConnectionsDrawer />
                            </div>
                        ) : activeDrawer === 'formatting' ? (
                            <div className={styles.drawerBody}>
                                <FormattingDrawer />
                            </div>
                        ) : activeDrawer === 'scripts' ? (
                            <div className={styles.drawerBody}>
                                <ScriptsDrawer />
                            </div>
                        ) : activeDrawer === 'world-info' ? (
                            <div className={styles.drawerBody}>
                                <WorldInfoDrawer />
                            </div>
                        ) : activeDrawer === 'characters' ? (
                            <div className={styles.drawerBody}>
                                <CharactersDrawer />
                            </div>
                        ) : activeDrawer === 'personas' ? (
                            <div className={styles.drawerBody}>
                                <PersonaDrawer />
                            </div>
                        ) : activeDrawer === 'user-settings' ? (
                            <div className={styles.drawerBody}>
                                <section id="ux-style-block" className={styles.settingGroup}>
                                    <h3 className={styles.groupHeading}>{translate('Interface style')}</h3>
                                    <div id="ux_style_switch" className={styles.styleGrid} role="radiogroup" aria-label="Interface style">
                                        {UI_STYLE_OPTIONS.map((option) => {
                                            const selected = uiStyle === option.id;
                                            return (
                                                <button
                                                    key={option.id}
                                                    type="button"
                                                    role="radio"
                                                    aria-checked={selected}
                                                    className={`${styles.styleOption} ${selected ? styles.styleOptionActive : ''}`}
                                                    onClick={() => handleStyleSelect(option.id)}
                                                >
                                                    <span className={styles.styleOptionHeader}>
                                                        <span>{option.label}</span>
                                                        {selected && <Check size={14} aria-hidden="true" />}
                                                    </span>
                                                    <span className={styles.styleOptionDesc}>{option.summary}</span>
                                                </button>
                                            );
                                        })}
                                    </div>

                                    <label className={styles.checkboxRow}>
                                        <input
                                            type="checkbox"
                                            checked={basicMode}
                                            onChange={(e) => setBasicMode(e.target.checked)}
                                        />
                                        <span>Basic settings view (hide advanced controls)</span>
                                    </label>

                                    {powerUser.ui_checklist_dismissed && (
                                        <button
                                            type="button"
                                            className={styles.secondaryBtn}
                                            onClick={() => updatePowerUser({ ui_checklist_dismissed: false })}
                                        >
                                            Show welcome getting-started card
                                        </button>
                                    )}
                                </section>

                                <section className={styles.settingGroup}>
                                    <h3 className={styles.groupHeading}>{translate('UI Theme')}</h3>
                                    <label className={styles.field}>
                                        <span className={styles.fieldLabel}>Theme preset ({themes.length} loaded)</span>
                                        <select
                                            className={styles.select}
                                            value={powerUser.theme ?? ''}
                                            onChange={(e) => handleThemeSelect(e.target.value)}
                                        >
                                            {!powerUser.theme && <option value="">Current colors</option>}
                                            {themes.map((theme) => (
                                                <option key={theme.name} value={theme.name}>
                                                    {theme.name}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                </section>

                                <section className={styles.settingGroup}>
                                    <h3 className={styles.groupHeading}>Language</h3>
                                    <label className={styles.field}>
                                        <span className={styles.fieldLabel}>Interface locale</span>
                                        <select
                                            className={styles.select}
                                            value={activeLocale}
                                            onChange={(e) => void handleLanguageSelect(e.target.value)}
                                        >
                                            <option value="en">English (Default)</option>
                                            {languages.map((lang) => (
                                                <option key={lang.lang} value={lang.lang}>
                                                    {lang.display}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                </section>

                                <section className={styles.settingGroup}>
                                    <h3 className={styles.groupHeading}>Account</h3>
                                    <div className={styles.accountCard}>
                                        <div>
                                            <div className={styles.accountName}>{currentUser?.name ?? 'User'}</div>
                                            <div className={styles.accountMeta}>
                                                @{currentUser?.handle ?? 'default-user'}
                                                {currentUser?.admin ? ' · Admin' : ''}
                                            </div>
                                        </div>
                                        {enableAccounts && (
                                            <button
                                                type="button"
                                                className={styles.secondaryBtn}
                                                onClick={() => void handleLogout()}
                                            >
                                                <LogOut size={14} aria-hidden="true" />
                                                Sign out
                                            </button>
                                        )}
                                    </div>
                                </section>

                                <div className={styles.saveStatus}>
                                    <div>
                                        {saving
                                            ? 'Saving settings...'
                                            : saveError
                                                ? `Save error: ${saveError}`
                                                : `SillyTavern ${version?.pkgVersion ?? '1.20.1'} · synced`}
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className={styles.drawerBody}>
                                <p className={styles.placeholderCopy}>
                                    This drawer is wired into the studio shell and scheduled for{' '}
                                    <strong>{NAV_ITEMS.find((i) => i.id === activeDrawer)?.milestone}</strong>.
                                    Need it now? Open <a href="/legacy">Legacy UI</a> while migration progresses.
                                </p>
                            </div>
                        )}
                    </aside>
                )}

                <main className={styles.mainArea}>
                    {bootstrapStatus === 'loading' && (
                        <div className={styles.stageCenter}>
                            <div className={styles.statusPanel} role="status">
                                <RefreshCw size={20} className={styles.spin} aria-hidden="true" />
                                <div>
                                    <h1 className={styles.stageTitle}>Connecting to SillyTavern backend...</h1>
                                    <p className={styles.stageSubtitle}>
                                        Loading settings, characters, personas, and recent chats.
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}

                    {bootstrapStatus === 'error' && (
                        <div className={styles.stageCenter}>
                            <div className={styles.errorPanel} role="alert">
                                <h1 className={styles.stageTitle}>Backend connection failed</h1>
                                <p className={styles.stageSubtitle}>{bootstrapError}</p>
                                <button
                                    type="button"
                                    className={styles.primaryBtn}
                                    onClick={() => void runBootstrap()}
                                >
                                    Retry connection
                                </button>
                            </div>
                        </div>
                    )}

                    {bootstrapStatus === 'ready' && (
                        chatMode === 'welcome' ? <WelcomeScreen /> : <ChatViewport />
                    )}
                </main>
            </div>

            <ChatManagerModal />
            <PromptItemizationModal />
            <LorebookInspectorModal />
            <PromptCacheModal />

            {dragDepth > 0 && (
                <div className={styles.dropOverlay} aria-hidden="true">
                    <div className={styles.dropCard}>
                        <Upload size={28} />
                        <span>Drop character cards (PNG, JSON, YAML, CharX, BYAF) or lorebooks to import</span>
                    </div>
                </div>
            )}

            {searchOpen && (
                <div
                    className={styles.modalBackdrop}
                    role="dialog"
                    aria-modal="true"
                    aria-label="Quick jump search"
                    onClick={(e) => {
                        if (e.target === e.currentTarget) setSearchOpen(false);
                    }}
                >
                    <div className={styles.modalCard}>
                        <div className={styles.searchBar}>
                            <Search size={16} aria-hidden="true" />
                            <input
                                type="search"
                                className={styles.searchInput}
                                placeholder="Jump to a drawer or setting..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                autoFocus
                            />
                            <button
                                type="button"
                                className={styles.iconBtn}
                                onClick={() => setSearchOpen(false)}
                                aria-label="Close search"
                            >
                                <X size={16} aria-hidden="true" />
                            </button>
                        </div>
                        <div className={styles.searchResults}>
                            {filteredNav.map((item) => {
                                const Icon = item.icon;
                                return (
                                    <button
                                        key={item.id}
                                        type="button"
                                        className={styles.searchResultRow}
                                        onClick={() => {
                                            toggleDrawer(item.id);
                                            setSearchOpen(false);
                                            setSearchQuery('');
                                        }}
                                    >
                                        <Icon size={16} aria-hidden={true} />
                                        <span className={styles.searchResultLabel}>{translate(item.label)}</span>
                                        <span className={styles.searchResultMeta}>{item.milestone}</span>
                                    </button>
                                );
                            })}
                            {filteredNav.length === 0 && (
                                <p className={styles.emptySearch}>No matching panels.</p>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
