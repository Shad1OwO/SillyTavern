'use client';

import { create } from 'zustand';
import type {
    CharacterSummary,
    CurrentUserProfile,
    DrawerId,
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

    activeDrawer: DrawerId | null;
    searchOpen: boolean;
    mobileNavOpen: boolean;
    toasts: ToastItem[];

    setBootstrapState: (status: BootstrapStatus, error?: string | null) => void;
    setServerInfo: (info: {
        version?: ServerVersionInfo | null;
        currentUser?: CurrentUserProfile | null;
        characters?: CharacterSummary[];
        scripts?: string[];
    }) => void;
    toggleDrawer: (drawer: DrawerId) => void;
    closeDrawer: () => void;
    setSearchOpen: (open: boolean) => void;
    setMobileNavOpen: (open: boolean) => void;
    pushToast: (level: ToastItem['level'], message: string, title?: string) => void;
    dismissToast: (id: string) => void;
}

const TOAST_TTL_MS = 4500;

export const useUiStore = create<UiStoreState>((set, get) => ({
    bootstrapStatus: 'idle',
    bootstrapError: null,

    version: null,
    currentUser: null,
    characters: [],
    scripts: [],

    activeDrawer: null,
    searchOpen: false,
    mobileNavOpen: false,
    toasts: [],

    setBootstrapState: (status, error = null) => {
        set({ bootstrapStatus: status, bootstrapError: error });
    },

    setServerInfo: (info) => {
        set((state) => ({
            version: info.version !== undefined ? info.version : state.version,
            currentUser: info.currentUser !== undefined ? info.currentUser : state.currentUser,
            characters: info.characters !== undefined ? info.characters : state.characters,
            scripts: info.scripts !== undefined ? info.scripts : state.scripts,
        }));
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
}));
