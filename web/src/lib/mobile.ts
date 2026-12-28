'use client';

import { useSyncExternalStore } from 'react';
import { useSettingsStore } from '@/stores/useSettingsStore';

export const MOBILE_BREAKPOINT_PX = 768;
const MOBILE_MEDIA_QUERY = `(max-width: ${MOBILE_BREAKPOINT_PX}px)`;

function subscribeNarrowViewport(callback: () => void): () => void {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return () => {};
    }
    const mq = window.matchMedia(MOBILE_MEDIA_QUERY);
    mq.addEventListener('change', callback);
    return () => mq.removeEventListener('change', callback);
}

function getNarrowViewportSnapshot(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return false;
    }
    return window.matchMedia(MOBILE_MEDIA_QUERY).matches;
}

function getServerSnapshot(): boolean {
    return false;
}

/**
 * Reactively tracks whether the viewport is narrow (phone/small-tablet width).
 */
export function useIsNarrowViewport(): boolean {
    return useSyncExternalStore(
        subscribeNarrowViewport,
        getNarrowViewportSnapshot,
        getServerSnapshot,
    );
}

/**
 * Computes whether the redesigned Mobile UI should be active based on explicit
 * `ui_style === 'mobile'` selection or automatic activation on small screens.
 */
export function isMobileViewportNow(): boolean {
    return getNarrowViewportSnapshot();
}

export function syncMobileBodyClass(active: boolean): void {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('ux-mobile', active);
    document.documentElement.dataset.uxMobile = active ? 'true' : 'false';
}

export interface MobileLayoutState {
    /** True when the redesigned mobile layout is active (explicitly or via auto-switch). */
    isMobileLayout: boolean;
    /** True when viewport width <= MOBILE_BREAKPOINT_PX. */
    isNarrowViewport: boolean;
    /** True when the user explicitly selected `ui_style: 'mobile'`. */
    explicitMobile: boolean;
    /** True when horizontal touch swiping on AI messages is enabled. */
    swipeGesturesEnabled: boolean;
    /** True when pressing Enter sends the message in Mobile layout (false = newline). */
    enterToSend: boolean;
}

export function useMobileLayout(): MobileLayoutState {
    const isNarrowViewport = useIsNarrowViewport();
    const uiStyle = useSettingsStore((s) => s.powerUser.ui_style ?? 'classic');
    const autoMobile = useSettingsStore((s) => s.powerUser.ui_mobile_auto !== false);
    const swipeGesturesEnabled = useSettingsStore((s) => s.powerUser.ui_mobile_swipe !== false);
    const enterToSend = useSettingsStore((s) => Boolean(s.powerUser.ui_mobile_enter_to_send));

    const explicitMobile = uiStyle === 'mobile';
    const isMobileLayout = explicitMobile || (autoMobile && isNarrowViewport);

    return {
        isMobileLayout,
        isNarrowViewport,
        explicitMobile,
        swipeGesturesEnabled,
        enterToSend,
    };
}
