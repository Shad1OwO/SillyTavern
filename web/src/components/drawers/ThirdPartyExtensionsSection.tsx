'use client';

import { useEffect, useRef, useState } from 'react';
import {
    ChevronDown,
    ChevronRight,
    Download,
    GitBranch,
    Package,
    RefreshCw,
    Trash2,
} from 'lucide-react';
import {
    attachLegacyPortalsTo,
    useThirdPartyExtensionsStore,
    type ExtensionBranchInfo,
} from '@/lib/third-party-extensions';
import { useUiStore } from '@/stores/useUiStore';
import styles from './ExtensionsDrawer.module.css';

export function ThirdPartyExtensionsSection({ filterQuery }: { filterQuery: string }) {
    const extensions = useThirdPartyExtensionsStore((s) => s.extensions);
    const loading = useThirdPartyExtensionsStore((s) => s.loading);
    const installing = useThirdPartyExtensionsStore((s) => s.installing);
    const mutatingName = useThirdPartyExtensionsStore((s) => s.mutatingName);
    const discoverAndLoad = useThirdPartyExtensionsStore((s) => s.discoverAndLoad);
    const installExtension = useThirdPartyExtensionsStore((s) => s.installExtension);
    const updateExtension = useThirdPartyExtensionsStore((s) => s.updateExtension);
    const checkVersion = useThirdPartyExtensionsStore((s) => s.checkVersion);
    const fetchBranches = useThirdPartyExtensionsStore((s) => s.fetchBranches);
    const switchBranch = useThirdPartyExtensionsStore((s) => s.switchBranch);
    const deleteExtension = useThirdPartyExtensionsStore((s) => s.deleteExtension);
    const toggleExtensionDisabled = useThirdPartyExtensionsStore((s) => s.toggleExtensionDisabled);

    const currentUser = useUiStore((s) => s.currentUser);
    const showConfirm = useUiStore((s) => s.showConfirm);
    const pushToast = useUiStore((s) => s.pushToast);

    const [open, setOpen] = useState(false);
    const [repoUrl, setRepoUrl] = useState('');
    const [branchName, setBranchName] = useState('');
    const [installGlobal, setInstallGlobal] = useState(false);
    const [branchesByFolder, setBranchesByFolder] = useState<Record<string, ExtensionBranchInfo[]>>({});

    const portalHostRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        const el = portalHostRef.current;
        if (!el) return;
        return attachLegacyPortalsTo(el);
    }, []);

    const matches =
        !filterQuery.trim() ||
        'manage third-party extensions install git plugin'.includes(filterQuery.trim().toLowerCase()) ||
        extensions.some((ext) =>
            `${ext.name} ${ext.manifest?.display_name ?? ''} ${ext.manifest?.author ?? ''}`
                .toLowerCase()
                .includes(filterQuery.trim().toLowerCase()),
        );

    const handleInstall = async () => {
        if (!repoUrl.trim()) {
            pushToast('warning', 'Enter a Git repository URL first.', 'Install Extension');
            return;
        }
        const ok = await installExtension(repoUrl, {
            global: Boolean(currentUser?.admin && installGlobal),
            branch: branchName,
        });
        if (ok) {
            setRepoUrl('');
            setBranchName('');
        }
    };

    const handleLoadBranches = async (folderName: string, isGlobal: boolean) => {
        try {
            const list = await fetchBranches(folderName, isGlobal);
            setBranchesByFolder((prev) => ({ ...prev, [folderName]: list }));
        } catch (error) {
            pushToast('error', error instanceof Error ? error.message : String(error), 'Extensions');
        }
    };

    return (
        <>
            {matches && (
                <section className={styles.card} id="third_party_extensions_manager">
                    <button
                        type="button"
                        className={styles.cardHeader}
                        onClick={() => setOpen((v) => !v)}
                        aria-expanded={open}
                    >
                        <span className={styles.cardTitleGroup}>
                            <Package size={15} aria-hidden="true" />
                            <span className={styles.cardTitle}>Manage Extensions (3rd-Party)</span>
                            <span className={styles.badge}>{extensions.length}</span>
                        </span>
                        {open ? (
                            <ChevronDown size={15} aria-hidden="true" />
                        ) : (
                            <ChevronRight size={15} aria-hidden="true" />
                        )}
                    </button>

                    {open && (
                        <div className={styles.cardBody}>
                            <label className={styles.field}>
                                <span className={styles.label}>Install from Git URL</span>
                                <input
                                    type="url"
                                    className={styles.input}
                                    placeholder="https://github.com/user/extension-repo"
                                    value={repoUrl}
                                    onChange={(e) => setRepoUrl(e.target.value)}
                                />
                            </label>

                            <div className={styles.actionRow}>
                                <input
                                    type="text"
                                    className={styles.input}
                                    style={{ flex: 1 }}
                                    placeholder="Branch or tag (optional)"
                                    value={branchName}
                                    onChange={(e) => setBranchName(e.target.value)}
                                />
                                <button
                                    type="button"
                                    className={styles.primaryBtn}
                                    disabled={installing || !repoUrl.trim()}
                                    onClick={() => void handleInstall()}
                                >
                                    <Download size={13} aria-hidden="true" />
                                    {installing ? 'Installing...' : 'Install'}
                                </button>
                                <button
                                    type="button"
                                    className={styles.secondaryBtn}
                                    disabled={loading}
                                    onClick={() => void discoverAndLoad({ loadModules: false })}
                                    title="Refresh installed extensions"
                                    aria-label="Refresh installed extensions"
                                >
                                    <RefreshCw size={13} aria-hidden="true" />
                                </button>
                            </div>

                            {currentUser?.admin && (
                                <label className={styles.checkboxRow}>
                                    <input
                                        type="checkbox"
                                        checked={installGlobal}
                                        onChange={(e) => setInstallGlobal(e.target.checked)}
                                    />
                                    <span>Install globally for all users</span>
                                </label>
                            )}

                            <div className={styles.divider} />

                            {extensions.length === 0 ? (
                                <p className={styles.metaText}>
                                    No third-party extensions installed. Paste a Git repository URL above to install one.
                                </p>
                            ) : (
                                <div className={styles.list}>
                                    {extensions.map((ext) => {
                                        const isGlobal = ext.type === 'global';
                                        const busy = mutatingName === ext.folderName;
                                        const branches = branchesByFolder[ext.folderName];
                                        return (
                                            <div key={ext.name} className={styles.listItem}>
                                                <div className={styles.listItemHeader}>
                                                    <label className={styles.listItemTitle}>
                                                        <input
                                                            type="checkbox"
                                                            checked={!ext.disabled}
                                                            disabled={ext.nativeHandled}
                                                            onChange={() => toggleExtensionDisabled(ext.name)}
                                                        />
                                                        <span className={styles.truncate}>
                                                            {ext.manifest?.display_name || ext.folderName}
                                                        </span>
                                                    </label>
                                                    <span
                                                        className={`${styles.badge} ${ext.nativeHandled ? styles.badgeOn : ''}`}
                                                    >
                                                        {ext.nativeHandled ? 'Native UX+' : ext.type}
                                                    </span>
                                                </div>

                                                <p className={styles.metaText}>
                                                    {ext.manifest?.author ? `By ${ext.manifest.author}` : ext.folderName}
                                                    {ext.manifest?.version ? ` · v${ext.manifest.version}` : ''}
                                                    {ext.versionInfo?.currentBranchName
                                                        ? ` · ${ext.versionInfo.currentBranchName} (${ext.versionInfo.currentCommitHash.slice(0, 7)})`
                                                        : ''}
                                                </p>

                                                {ext.loadError && (
                                                    <p className={styles.metaText} style={{ color: 'var(--st-danger)' }}>
                                                        Load error: {ext.loadError}
                                                    </p>
                                                )}

                                                {!ext.nativeHandled && (
                                                    <div className={styles.actionRow}>
                                                        <button
                                                            type="button"
                                                            className={styles.secondaryBtn}
                                                            disabled={busy}
                                                            onClick={() => void updateExtension(ext.folderName, isGlobal)}
                                                        >
                                                            <RefreshCw size={12} aria-hidden="true" />
                                                            Update
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className={styles.secondaryBtn}
                                                            disabled={busy}
                                                            onClick={() => void checkVersion(ext.folderName, isGlobal)}
                                                        >
                                                            Check
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className={styles.secondaryBtn}
                                                            disabled={busy}
                                                            onClick={() => void handleLoadBranches(ext.folderName, isGlobal)}
                                                        >
                                                            <GitBranch size={12} aria-hidden="true" />
                                                            Branch
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className={styles.dangerIconBtn}
                                                            disabled={busy}
                                                            aria-label={`Uninstall ${ext.folderName}`}
                                                            title="Uninstall extension"
                                                            onClick={async () => {
                                                                const ok = await showConfirm({
                                                                    title: 'Uninstall Extension',
                                                                    message: `Remove "${ext.manifest?.display_name || ext.folderName}" from disk?`,
                                                                    okText: 'Uninstall',
                                                                    danger: true,
                                                                });
                                                                if (ok) await deleteExtension(ext.folderName, isGlobal);
                                                            }}
                                                        >
                                                            <Trash2 size={12} aria-hidden="true" />
                                                        </button>
                                                    </div>
                                                )}

                                                {branches && branches.length > 0 && (
                                                    <select
                                                        className={styles.select}
                                                        value={branches.find((b) => b.current)?.name ?? ''}
                                                        onChange={(e) => {
                                                            if (e.target.value) {
                                                                void switchBranch(ext.folderName, e.target.value, isGlobal);
                                                            }
                                                        }}
                                                        aria-label={`Switch branch for ${ext.folderName}`}
                                                    >
                                                        {branches.map((b) => (
                                                            <option key={b.name} value={b.name}>
                                                                {b.name} {b.current ? '(current)' : ''}
                                                            </option>
                                                        ))}
                                                    </select>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    )}
                </section>
            )}

            {/* Persistent legacy DOM mount portal for third-party extensions (#extensions_settings / #extensions_settings2 / #extensionsMenu) */}
            <div ref={portalHostRef} />
        </>
    );
}
