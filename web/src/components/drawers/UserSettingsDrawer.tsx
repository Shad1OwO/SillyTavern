'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
    Check,
    CheckSquare,
    Download,
    Image as ImageIcon,
    Lock,
    LogOut,
    Pencil,
    RefreshCw,
    Save,
    Shield,
    Sparkles,
    Trash2,
    Unlock,
    Upload,
    UserPlus,
} from 'lucide-react';
import type { PowerUserSettings, ThemePreset, UiStyle } from '@/types/sillytavern';
import { logoutUser } from '@/lib/api';
import { eventSource, event_types } from '@/lib/events';
import { getAvailableLanguages, getCurrentLocale, setLanguage, translate } from '@/lib/i18n';
import {
    adminCreateUser,
    adminMutateUser,
    changeCurrentUserName,
    changeCurrentUserPassword,
    deleteChatBackup,
    deleteDataMaidFiles,
    deleteThemePreset,
    downloadChatBackup,
    fetchAdminUsers,
    generateDataMaidReport,
    listChatBackups,
    saveMovingUiPreset,
    saveThemePreset,
    useBackgroundStore,
    type AdminUserItem,
    type BackgroundFitting,
    type ChatBackupItem,
    type DataMaidReport,
} from '@/stores/useBackgroundStore';
import { useChatStore } from '@/stores/useChatStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';
import styles from './UserSettingsDrawer.module.css';

type SettingsTab = 'appearance' | 'backgrounds' | 'tools' | 'account';

const UI_STYLE_OPTIONS: Array<{ id: UiStyle; label: string; summary: string }> = [
    { id: 'classic', label: 'Classic', summary: 'Compact top icon bar matching original SillyTavern.' },
    { id: 'enhanced', label: 'Enhanced', summary: 'Labeled navigation bar, quick search, bottom-right toasts.' },
    { id: 'sidebar', label: 'Sidebar', summary: 'Enhanced layout with left navigation rail on wide screens.' },
    { id: 'mobile', label: 'Mobile', summary: 'Bottom navigation bar and full-screen sheets.' },
];

const COLOR_FIELDS: Array<{ key: keyof PowerUserSettings; label: string; fallback: string }> = [
    { key: 'main_text_color', label: 'Main Text', fallback: '#dcdcd2' },
    { key: 'italics_text_color', label: 'Italics', fallback: '#919191' },
    { key: 'underline_text_color', label: 'Underline', fallback: '#bce7cf' },
    { key: 'quote_text_color', label: 'Quotes', fallback: '#e18a24' },
    { key: 'blur_tint_color', label: 'UI Surface', fallback: '#171717' },
    { key: 'chat_tint_color', label: 'Chat Tint', fallback: '#171717' },
    { key: 'user_mes_blur_tint_color', label: 'User Message', fallback: '#1f1f1f' },
    { key: 'bot_mes_blur_tint_color', label: 'AI Message', fallback: '#2c2c2c' },
    { key: 'shadow_color', label: 'Shadow', fallback: '#000000' },
    { key: 'border_color', label: 'Border', fallback: '#333333' },
];

function toHexColor(value: unknown, fallback: string): string {
    if (typeof value !== 'string') return fallback;
    const trimmed = value.trim();
    if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed;
    const m = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (m) {
        const hex = (n: string) => Math.min(255, Math.max(0, Number(n))).toString(16).padStart(2, '0');
        return `#${hex(m[1])}${hex(m[2])}${hex(m[3])}`;
    }
    return fallback;
}

export function UserSettingsDrawer() {
    const router = useRouter();
    const version = useUiStore((s) => s.version);
    const currentUser = useUiStore((s) => s.currentUser);
    const pushToast = useUiStore((s) => s.pushToast);
    const showInput = useUiStore((s) => s.showInput);
    const showConfirm = useUiStore((s) => s.showConfirm);

    const saving = useSettingsStore((s) => s.saving);
    const saveError = useSettingsStore((s) => s.saveError);
    const powerUser = useSettingsStore((s) => s.powerUser);
    const themes = useSettingsStore((s) => s.themes);
    const enableAccounts = useSettingsStore((s) => s.enableAccounts);
    const setUiStyle = useSettingsStore((s) => s.setUiStyle);
    const setBasicMode = useSettingsStore((s) => s.setBasicMode);
    const applyThemePreset = useSettingsStore((s) => s.applyThemePreset);
    const updatePowerUser = useSettingsStore((s) => s.updatePowerUser);

    const bgImages = useBackgroundStore((s) => s.images);
    const bgFolders = useBackgroundStore((s) => s.folders);
    const bgFolderMap = useBackgroundStore((s) => s.imageFolderMap);
    const activeBg = useBackgroundStore((s) => s.activeBg);
    const bgFitting = useBackgroundStore((s) => s.fitting);
    const bgLoading = useBackgroundStore((s) => s.loading);
    const bgBulkMode = useBackgroundStore((s) => s.bulkMode);
    const bgSelected = useBackgroundStore((s) => s.selectedFiles);
    const loadBackgrounds = useBackgroundStore((s) => s.loadBackgrounds);
    const applyBackground = useBackgroundStore((s) => s.applyBackground);
    const clearChatBackgroundLock = useBackgroundStore((s) => s.clearChatBackgroundLock);
    const setBgFitting = useBackgroundStore((s) => s.setFitting);
    const uploadBackgrounds = useBackgroundStore((s) => s.uploadBackgrounds);
    const deleteBackground = useBackgroundStore((s) => s.deleteBackground);
    const renameBackground = useBackgroundStore((s) => s.renameBackground);
    const toggleBgBulkMode = useBackgroundStore((s) => s.toggleBulkMode);
    const toggleBgSelect = useBackgroundStore((s) => s.toggleSelectFile);
    const deleteSelectedBackgrounds = useBackgroundStore((s) => s.deleteSelectedBackgrounds);

    const chatMode = useChatStore((s) => s.mode);
    const chatLockedBg = useChatStore((s) =>
        typeof s.metadata.custom_background === 'string' ? s.metadata.custom_background : '',
    );

    const [tab, setTab] = useState<SettingsTab>('appearance');
    const [bgSearch, setBgSearch] = useState('');
    const [bgFolderFilter, setBgFolderFilter] = useState('');
    const [backups, setBackups] = useState<ChatBackupItem[]>([]);
    const [loadingBackups, setLoadingBackups] = useState(false);
    const [maidReport, setMaidReport] = useState<DataMaidReport | null>(null);
    const [scanningMaid, setScanningMaid] = useState(false);
    const [adminUsers, setAdminUsers] = useState<AdminUserItem[]>([]);
    const [loadingUsers, setLoadingUsers] = useState(false);

    useEffect(() => {
        if (tab === 'backgrounds' && bgImages.length === 0) {
            void loadBackgrounds();
        }
    }, [tab, bgImages.length, loadBackgrounds]);

    const uiStyle: UiStyle = powerUser.ui_style ?? 'classic';
    const basicMode = Boolean(powerUser.ui_basic_settings);
    const languages = getAvailableLanguages();
    const activeLocale = getCurrentLocale();

    const handleSaveThemeAs = async () => {
        const name = await showInput({
            title: 'Save UI Theme',
            message: 'Theme name',
            defaultValue: powerUser.theme || 'Custom Theme',
            okText: 'Save',
        });
        if (!name?.trim()) return;
        try {
            const payload: ThemePreset = {
                name: name.trim(),
                main_text_color: powerUser.main_text_color,
                italics_text_color: powerUser.italics_text_color,
                underline_text_color: powerUser.underline_text_color,
                quote_text_color: powerUser.quote_text_color,
                blur_tint_color: powerUser.blur_tint_color,
                chat_tint_color: powerUser.chat_tint_color,
                user_mes_blur_tint_color: powerUser.user_mes_blur_tint_color,
                bot_mes_blur_tint_color: powerUser.bot_mes_blur_tint_color,
                shadow_color: powerUser.shadow_color,
                border_color: powerUser.border_color,
                blur_strength: powerUser.blur_strength,
                shadow_width: powerUser.shadow_width,
                font_scale: powerUser.font_scale,
                chat_width: powerUser.chat_width,
                avatar_style: powerUser.avatar_style,
                chat_display: powerUser.chat_display,
                fast_ui_mode: powerUser.fast_ui_mode,
                noShadows: powerUser.noShadows,
                custom_css: powerUser.custom_css,
            };
            await saveThemePreset(payload);
            updatePowerUser({ theme: name.trim() });
            pushToast('success', `Saved theme "${name.trim()}".`, 'UI Theme');
        } catch (error) {
            pushToast('error', error instanceof Error ? error.message : String(error), 'UI Theme');
        }
    };

    const handleDeleteTheme = async () => {
        if (!powerUser.theme) return;
        const ok = await showConfirm({
            title: 'Delete UI Theme',
            message: `Delete theme "${powerUser.theme}"? This action cannot be undone.`,
            okText: 'Delete',
            danger: true,
        });
        if (!ok) return;
        try {
            await deleteThemePreset(powerUser.theme);
            pushToast('info', `Deleted theme "${powerUser.theme}".`, 'UI Theme');
        } catch (error) {
            pushToast('error', error instanceof Error ? error.message : String(error), 'UI Theme');
        }
    };

    const handleExportTheme = () => {
        const name = powerUser.theme || 'theme';
        const blob = new Blob([JSON.stringify({ name, ...powerUser }, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${name}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    };

    const handleUploadBgClick = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.accept = 'image/*,video/*';
        input.onchange = () => {
            const files = Array.from(input.files ?? []);
            if (files.length > 0) void uploadBackgrounds(files);
        };
        input.click();
    };

    const handleLoadBackups = async () => {
        setLoadingBackups(true);
        try {
            const list = await listChatBackups();
            setBackups(list);
        } catch (error) {
            pushToast('error', error instanceof Error ? error.message : String(error), 'Chat Backups');
        } finally {
            setLoadingBackups(false);
        }
    };

    const handleScanDataMaid = async () => {
        setScanningMaid(true);
        try {
            const report = await generateDataMaidReport();
            setMaidReport(report);
        } catch (error) {
            pushToast('error', error instanceof Error ? error.message : String(error), 'Data Maid');
        } finally {
            setScanningMaid(false);
        }
    };

    const handleCleanDataMaid = async () => {
        const files = (maidReport?.unused ?? []).map((u) => u.path).filter(Boolean);
        if (files.length === 0) return;
        const ok = await showConfirm({
            title: 'Clean Unused Files',
            message: `Delete ${files.length} unused file(s)? This action cannot be undone.`,
            okText: 'Delete',
            danger: true,
        });
        if (!ok) return;
        try {
            await deleteDataMaidFiles(files);
            pushToast('success', `Removed ${files.length} unused file(s).`, 'Data Maid');
            await handleScanDataMaid();
        } catch (error) {
            pushToast('error', error instanceof Error ? error.message : String(error), 'Data Maid');
        }
    };

    const handleLoadAdminUsers = async () => {
        setLoadingUsers(true);
        try {
            const list = await fetchAdminUsers();
            setAdminUsers(list);
        } catch (error) {
            pushToast('error', error instanceof Error ? error.message : String(error), 'Users');
        } finally {
            setLoadingUsers(false);
        }
    };

    const handleCreateUser = async () => {
        const handle = await showInput({ title: 'Create User', message: 'Handle (URL-safe)', okText: 'Next' });
        if (!handle?.trim()) return;
        const name = await showInput({ title: 'Create User', message: 'Display name', defaultValue: handle.trim(), okText: 'Create' });
        if (!name?.trim()) return;
        try {
            await adminCreateUser({ handle: handle.trim(), name: name.trim(), admin: false });
            pushToast('success', `Created user "@${handle.trim()}".`, 'Users');
            await handleLoadAdminUsers();
        } catch (error) {
            pushToast('error', error instanceof Error ? error.message : String(error), 'Users');
        }
    };

    const filteredBackgrounds = bgImages.filter((item) => {
        if (bgSearch.trim() && !item.filename.toLowerCase().includes(bgSearch.trim().toLowerCase())) {
            return false;
        }
        if (bgFolderFilter) {
            const fids = bgFolderMap[item.filename] ?? [];
            if (!fids.includes(bgFolderFilter)) return false;
        }
        return true;
    });

    return (
        <div className={styles.root}>
            <div className={styles.tabBar} role="tablist" aria-label="Settings categories">
                <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'appearance'}
                    className={`${styles.tabBtn} ${tab === 'appearance' ? styles.tabBtnActive : ''}`}
                    onClick={() => setTab('appearance')}
                >
                    Appearance
                </button>
                <button
                    id="settings_tab_backgrounds"
                    type="button"
                    role="tab"
                    aria-selected={tab === 'backgrounds'}
                    className={`${styles.tabBtn} ${tab === 'backgrounds' ? styles.tabBtnActive : ''}`}
                    onClick={() => setTab('backgrounds')}
                >
                    Backgrounds
                </button>
                <button
                    id="settings_tab_tools"
                    type="button"
                    role="tab"
                    aria-selected={tab === 'tools'}
                    className={`${styles.tabBtn} ${tab === 'tools' ? styles.tabBtnActive : ''}`}
                    onClick={() => setTab('tools')}
                >
                    Tools
                </button>
                <button
                    id="settings_tab_account"
                    type="button"
                    role="tab"
                    aria-selected={tab === 'account'}
                    className={`${styles.tabBtn} ${tab === 'account' ? styles.tabBtnActive : ''}`}
                    onClick={() => setTab('account')}
                >
                    Account
                </button>
            </div>

            {tab === 'appearance' && (
                <>
                    <section id="ux-style-block" className={styles.section}>
                        <h3 className={styles.sectionHeading}>{translate('Interface style')}</h3>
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
                                        onClick={() => {
                                            setUiStyle(option.id);
                                            pushToast('info', `Interface style set to ${option.label}.`, 'UX+');
                                        }}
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

                    <section id="ux-mobile-block" className={styles.section}>
                        <h3 className={styles.sectionHeading}>{translate('Mobile')}</h3>

                        <label className={styles.checkboxRow}>
                            <input
                                id="ux_mobile_auto"
                                type="checkbox"
                                checked={powerUser.ui_mobile_auto !== false}
                                onChange={(e) => updatePowerUser({ ui_mobile_auto: e.target.checked })}
                            />
                            <span>{translate('Use Mobile layout on small screens')}</span>
                        </label>

                        <label className={styles.checkboxRow}>
                            <input
                                id="ux_mobile_swipe"
                                type="checkbox"
                                checked={powerUser.ui_mobile_swipe !== false}
                                onChange={(e) => updatePowerUser({ ui_mobile_swipe: e.target.checked })}
                            />
                            <span>{translate('Swipe messages to switch variants')}</span>
                        </label>

                        <label className={styles.checkboxRow}>
                            <input
                                id="ux_mobile_enter_to_send"
                                type="checkbox"
                                checked={Boolean(powerUser.ui_mobile_enter_to_send)}
                                onChange={(e) => updatePowerUser({ ui_mobile_enter_to_send: e.target.checked })}
                            />
                            <span>{translate('Send with Enter key')}</span>
                        </label>
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionHeader}>
                            <h3 className={styles.sectionHeading}>{translate('UI Theme')}</h3>
                            <div className={styles.actionRow}>
                                <button type="button" className={styles.iconBtn} onClick={() => void handleSaveThemeAs()} title="Save theme preset">
                                    <Save size={13} aria-hidden="true" />
                                </button>
                                <button type="button" className={styles.iconBtn} onClick={handleExportTheme} title="Export theme JSON">
                                    <Download size={13} aria-hidden="true" />
                                </button>
                                <button
                                    type="button"
                                    className={styles.dangerIconBtn}
                                    disabled={!powerUser.theme}
                                    onClick={() => void handleDeleteTheme()}
                                    title="Delete theme preset"
                                >
                                    <Trash2 size={13} aria-hidden="true" />
                                </button>
                            </div>
                        </div>

                        <label className={styles.field}>
                            <span className={styles.label}>Theme preset ({themes.length})</span>
                            <select
                                id="themes_select"
                                className={styles.select}
                                value={powerUser.theme ?? ''}
                                onChange={(e) => {
                                    applyThemePreset(e.target.value);
                                    pushToast('success', `Applied theme "${e.target.value}".`, 'UI Theme');
                                }}
                            >
                                {!powerUser.theme && <option value="">Current colors</option>}
                                {themes.map((theme) => (
                                    <option key={theme.name} value={theme.name}>
                                        {theme.name}
                                    </option>
                                ))}
                            </select>
                        </label>

                        {!basicMode && (
                            <div className={styles.colorGrid}>
                                {COLOR_FIELDS.map((cf) => {
                                    const rawVal = String(powerUser[cf.key] ?? cf.fallback);
                                    const hexVal = toHexColor(rawVal, cf.fallback);
                                    return (
                                        <div key={String(cf.key)} className={styles.colorItem}>
                                            <span className={styles.label}>{cf.label}</span>
                                            <div className={styles.colorInputRow}>
                                                <input
                                                    type="color"
                                                    className={styles.colorSwatch}
                                                    value={hexVal}
                                                    aria-label={cf.label}
                                                    onChange={(e) =>
                                                        updatePowerUser({ [cf.key]: e.target.value } as Partial<PowerUserSettings>)
                                                    }
                                                />
                                                <input
                                                    type="text"
                                                    className={styles.input}
                                                    value={rawVal}
                                                    onChange={(e) =>
                                                        updatePowerUser({ [cf.key]: e.target.value } as Partial<PowerUserSettings>)
                                                    }
                                                />
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </section>

                    <section className={styles.section}>
                        <h3 className={styles.sectionHeading}>Layout &amp; Typography</h3>

                        <div className={styles.sliderField}>
                            <div className={styles.sliderHeader}>
                                <span>Font Scale</span>
                                <span>{(powerUser.font_scale ?? 1).toFixed(2)}×</span>
                            </div>
                            <input
                                type="range"
                                className={styles.range}
                                min={0.7}
                                max={1.5}
                                step={0.05}
                                value={powerUser.font_scale ?? 1}
                                onChange={(e) => updatePowerUser({ font_scale: Number(e.target.value) })}
                            />
                        </div>

                        <div className={styles.sliderField}>
                            <div className={styles.sliderHeader}>
                                <span>Chat Width</span>
                                <span>{powerUser.chat_width ?? 50}vw</span>
                            </div>
                            <input
                                type="range"
                                className={styles.range}
                                min={30}
                                max={100}
                                step={2}
                                value={powerUser.chat_width ?? 50}
                                onChange={(e) => updatePowerUser({ chat_width: Number(e.target.value) })}
                            />
                        </div>

                        {!basicMode && (
                            <>
                                <div className={styles.sliderField}>
                                    <div className={styles.sliderHeader}>
                                        <span>Blur Strength</span>
                                        <span>{powerUser.blur_strength ?? 10}px</span>
                                    </div>
                                    <input
                                        type="range"
                                        className={styles.range}
                                        min={0}
                                        max={30}
                                        step={1}
                                        value={powerUser.blur_strength ?? 10}
                                        onChange={(e) => updatePowerUser({ blur_strength: Number(e.target.value) })}
                                    />
                                </div>

                                <div className={styles.sliderField}>
                                    <div className={styles.sliderHeader}>
                                        <span>Shadow Width</span>
                                        <span>{powerUser.shadow_width ?? 2}px</span>
                                    </div>
                                    <input
                                        type="range"
                                        className={styles.range}
                                        min={0}
                                        max={8}
                                        step={1}
                                        value={powerUser.shadow_width ?? 2}
                                        onChange={(e) => updatePowerUser({ shadow_width: Number(e.target.value) })}
                                    />
                                </div>

                                <div className={styles.row2}>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Avatar Style</span>
                                        <select
                                            className={styles.select}
                                            value={powerUser.avatar_style ?? 0}
                                            onChange={(e) => updatePowerUser({ avatar_style: Number(e.target.value) })}
                                        >
                                            <option value={0}>Round</option>
                                            <option value={1}>Rectangular</option>
                                            <option value={2}>Rounded rectangle</option>
                                            <option value={3}>Square</option>
                                        </select>
                                    </label>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Chat Style</span>
                                        <select
                                            className={styles.select}
                                            value={powerUser.chat_display ?? 0}
                                            onChange={(e) => updatePowerUser({ chat_display: Number(e.target.value) })}
                                        >
                                            <option value={0}>Default (Flat)</option>
                                            <option value={1}>Bubbles</option>
                                            <option value={2}>Document</option>
                                        </select>
                                    </label>
                                </div>
                            </>
                        )}

                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={Boolean(powerUser.fast_ui_mode)}
                                onChange={(e) => updatePowerUser({ fast_ui_mode: e.target.checked })}
                            />
                            <span>No blur effect (Fast UI)</span>
                        </label>
                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={Boolean(powerUser.noShadows)}
                                onChange={(e) => updatePowerUser({ noShadows: e.target.checked })}
                            />
                            <span>No text shadows</span>
                        </label>
                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={Boolean(powerUser.smooth_streaming)}
                                onChange={(e) => updatePowerUser({ smooth_streaming: e.target.checked })}
                            />
                            <span>Smooth streaming</span>
                        </label>

                        {!basicMode && (
                            <label className={styles.field}>
                                <span className={styles.label}>Custom CSS</span>
                                <textarea
                                    id="customCSS"
                                    className={styles.textarea}
                                    rows={4}
                                    placeholder="/* Custom CSS rules applied live */"
                                    value={powerUser.custom_css ?? ''}
                                    onChange={(e) => updatePowerUser({ custom_css: e.target.value })}
                                />
                            </label>
                        )}
                    </section>

                    <section className={styles.section}>
                        <h3 className={styles.sectionHeading}>Language</h3>
                        <select
                            className={styles.select}
                            value={activeLocale}
                            onChange={(e) => {
                                void setLanguage(e.target.value);
                                pushToast('info', `Language switched to ${e.target.value || 'English'}.`, 'Localization');
                            }}
                            aria-label="Interface locale"
                        >
                            <option value="en">English (Default)</option>
                            {languages.map((lang) => (
                                <option key={lang.lang} value={lang.lang}>
                                    {lang.display}
                                </option>
                            ))}
                        </select>
                    </section>
                </>
            )}

            {tab === 'backgrounds' && (
                <section className={styles.section}>
                    <div className={styles.sectionHeader}>
                        <h3 className={styles.sectionHeading}>Backgrounds ({bgImages.length})</h3>
                        <div className={styles.actionRow}>
                            <button
                                id="bg_upload_btn"
                                type="button"
                                className={styles.primaryBtn}
                                onClick={handleUploadBgClick}
                            >
                                <Upload size={13} aria-hidden="true" />
                                Upload
                            </button>
                            <button
                                type="button"
                                className={styles.iconBtn}
                                onClick={toggleBgBulkMode}
                                title="Bulk select backgrounds"
                                aria-pressed={bgBulkMode}
                            >
                                <CheckSquare size={14} aria-hidden="true" />
                            </button>
                            <button
                                type="button"
                                className={styles.iconBtn}
                                onClick={() => void loadBackgrounds()}
                                title="Refresh backgrounds"
                            >
                                <RefreshCw size={14} aria-hidden="true" />
                            </button>
                        </div>
                    </div>

                    <div className={styles.row2}>
                        <label className={styles.field}>
                            <span className={styles.label}>Fitting</span>
                            <select
                                className={styles.select}
                                value={bgFitting}
                                onChange={(e) => setBgFitting(e.target.value as BackgroundFitting)}
                            >
                                <option value="cover">Cover</option>
                                <option value="contain">Contain</option>
                                <option value="stretch">Stretch</option>
                                <option value="center">Center</option>
                            </select>
                        </label>
                        <label className={styles.field}>
                            <span className={styles.label}>Folder</span>
                            <select
                                className={styles.select}
                                value={bgFolderFilter}
                                onChange={(e) => setBgFolderFilter(e.target.value)}
                            >
                                <option value="">All folders</option>
                                {bgFolders.map((f) => (
                                    <option key={f.id} value={f.id}>
                                        {f.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                    </div>

                    <input
                        type="search"
                        className={styles.input}
                        placeholder="Filter backgrounds..."
                        value={bgSearch}
                        onChange={(e) => setBgSearch(e.target.value)}
                    />

                    <div className={styles.actionRow}>
                        <button
                            type="button"
                            className={styles.secondaryBtn}
                            disabled={!activeBg}
                            onClick={() => applyBackground('')}
                        >
                            <ImageIcon size={13} aria-hidden="true" />
                            Clear background
                        </button>
                        {chatMode !== 'welcome' && activeBg && (
                            <button
                                type="button"
                                className={styles.secondaryBtn}
                                onClick={() =>
                                    chatLockedBg
                                        ? void clearChatBackgroundLock()
                                        : applyBackground(activeBg, { lockToChat: true })
                                }
                            >
                                {chatLockedBg ? <Unlock size={13} aria-hidden="true" /> : <Lock size={13} aria-hidden="true" />}
                                {chatLockedBg ? 'Unlock from chat' : 'Lock to chat'}
                            </button>
                        )}
                        {bgBulkMode && bgSelected.length > 0 && (
                            <button
                                type="button"
                                className={styles.dangerBtn}
                                onClick={async () => {
                                    const ok = await showConfirm({
                                        title: 'Delete Backgrounds',
                                        message: `Delete ${bgSelected.length} selected background(s)?`,
                                        okText: 'Delete',
                                        danger: true,
                                    });
                                    if (ok) await deleteSelectedBackgrounds();
                                }}
                            >
                                <Trash2 size={13} aria-hidden="true" />
                                Delete ({bgSelected.length})
                            </button>
                        )}
                    </div>

                    {bgLoading ? (
                        <p className={styles.emptyHint}>Loading backgrounds...</p>
                    ) : filteredBackgrounds.length === 0 ? (
                        <p className={styles.emptyHint}>No backgrounds found.</p>
                    ) : (
                        <div className={styles.bgGrid}>
                            {filteredBackgrounds.map((item) => {
                                const isActive = activeBg === item.filename;
                                const isChecked = bgSelected.includes(item.filename);
                                return (
                                    <div
                                        key={item.filename}
                                        className={`${styles.bgCard} ${isActive ? styles.bgCardActive : ''}`}
                                    >
                                        <button
                                            type="button"
                                            className={styles.bgThumbBtn}
                                            onClick={() =>
                                                bgBulkMode
                                                    ? toggleBgSelect(item.filename)
                                                    : applyBackground(item.filename)
                                            }
                                            title={item.filename}
                                        >
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img
                                                src={`/thumbnail?type=bg&file=${encodeURIComponent(item.filename)}`}
                                                alt={item.filename}
                                                className={styles.bgThumbImg}
                                            />
                                        </button>
                                        <div className={styles.bgCardFooter}>
                                            {bgBulkMode && (
                                                <input
                                                    type="checkbox"
                                                    checked={isChecked}
                                                    onChange={() => toggleBgSelect(item.filename)}
                                                    aria-label={`Select ${item.filename}`}
                                                />
                                            )}
                                            <span className={styles.bgName}>{item.filename}</span>
                                            <button
                                                type="button"
                                                className={styles.iconBtn}
                                                onClick={async () => {
                                                    const next = await showInput({
                                                        title: 'Rename Background',
                                                        message: 'New filename',
                                                        defaultValue: item.filename,
                                                        okText: 'Rename',
                                                    });
                                                    if (next) await renameBackground(item.filename, next);
                                                }}
                                                title="Rename"
                                                aria-label={`Rename ${item.filename}`}
                                            >
                                                <Pencil size={11} aria-hidden="true" />
                                            </button>
                                            <button
                                                type="button"
                                                className={styles.dangerIconBtn}
                                                onClick={async () => {
                                                    const ok = await showConfirm({
                                                        title: 'Delete Background',
                                                        message: `Delete "${item.filename}"?`,
                                                        okText: 'Delete',
                                                        danger: true,
                                                    });
                                                    if (ok) await deleteBackground(item.filename);
                                                }}
                                                title="Delete"
                                                aria-label={`Delete ${item.filename}`}
                                            >
                                                <Trash2 size={11} aria-hidden="true" />
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>
            )}

            {tab === 'tools' && (
                <>
                    <section className={styles.section}>
                        <h3 className={styles.sectionHeading}>Moving UI</h3>
                        <div className={styles.actionRow}>
                            <button
                                type="button"
                                className={styles.secondaryBtn}
                                onClick={async () => {
                                    const name = await showInput({
                                        title: 'Save Moving UI Preset',
                                        message: 'Preset name',
                                        defaultValue: 'Default',
                                        okText: 'Save',
                                    });
                                    if (!name?.trim()) return;
                                    try {
                                        await saveMovingUiPreset(name.trim(), {});
                                        pushToast('success', `Saved Moving UI preset "${name.trim()}".`, 'Moving UI');
                                    } catch (error) {
                                        pushToast('error', error instanceof Error ? error.message : String(error), 'Moving UI');
                                    }
                                }}
                            >
                                <Save size={13} aria-hidden="true" />
                                Save layout
                            </button>
                            <button
                                type="button"
                                className={styles.secondaryBtn}
                                onClick={() => {
                                    void eventSource.emit(event_types.MOVABLE_PANELS_RESET);
                                    pushToast('info', 'Reset movable panels.', 'Moving UI');
                                }}
                            >
                                Reset panels
                            </button>
                        </div>
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionHeader}>
                            <h3 className={styles.sectionHeading}>Chat Backups</h3>
                            <button
                                type="button"
                                className={styles.secondaryBtn}
                                disabled={loadingBackups}
                                onClick={() => void handleLoadBackups()}
                            >
                                <RefreshCw size={13} aria-hidden="true" />
                                {loadingBackups ? 'Loading...' : 'Load list'}
                            </button>
                        </div>

                        {backups.length === 0 ? (
                            <p className={styles.emptyHint}>Click Load list to browse automatic chat backups.</p>
                        ) : (
                            backups.slice(0, 20).map((b) => (
                                <div key={b.name} className={styles.listRow}>
                                    <div className={styles.listMain}>
                                        <span className={styles.listTitle}>{b.name}</span>
                                        {b.size != null && (
                                            <span className={styles.listSub}>{(b.size / 1024).toFixed(1)} KB</span>
                                        )}
                                    </div>
                                    <button
                                        type="button"
                                        className={styles.iconBtn}
                                        onClick={() => void downloadChatBackup(b.name)}
                                        title="Download backup"
                                    >
                                        <Download size={12} aria-hidden="true" />
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.dangerIconBtn}
                                        onClick={async () => {
                                            await deleteChatBackup(b.name);
                                            await handleLoadBackups();
                                        }}
                                        title="Delete backup"
                                    >
                                        <Trash2 size={12} aria-hidden="true" />
                                    </button>
                                </div>
                            ))
                        )}
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionHeader}>
                            <h3 className={styles.sectionHeading}>Data Maid</h3>
                            <button
                                id="data_maid_scan_btn"
                                type="button"
                                className={styles.secondaryBtn}
                                disabled={scanningMaid}
                                onClick={() => void handleScanDataMaid()}
                            >
                                <Sparkles size={13} aria-hidden="true" />
                                {scanningMaid ? 'Scanning...' : 'Scan unused files'}
                            </button>
                        </div>

                        {maidReport ? (
                            <>
                                <p className={styles.emptyHint}>
                                    Unused files found: <strong>{maidReport.unused?.length ?? 0}</strong>
                                </p>
                                {(maidReport.unused?.length ?? 0) > 0 && (
                                    <button
                                        type="button"
                                        className={styles.dangerBtn}
                                        onClick={() => void handleCleanDataMaid()}
                                    >
                                        <Trash2 size={13} aria-hidden="true" />
                                        Delete unused files
                                    </button>
                                )}
                            </>
                        ) : (
                            <p className={styles.emptyHint}>Scan for unreferenced uploads and orphaned assets.</p>
                        )}
                    </section>
                </>
            )}

            {tab === 'account' && (
                <>
                    <section className={styles.section}>
                        <h3 className={styles.sectionHeading}>Current Profile</h3>
                        <div className={styles.listRow}>
                            <div className={styles.listMain}>
                                <span className={styles.listTitle}>{currentUser?.name ?? 'User'}</span>
                                <span className={styles.listSub}>
                                    @{currentUser?.handle ?? 'default-user'}
                                    {currentUser?.admin ? ' · Admin' : ''}
                                </span>
                            </div>
                            {enableAccounts && (
                                <button
                                    type="button"
                                    className={styles.secondaryBtn}
                                    onClick={async () => {
                                        await logoutUser();
                                        router.replace('/login?noauto=1');
                                    }}
                                >
                                    <LogOut size={13} aria-hidden="true" />
                                    Sign out
                                </button>
                            )}
                        </div>

                        <div className={styles.actionRow}>
                            <button
                                type="button"
                                className={styles.secondaryBtn}
                                onClick={async () => {
                                    const next = await showInput({
                                        title: 'Change Display Name',
                                        message: 'New display name',
                                        defaultValue: currentUser?.name ?? '',
                                        okText: 'Save',
                                    });
                                    if (!next?.trim()) return;
                                    try {
                                        await changeCurrentUserName(next.trim());
                                        pushToast('success', 'Display name updated.', 'Account');
                                    } catch (error) {
                                        pushToast('error', error instanceof Error ? error.message : String(error), 'Account');
                                    }
                                }}
                            >
                                Change name
                            </button>
                            {enableAccounts && (
                                <button
                                    type="button"
                                    className={styles.secondaryBtn}
                                    onClick={async () => {
                                        const oldPw = await showInput({ title: 'Change Password', message: 'Current password', okText: 'Next' });
                                        if (oldPw === null) return;
                                        const newPw = await showInput({ title: 'Change Password', message: 'New password', okText: 'Update' });
                                        if (!newPw) return;
                                        try {
                                            await changeCurrentUserPassword(oldPw, newPw);
                                            pushToast('success', 'Password updated.', 'Account');
                                        } catch (error) {
                                            pushToast('error', error instanceof Error ? error.message : String(error), 'Account');
                                        }
                                    }}
                                >
                                    Change password
                                </button>
                            )}
                        </div>
                    </section>

                    {enableAccounts && currentUser?.admin && (
                        <section className={styles.section}>
                            <div className={styles.sectionHeader}>
                                <h3 className={styles.sectionHeading}>User Management</h3>
                                <div className={styles.actionRow}>
                                    <button type="button" className={styles.primaryBtn} onClick={() => void handleCreateUser()}>
                                        <UserPlus size={13} aria-hidden="true" />
                                        Create
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.iconBtn}
                                        disabled={loadingUsers}
                                        onClick={() => void handleLoadAdminUsers()}
                                        title="Load users"
                                    >
                                        <RefreshCw size={13} aria-hidden="true" />
                                    </button>
                                </div>
                            </div>

                            {adminUsers.map((u) => (
                                <div key={u.handle} className={styles.listRow}>
                                    <div className={styles.listMain}>
                                        <span className={styles.listTitle}>{u.name}</span>
                                        <span className={styles.listSub}>
                                            @{u.handle} · {u.admin ? 'Admin' : 'User'} · {u.enabled ? 'Enabled' : 'Disabled'}
                                        </span>
                                    </div>
                                    <button
                                        type="button"
                                        className={styles.iconBtn}
                                        onClick={async () => {
                                            await adminMutateUser(u.admin ? 'demote' : 'promote', u.handle);
                                            await handleLoadAdminUsers();
                                        }}
                                        title={u.admin ? 'Demote admin' : 'Promote to admin'}
                                    >
                                        <Shield size={12} aria-hidden="true" />
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.dangerIconBtn}
                                        onClick={async () => {
                                            const ok = await showConfirm({
                                                title: 'Delete User',
                                                message: `Delete account "@${u.handle}"?`,
                                                okText: 'Delete',
                                                danger: true,
                                            });
                                            if (ok) {
                                                await adminMutateUser('delete', u.handle);
                                                await handleLoadAdminUsers();
                                            }
                                        }}
                                        title="Delete user"
                                    >
                                        <Trash2 size={12} aria-hidden="true" />
                                    </button>
                                </div>
                            ))}
                        </section>
                    )}
                </>
            )}

            <div className={styles.statusFoot}>
                {saving
                    ? 'Saving settings...'
                    : saveError
                        ? `Save error: ${saveError}`
                        : `SillyTavern ${version?.pkgVersion ?? '1.20.1'} · synced`}
            </div>
        </div>
    );
}
