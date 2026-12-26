'use client';

import { create } from 'zustand';
import type {
    CharacterSummary,
    CurrentUserProfile,
    DrawerId,
    PopupState,
    ServerVersionInfo,
    ToastItem,
} from '@/types/sillytavern';

export type BootstrapStatus = 'idle' | 'loading' | 'ready' | 'unauthenticated' | 'error';

export interface UiStoreState {
    bootstrapStatus: BootstrapStatus;
    bootstrapError: string | null;

    version: ServerVersionInfo | null;
    currentUser: CurrentUserProfile | null;
    characters: CharacterSummary[];
    scripts: string[];
    onlineStatus: string;

    activeDrawer: DrawerId | null;
    searchOpen: boolean;
    chatManagerOpen: boolean;
    mobileNavOpen: boolean;
    toasts: ToastItem[];
    popup: PopupState | null;
    loaderCount: number;

    setBootstrapState: (status: BootstrapStatus, error?: string | null) => void;
    setServerInfo: (info: {
        version?: ServerVersionInfo | null;
        currentUser?: CurrentUserProfile | null;
        characters?: CharacterSummary[];
        scripts?: string[];
        onlineStatus?: string;
    }) => void;
    openDrawer: (drawer: DrawerId) => void;
    toggleDrawer: (drawer: DrawerId) => void;
    closeDrawer: () => void;
    setSearchOpen: (open: boolean) => void;
    setChatManagerOpen: (open: boolean) => void;
    setMobileNavOpen: (open: boolean) => void;
    pushToast: (level: ToastItem['level'], message: string, title?: string) => void;
    dismissToast: (id: string) => void;
    showLoader: () => void;
    hideLoader: () => void;

    showConfirm: (options: {
        title: string;
        message: string;
        okText?: string;
        cancelText?: string;
        danger?: boolean;
    }) => Promise<boolean>;
    showInput: (options: {
        title: string;
        message: string;
        defaultValue?: string;
        placeholder?: string;
        okText?: string;
        cancelText?: string;
    }) => Promise<string | null>;
    resolvePopup: (value: boolean | string | null) => void;
}

const TOAST_TTL_MS = 4500;

export const useUiStore = create<UiStoreState>((set, get) => ({
    bootstrapStatus: 'idle',
    bootstrapError: null,

    version: null,
    currentUser: null,
    characters: [],
    scripts: [],
    onlineStatus: 'no_connection',

    activeDrawer: null,
    searchOpen: false,
    chatManagerOpen: false,
    mobileNavOpen: false,
    toasts: [],
    popup: null,
    loaderCount: 0,

    setBootstrapState: (status, error = null) => {
        set({ bootstrapStatus: status, bootstrapError: error });
    },

    setServerInfo: (info) => {
        set((state) => ({
            version: info.version !== undefined ? info.version : state.version,
            currentUser: info.currentUser !== undefined ? info.currentUser : state.currentUser,
            characters: info.characters !== undefined ? info.characters : state.characters,
            scripts: info.scripts !== undefined ? info.scripts : state.scripts,
            onlineStatus: info.onlineStatus !== undefined ? info.onlineStatus : state.onlineStatus,
        }));
    },

    openDrawer: (drawer) => {
        set({ activeDrawer: drawer, mobileNavOpen: false });
    },

    toggleDrawer: (drawer) => {
        set((state) => ({
            activeDrawer: state.activeDrawer === drawer ? null : drawer,
            mobileNavOpen: false,
        }));
    },

    closeDrawer: () => {
        set({ activeDrawer: null });
    },

    setSearchOpen: (open) => {
        set({ searchOpen: open });
    },

    setChatManagerOpen: (open) => {
        set({ chatManagerOpen: open });
    },

    setMobileNavOpen: (open) => {
        set({ mobileNavOpen: open });
    },

    pushToast: (level, message, title) => {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const item: ToastItem = { id, level, title, message, createdAt: Date.now() };
        set((state) => ({ toasts: [...state.toasts.slice(-4), item] }));
        setTimeout(() => {
            get().dismissToast(id);
        }, TOAST_TTL_MS);
    },

    dismissToast: (id) => {
        set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
    },

    showLoader: () => {
        set((state) => ({ loaderCount: state.loaderCount + 1 }));
    },

    hideLoader: () => {
        set((state) => ({ loaderCount: Math.max(0, state.loaderCount - 1) }));
    },

    showConfirm: ({ title, message, okText = 'Confirm', cancelText = 'Cancel', danger = false }) => {
        return new Promise<boolean>((resolve) => {
            set({
                popup: {
                    id: String(Date.now()),
                    kind: 'confirm',
                    title,
                    message,
                    okText,
                    cancelText,
                    danger,
                    resolve: (val) => resolve(Boolean(val)),
                },
            });
        });
    },

    showInput: ({
        title,
        message,
        defaultValue = '',
        placeholder = '',
        okText = 'Save',
        cancelText = 'Cancel',
    }) => {
        return new Promise<string | null>((resolve) => {
            set({
                popup: {
                    id: String(Date.now()),
                    kind: 'input',
                    title,
                    message,
                    defaultValue,
                    placeholder,
                    okText,
                    cancelText,
                    resolve: (val) => resolve(typeof val === 'string' ? val : null),
                },
            });
        });
    },

    resolvePopup: (value) => {
        const current = get().popup;
        if (!current) return;
        set({ popup: null });
        current.resolve(value);
    },
}));
