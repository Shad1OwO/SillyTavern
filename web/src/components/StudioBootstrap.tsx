'use client';

import { useEffect, useMemo, useState } from 'react';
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
} from 'lucide-react';
import type { DrawerId, UiStyle } from '@/types/sillytavern';
import {
    ApiError,
    ensureCsrfToken,
    fetchCharactersList,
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
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';
import styles from './StudioBootstrap.module.css';

interface NavDrawerItem {
    id: DrawerId;
    domId: string;
    label: string;
    milestone: string;
    icon: React.ComponentType<{ size?: number; 'aria-hidden'?: boolean }>;
}

const NAV_ITEMS: NavDrawerItem[] = [
    { id: 'ai-config', domId: 'ai-config-button', label: 'AI Settings', milestone: 'Milestone 2', icon: SlidersHorizontal },
    { id: 'api-connections', domId: 'sys-settings-button', label: 'API', milestone: 'Milestone 2', icon: Plug },
    { id: 'formatting', domId: 'advanced-formatting-button', label: 'Formatting', milestone: 'Milestone 2', icon: Type },
    { id: 'scripts', domId: 'Scripts-SP-button', label: 'Scripts', milestone: 'Milestone 3', icon: Code2 },
    { id: 'world-info', domId: 'WI-SP-button', label: 'World Info', milestone: 'Milestone 3', icon: BookOpen },
    { id: 'user-settings', domId: 'user-settings-button', label: 'Settings', milestone: 'Active', icon: Settings },
    { id: 'extensions', domId: 'extensions-settings-button', label: 'Extensions', milestone: 'Milestone 4', icon: Puzzle },
    { id: 'personas', domId: 'persona-management-button', label: 'Persona', milestone: 'Milestone 1', icon: UserCircle2 },
    { id: 'characters', domId: 'rightNavHolder', label: 'Characters', milestone: 'Milestone 1', icon: Users },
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
    const characters = useUiStore((s) => s.characters);
    const scripts = useUiStore((s) => s.scripts);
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

    const settingsLoaded = useSettingsStore((s) => s.loaded);
    const saving = useSettingsStore((s) => s.saving);
    const saveError = useSettingsStore((s) => s.saveError);
    const powerUser = useSettingsStore((s) => s.powerUser);
    const themes = useSettingsStore((s) => s.themes);
    const worldNames = useSettingsStore((s) => s.worldNames);
    const openaiPresetNames = useSettingsStore((s) => s.openaiPresetNames);
    const textgenPresetNames = useSettingsStore((s) => s.textgenPresetNames);
    const enableAccounts = useSettingsStore((s) => s.enableAccounts);
    const loadFromServer = useSettingsStore((s) => s.loadFromServer);
    const setUiStyle = useSettingsStore((s) => s.setUiStyle);
    const setBasicMode = useSettingsStore((s) => s.setBasicMode);
    const applyThemePreset = useSettingsStore((s) => s.applyThemePreset);

    const [searchQuery, setSearchQuery] = useState('');
    const [, setLocaleTick] = useState(0);

    const uiStyle: UiStyle = powerUser.ui_style ?? 'classic';
    const basicMode = Boolean(powerUser.ui_basic_settings);
    const isModern = uiStyle === 'enhanced' || uiStyle === 'sidebar';

    useEffect(() => {
        return subscribeLocaleChange(() => setLocaleTick((n) => n + 1));
    }, []);

    // Keyboard shortcut: Ctrl+K / Cmd+K opens quick search, Escape closes modals/drawers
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
            await ensureCsrfToken(true);
            await initLocales();

            const user = await fetchCurrentUser();
            if (!user) {
                setBootstrapState('unauthenticated', null);
                router.replace('/login');
                return;
            }

            await loadFromServer();
            const [ver, chars, scriptList] = await Promise.all([
                fetchVersion().catch(() => null),
                fetchCharactersList().catch(() => []),
                fetchScriptsList().catch(() => []),
            ]);

            setServerInfo({
                version: ver,
                currentUser: user,
                characters: chars,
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
        <div className={shellClassName}>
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
                    <span className={styles.brand}>
                        SillyTavern <span className={styles.brandTag}>UX+</span>
                    </span>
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

                        {activeDrawer === 'user-settings' ? (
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
                                    {saving ? 'Saving settings...' : saveError ? `Save error: ${saveError}` : 'Settings synced with Express backend.'}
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

                <main className={styles.stage}>
                    <div className={styles.stageInner}>
                        {bootstrapStatus === 'loading' && (
                            <div className={styles.statusPanel} role="status">
                                <RefreshCw size={20} className={styles.spin} aria-hidden="true" />
                                <div>
                                    <h1 className={styles.stageTitle}>Connecting to SillyTavern backend...</h1>
                                    <p className={styles.stageSubtitle}>
                                        Initializing CSRF session, locales, SmartTheme variables, and settings.json.
                                    </p>
                                </div>
                            </div>
                        )}

                        {bootstrapStatus === 'error' && (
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
                        )}

                        {bootstrapStatus === 'ready' && (
                            <>
                                <header className={styles.stageHeader}>
                                    <div>
                                        <h1 className={styles.stageTitle}>SillyTavern UX+ Studio</h1>
                                        <p className={styles.stageSubtitle}>
                                            Next.js App Router frontend connected to Express backend{' '}
                                            <code>{version?.pkgVersion ?? '1.20.1'}</code>
                                            {version?.gitBranch ? ` (${version.gitBranch})` : ''}.
                                        </p>
                                    </div>
                                    <div className={styles.headerActions}>
                                        <button
                                            type="button"
                                            className={styles.primaryBtn}
                                            onClick={() => toggleDrawer('user-settings')}
                                        >
                                            <Settings size={15} aria-hidden="true" />
                                            Open Settings
                                        </button>
                                        <button
                                            type="button"
                                            className={styles.secondaryBtn}
                                            onClick={() => setSearchOpen(true)}
                                        >
                                            <Search size={15} aria-hidden="true" />
                                            Quick Jump
                                        </button>
                                    </div>
                                </header>

                                <section className={styles.metricsRow} aria-label="Backend state summary">
                                    <div className={styles.metricCell}>
                                        <span className={styles.metricLabel}>Characters</span>
                                        <span className={styles.metricValue}>{characters.length}</span>
                                    </div>
                                    <div className={styles.metricCell}>
                                        <span className={styles.metricLabel}>World Info</span>
                                        <span className={styles.metricValue}>{worldNames.length}</span>
                                    </div>
                                    <div className={styles.metricCell}>
                                        <span className={styles.metricLabel}>JS Scripts</span>
                                        <span className={styles.metricValue}>{scripts.length}</span>
                                    </div>
                                    <div className={styles.metricCell}>
                                        <span className={styles.metricLabel}>Presets</span>
                                        <span className={styles.metricValue}>
                                            {openaiPresetNames.length + textgenPresetNames.length}
                                        </span>
                                    </div>
                                    <div className={styles.metricCell}>
                                        <span className={styles.metricLabel}>UI Themes</span>
                                        <span className={styles.metricValue}>{themes.length}</span>
                                    </div>
                                </section>

                                <section className={styles.infoGrid} aria-label="Foundation status">
                                    <article className={styles.infoBlock}>
                                        <h2 className={styles.blockTitle}>Active session &amp; compatibility</h2>
                                        <dl className={styles.kvList}>
                                            <div>
                                                <dt>Account</dt>
                                                <dd>
                                                    {currentUser?.name ?? 'User'} (<code>@{currentUser?.handle ?? 'default-user'}</code>)
                                                </dd>
                                            </div>
                                            <div>
                                                <dt>UX+ Style</dt>
                                                <dd>
                                                    <code>{uiStyle}</code>
                                                    {basicMode ? ' · Basic' : ' · Advanced'}
                                                </dd>
                                            </div>
                                            <div>
                                                <dt>Active Theme</dt>
                                                <dd>{powerUser.theme || 'Default SmartTheme'}</dd>
                                            </div>
                                            <div>
                                                <dt>Settings Sync</dt>
                                                <dd>{settingsLoaded ? 'Loaded & preserving unknown keys' : 'Pending'}</dd>
                                            </div>
                                            <div>
                                                <dt>Extension Bridge</dt>
                                                <dd>
                                                    <code>window.SillyTavern.getContext()</code> ready
                                                </dd>
                                            </div>
                                        </dl>
                                    </article>

                                    <article className={styles.infoBlock}>
                                        <h2 className={styles.blockTitle}>Migration roadmap</h2>
                                        <ol className={styles.roadmap}>
                                            <li className={styles.roadmapDone}>
                                                <strong>Milestone 0</strong> — Next.js shell, Express proxy &amp; --nextUi mount, CSRF/Auth, SmartTheme engine, i18n, Zustand stores
                                            </li>
                                            <li>
                                                <strong>Milestone 1</strong> — Chat viewport, streaming, swipes, Character &amp; Group editors, Personas, UX+ Checklist
                                            </li>
                                            <li>
                                                <strong>Milestone 2</strong> — API Connections, Presets, Prompt Manager, Macros, STscript, Generate() pipeline
                                            </li>
                                            <li>
                                                <strong>Milestone 3</strong> — World Info, JS Scripts, Lorebook Inspector, Prompt Cache Optimizer
                                            </li>
                                            <li>
                                                <strong>Milestone 4–5</strong> — All 15 built-in extensions, embedded Backgrounds, third-party bridge &amp; cutover
                                            </li>
                                        </ol>
                                    </article>
                                </section>
                            </>
                        )}
                    </div>
                </main>
            </div>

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
