/**
 * SillyTavern message & swipe synchronization helpers.
 * Mirrors public/AGENTS.md rules: visible swipe exists both on the message
 * and in swipes[swipe_id] / swipe_info[swipe_id].
 */

import type { ChatMessage, SwipeInfo } from '@/types/sillytavern';

export function ensureSwipes(message: ChatMessage): ChatMessage {
    const next: ChatMessage = { ...message };

    if (!Array.isArray(next.swipes) || next.swipes.length === 0) {
        next.swipes = [next.mes ?? ''];
    }

    if (typeof next.swipe_id !== 'number' || next.swipe_id < 0 || next.swipe_id >= next.swipes.length) {
        next.swipe_id = 0;
    }

    if (!Array.isArray(next.swipe_info)) {
        next.swipe_info = [];
    } else {
        next.swipe_info = [...next.swipe_info];
    }

    while (next.swipe_info.length < next.swipes.length) {
        next.swipe_info.push({});
    }

    if (!next.swipe_info[next.swipe_id] || Object.keys(next.swipe_info[next.swipe_id]).length === 0) {
        next.swipe_info[next.swipe_id] = {
            send_date: next.send_date,
            gen_started: next.gen_started,
            gen_finished: next.gen_finished,
            extra: next.extra ? structuredClone(next.extra) : {},
        };
    }

    return next;
}

/**
 * Copies the message's visible text/metadata into its active swipe slot before saving.
 */
export function syncMesToSwipe(message: ChatMessage): ChatMessage {
    const next = ensureSwipes(message);
    const id = next.swipe_id ?? 0;
    const swipes = [...(next.swipes ?? [next.mes])];
    const swipeInfo: SwipeInfo[] = [...(next.swipe_info ?? [])];

    swipes[id] = next.mes;
    swipeInfo[id] = {
        ...(swipeInfo[id] ?? {}),
        send_date: next.send_date,
        gen_started: next.gen_started,
        gen_finished: next.gen_finished,
        extra: next.extra ? structuredClone(next.extra) : {},
    };

    return {
        ...next,
        swipes,
        swipe_info: swipeInfo,
    };
}

/**
 * Applies the selected swipe slot back onto the visible message fields.
 */
export function syncSwipeToMes(message: ChatMessage, targetSwipeId?: number): ChatMessage {
    const next = ensureSwipes(message);
    const swipes = next.swipes ?? [next.mes];
    const clampedId = Math.max(0, Math.min(swipes.length - 1, targetSwipeId ?? next.swipe_id ?? 0));
    const info = next.swipe_info?.[clampedId];

    return {
        ...next,
        swipe_id: clampedId,
        mes: swipes[clampedId] ?? '',
        send_date: info?.send_date ?? next.send_date,
        gen_started: info?.gen_started ?? next.gen_started,
        gen_finished: info?.gen_finished ?? next.gen_finished,
        extra: info?.extra ? structuredClone(info.extra) : next.extra ? { ...next.extra } : {},
    };
}

/**
 * Adds a new swipe variant (e.g., alternate greeting or new generated draft) and activates it.
 */
export function appendSwipe(message: ChatMessage, content: string, extra?: ChatMessage['extra']): ChatMessage {
    const synced = syncMesToSwipe(message);
    const swipes = [...(synced.swipes ?? [synced.mes]), content];
    const newInfo: SwipeInfo = {
        send_date: new Date().toLocaleString(),
        extra: extra ? structuredClone(extra) : {},
    };
    const swipeInfo = [...(synced.swipe_info ?? []), newInfo];

    return syncSwipeToMes(
        {
            ...synced,
            swipes,
            swipe_info: swipeInfo,
        },
        swipes.length - 1,
    );
}

/**
 * Deletes the current swipe if more than one swipe exists and returns the updated message.
 */
export function deleteActiveSwipe(message: ChatMessage): ChatMessage {
    const synced = ensureSwipes(message);
    const swipes = [...(synced.swipes ?? [])];
    const swipeInfo = [...(synced.swipe_info ?? [])];
    if (swipes.length <= 1) {
        return synced;
    }

    const idx = synced.swipe_id ?? 0;
    swipes.splice(idx, 1);
    swipeInfo.splice(idx, 1);
    const nextIdx = Math.min(idx, swipes.length - 1);

    return syncSwipeToMes(
        {
            ...synced,
            swipes,
            swipe_info: swipeInfo,
        },
        nextIdx,
    );
}

export function getSwipeCount(message: ChatMessage): number {
    return Array.isArray(message.swipes) && message.swipes.length > 0 ? message.swipes.length : 1;
}

export function getSwipeIndex(message: ChatMessage): number {
    const count = getSwipeCount(message);
    const idx = typeof message.swipe_id === 'number' ? message.swipe_id : 0;
    return Math.max(0, Math.min(count - 1, idx));
}
