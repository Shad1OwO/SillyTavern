'use client';

/**
 * Third-party extension discovery, Git management (/api/extensions/*),
 * dynamic browser module loader, and persistent legacy DOM mount portals
 * (#extensions_settings, #extensions_settings2, #extensionsMenu).
 */

import { create } from 'zustand';
import { apiFetch, apiJson, ApiError } from '@/lib/api';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';

export interface ExtensionManifest {
    display_name?: string;
    loading_order?: number;
    requires?: string[];
    optional?: string[];
    js?: string;
    css?: string;
    author?: string;
    version?: string;
    homePage?: string;
    auto_update?: boolean;
    [key: string]: unknown;
}

export interface DiscoveredExtension {
    type: 'system' | 'local' | 'global';
    name: string;
    folderName: string;
    manifest: ExtensionManifest | null;
    nativeHandled: boolean;
    disabled: boolean;
    loaded: boolean;
    loadError: string | null;
    versionInfo?: {
        currentBranchName: string;
        currentCommitHash: string;
        isUpToDate: boolean;
        remoteUrl: string;
    };
}

export interface ExtensionBranchInfo {
    current: boolean;
    commit: string;
    name: string;
    label: string;
}

/**
 * Extensions bundled in public/scripts/extensions/third-party/ that are natively
 * reimplemented in the Next.js UX+ studio and should not load legacy jQuery entrypoints.
 */
const NATIVE_NEXT_EXTENSIONS = new Set<string>(['third-party/prompt-cache-optimizer']);

/* ---------- Persistent Legacy DOM Portals ---------- */

let portalRoot: HTMLDivElement | null = null;
let portalSettings1: HTMLDivElement | null = null;
let portalSettings2: HTMLDivElement | null = null;
let portalMenu: HTMLDivElement | null = null;
let offscreenHost: HTMLDivElement | null = null;

/**
 * Ensures `#extensions_settings`, `#extensions_settings2`, and `#extensionsMenu`
 * exist in the DOM right from bootstrap so third-party extensions that append
 * UI elements on load/APP_READY succeed even before the Extensions drawer is opened.
 */
export function ensureLegacyExtensionPortals(): {
    root: HTMLDivElement;
    settings1: HTMLDivElement;
    settings2: HTMLDivElement;
    menu: HTMLDivElement;
} | null {
    if (typeof document === 'undefined') return null;

    if (!portalRoot) {
        portalRoot = document.createElement('div');
        portalRoot.id = 'st_legacy_extension_portals';
        portalRoot.style.display = 'flex';
        portalRoot.style.flexDirection = 'column';
        portalRoot.style.gap = '8px';

        portalSettings1 = document.createElement('div');
        portalSettings1.id = 'extensions_settings';

        portalSettings2 = document.createElement('div');
        portalSettings2.id = 'extensions_settings2';

        portalMenu = document.createElement('div');
        portalMenu.id = 'extensionsMenu';

        portalRoot.appendChild(portalSettings1);
        portalRoot.appendChild(portalSettings2);
        portalRoot.appendChild(portalMenu);
    }

    if (!offscreenHost) {
        offscreenHost = document.createElement('div');
        offscreenHost.id = 'st_legacy_extension_offscreen';
        offscreenHost.style.display = 'none';
        offscreenHost.setAttribute('aria-hidden', 'true');
        document.body.appendChild(offscreenHost);
    }

    if (!portalRoot.parentElement) {
        offscreenHost.appendChild(portalRoot);
    }

    return {
        root: portalRoot,
        settings1: portalSettings1!,
        settings2: portalSettings2!,
        menu: portalMenu!,
    };
}

/**
 * Reparents the persistent legacy extension DOM portals into a visible container
 * inside ExtensionsDrawer while it is mounted.
 */
export function attachLegacyPortalsTo(container: HTMLElement): () => void {
    const portals = ensureLegacyExtensionPortals();
    if (!portals) return () => {};
    container.appendChild(portals.root);
    return () => {
        if (offscreenHost && portals.root.parentElement === container) {
            offscreenHost.appendChild(portals.root);
        }
    };
}

/* ---------- Module & CSS Injection ---------- */

const loadedExtensionModules = new Set<string>();
const loadedExtensionCss = new Set<string>();
const manifestRegistry = new Map<string, ExtensionManifest>();

export function getLoadedExtensionManifest(name: string): ExtensionManifest | undefined {
    return manifestRegistry.get(name) ?? manifestRegistry.get(`third-party/${name}`);
}

function getDisabledExtensionsList(): string[] {
    const ext = useSettingsStore.getState().extensionSettings;
    return Array.isArray(ext.disabledExtensions)
        ? ext.disabledExtensions.map((item) => String(item))
        : [];
}

function injectExtensionStylesheet(href: string): void {
    if (typeof document === 'undefined' || loadedExtensionCss.has(href)) return;
    loadedExtensionCss.add(href);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.dataset.stExtensionCss = href;
    document.head.appendChild(link);
}

async function fetchManifestSafe(extensionName: string): Promise<ExtensionManifest | null> {
    try {
        const res = await fetch(`/scripts/extensions/${extensionName}/manifest.json`, {
            credentials: 'same-origin',
            cache: 'no-store',
        });
        if (!res.ok) return null;
        const data = (await res.json()) as ExtensionManifest;
        if (data && typeof data === 'object' && !Array.isArray(data)) {
            manifestRegistry.set(extensionName, data);
            return data;
        }
        return null;
    } catch {
        return null;
    }
}

/* ---------- Zustand Store ---------- */

export interface ThirdPartyExtensionsState {
    extensions: DiscoveredExtension[];
    loading: boolean;
    installing: boolean;
    mutatingName: string | null;

    discoverAndLoad: (options?: { loadModules?: boolean }) => Promise<void>;
    installExtension: (url: string, options?: { global?: boolean; branch?: string }) => Promise<boolean>;
    updateExtension: (folderName: string, isGlobal: boolean) => Promise<boolean>;
    checkVersion: (folderName: string, isGlobal: boolean) => Promise<void>;
    fetchBranches: (folderName: string, isGlobal: boolean) => Promise<ExtensionBranchInfo[]>;
    switchBranch: (folderName: string, branch: string, isGlobal: boolean) => Promise<boolean>;
    deleteExtension: (folderName: string, isGlobal: boolean) => Promise<boolean>;
    toggleExtensionDisabled: (name: string) => void;
}

export const useThirdPartyExtensionsStore = create<ThirdPartyExtensionsState>((set, get) => ({
    extensions: [],
    loading: false,
    installing: false,
    mutatingName: null,

    discoverAndLoad: async ({ loadModules = true } = {}) => {
        ensureLegacyExtensionPortals();
        set({ loading: true });
        try {
            const res = await apiFetch('/api/extensions/discover', { method: 'GET' });
            if (!res.ok) {
                set({ loading: false });
                return;
            }
            const raw = (await res.json()) as Array<{ type: 'system' | 'local' | 'global'; name: string }>;
            const list = Array.isArray(raw) ? raw : [];
            const disabledList = new Set(getDisabledExtensionsList());

            const thirdPartyRaw = list.filter((item) => item.type === 'local' || item.type === 'global');

            const discovered: DiscoveredExtension[] = await Promise.all(
                thirdPartyRaw.map(async (item) => {
                    const folderName = item.name.replace(/^third-party\//, '');
                    const manifest = await fetchManifestSafe(item.name);
                    const nativeHandled = NATIVE_NEXT_EXTENSIONS.has(item.name);
                    return {
                        type: item.type,
                        name: item.name,
                        folderName,
                        manifest,
                        nativeHandled,
                        disabled: disabledList.has(item.name),
                        loaded: nativeHandled || loadedExtensionModules.has(item.name),
                        loadError: null,
                    };
                }),
            );

            discovered.sort((a, b) => {
                const orderA = typeof a.manifest?.loading_order === 'number' ? a.manifest.loading_order : 100;
                const orderB = typeof b.manifest?.loading_order === 'number' ? b.manifest.loading_order : 100;
                if (orderA !== orderB) return orderA - orderB;
                return a.name.localeCompare(b.name);
            });

            set({ extensions: discovered, loading: false });

            if (!loadModules) return;

            // Load enabled third-party extensions safely in loading_order
            for (const ext of discovered) {
                if (ext.disabled || ext.nativeHandled || loadedExtensionModules.has(ext.name)) continue;
                if (!ext.manifest) continue;

                try {
                    if (ext.manifest.css) {
                        const cssUrl = `/scripts/extensions/${ext.name}/${ext.manifest.css.replace(/^\/+/, '')}`;
                        injectExtensionStylesheet(cssUrl);
                    }
                    if (ext.manifest.js) {
                        const jsUrl = `/scripts/extensions/${ext.name}/${ext.manifest.js.replace(/^\/+/, '')}`;
                        loadedExtensionModules.add(ext.name);
                        await import(/* webpackIgnore: true */ jsUrl);
                    }
                    set((state) => ({
                        extensions: state.extensions.map((e) =>
                            e.name === ext.name ? { ...e, loaded: true, loadError: null } : e,
                        ),
                    }));
                } catch (error) {
                    const msg = error instanceof Error ? error.message : String(error);
                    console.warn(`[Extensions] Failed to load third-party extension "${ext.name}":`, error);
                    set((state) => ({
                        extensions: state.extensions.map((e) =>
                            e.name === ext.name ? { ...e, loaded: false, loadError: msg } : e,
                        ),
                    }));
                }
            }
        } catch (error) {
            console.warn('[Extensions] Discover failed:', error);
            set({ loading: false });
        }
    },

    installExtension: async (url, { global = false, branch = '' } = {}) => {
        const trimmed = url.trim();
        if (!trimmed) return false;
        set({ installing: true });
        try {
            const res = await apiFetch('/api/extensions/install', {
                method: 'POST',
                body: JSON.stringify({
                    url: trimmed,
                    global,
                    ...(branch.trim() ? { branch: branch.trim() } : {}),
                }),
            });
            if (!res.ok) {
                const msg = await res.text().catch(() => '');
                throw new ApiError(msg || `Install failed (${res.status})`, res.status);
            }
            const info = (await res.json()) as { display_name?: string; folderName?: string };
            useUiStore
                .getState()
                .pushToast('success', `Installed "${info.display_name || info.folderName || trimmed}".`, 'Extensions');
            await get().discoverAndLoad({ loadModules: true });
            return true;
        } catch (error) {
            useUiStore
                .getState()
                .pushToast('error', error instanceof Error ? error.message : String(error), 'Install Extension');
            return false;
        } finally {
            set({ installing: false });
        }
    },

    updateExtension: async (folderName, isGlobal) => {
        set({ mutatingName: folderName });
        try {
            const data = await apiJson<{ shortCommitHash?: string; isUpToDate?: boolean }>('/api/extensions/update', {
                extensionName: folderName,
                global: isGlobal,
            });
            useUiStore
                .getState()
                .pushToast(
                    'success',
                    data.isUpToDate
                        ? `"${folderName}" is already up to date (${data.shortCommitHash ?? ''}).`
                        : `Updated "${folderName}" to ${data.shortCommitHash ?? 'latest'}. Reload to apply.`,
                    'Extensions',
                );
            await get().discoverAndLoad({ loadModules: false });
            return true;
        } catch (error) {
            useUiStore
                .getState()
                .pushToast('error', error instanceof Error ? error.message : String(error), 'Update Extension');
            return false;
        } finally {
            set({ mutatingName: null });
        }
    },

    checkVersion: async (folderName, isGlobal) => {
        set({ mutatingName: folderName });
        try {
            const info = await apiJson<{
                currentBranchName: string;
                currentCommitHash: string;
                isUpToDate: boolean;
                remoteUrl: string;
            }>('/api/extensions/version', {
                extensionName: folderName,
                global: isGlobal,
            });
            set((state) => ({
                extensions: state.extensions.map((ext) =>
                    ext.folderName === folderName ? { ...ext, versionInfo: info } : ext,
                ),
            }));
        } catch (error) {
            useUiStore
                .getState()
                .pushToast('error', error instanceof Error ? error.message : String(error), 'Extensions');
        } finally {
            set({ mutatingName: null });
        }
    },

    fetchBranches: async (folderName, isGlobal) => {
        const res = await apiJson<ExtensionBranchInfo[]>('/api/extensions/branches', {
            extensionName: folderName,
            global: isGlobal,
        });
        return Array.isArray(res) ? res : [];
    },

    switchBranch: async (folderName, branch, isGlobal) => {
        set({ mutatingName: folderName });
        try {
            const res = await apiFetch('/api/extensions/switch', {
                method: 'POST',
                body: JSON.stringify({ extensionName: folderName, branch, global: isGlobal }),
            });
            if (!res.ok) throw new ApiError(`Switch branch failed (${res.status})`, res.status);
            useUiStore
                .getState()
                .pushToast('success', `Switched "${folderName}" to branch "${branch}".`, 'Extensions');
            await get().checkVersion(folderName, isGlobal);
            return true;
        } catch (error) {
            useUiStore
                .getState()
                .pushToast('error', error instanceof Error ? error.message : String(error), 'Extensions');
            return false;
        } finally {
            set({ mutatingName: null });
        }
    },

    deleteExtension: async (folderName, isGlobal) => {
        set({ mutatingName: folderName });
        try {
            const res = await apiFetch('/api/extensions/delete', {
                method: 'POST',
                body: JSON.stringify({ extensionName: folderName, global: isGlobal }),
            });
            if (!res.ok) {
                const msg = await res.text().catch(() => '');
                throw new ApiError(msg || `Delete failed (${res.status})`, res.status);
            }
            useUiStore.getState().pushToast('info', `Uninstalled "${folderName}".`, 'Extensions');
            await get().discoverAndLoad({ loadModules: false });
            return true;
        } catch (error) {
            useUiStore
                .getState()
                .pushToast('error', error instanceof Error ? error.message : String(error), 'Extensions');
            return false;
        } finally {
            set({ mutatingName: null });
        }
    },

    toggleExtensionDisabled: (name) => {
        const cur = getDisabledExtensionsList();
        const isDisabled = cur.includes(name);
        const next = isDisabled ? cur.filter((x) => x !== name) : [...cur, name];
        useSettingsStore.getState().updateExtensionSettings({ disabledExtensions: next });
        set((state) => ({
            extensions: state.extensions.map((ext) =>
                ext.name === name ? { ...ext, disabled: !isDisabled } : ext,
            ),
        }));
    },
}));
