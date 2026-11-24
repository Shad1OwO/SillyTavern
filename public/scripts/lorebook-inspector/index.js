/**
 * Lorebook Inspector: keeps a per-chat, per-message log of the lorebook entries really sent to the AI.
 */

/** @typedef {import('./record.js').SentEntry} SentEntry */

/** @type {{ entries: SentEntry[], trigger: string } | null} The scan of the generation in progress */
let pending = null;

/**
 * Called by the lorebook scan (non-dry runs only) with what it put into the prompt.
 * @param {SentEntry[]} entries
 * @param {string} trigger Generation type
 */
export function setPendingLorebookRecord(entries, trigger) {
    pending = { entries, trigger };
}

/**
 * @returns {{ entries: SentEntry[], trigger: string } | null}
 */
export function getPendingLorebookRecord() {
    return pending;
}
