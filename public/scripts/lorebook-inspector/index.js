/**
 * Lorebook Inspector: keeps a per-chat, per-message log of the lorebook entries really sent to the AI.
 *
 * The lorebook scan hands over what it put into the prompt (setPendingLorebookRecord). The record is
 * checked against the outgoing request, then attached to the reply it produced, or to the chat
 * itself for requests that create no message (background requests and impersonation).
 */
import { chat, chat_metadata, eventSource, event_types, getCurrentChatId } from '../../script.js';
import { saveMetadataDebounced } from '../extensions.js';
import { t } from '../i18n.js';
import { Popup, POPUP_TYPE } from '../popup.js';
import { getPromptText, makeReplyTo, markInPrompt, trimBackground } from './record.js';
import { renderInspector } from './view.js';

/** @typedef {import('./record.js').SentEntry} SentEntry */
/** @typedef {import('./record.js').LorebookRecord} LorebookRecord */
/** @typedef {LorebookRecord & { afterMessage: number, kind: 'background'|'impersonate' }} ChatLevelRecord */
/**
 * @typedef {{ kind: 'message', messageId: number, records: LorebookRecord[] | null }} MessageLogItem
 * @typedef {{ kind: 'background'|'impersonate', record: LorebookRecord, afterMessage: number }} ChatLevelLogItem
 * @typedef {MessageLogItem | ChatLevelLogItem} LogItem
 */

const MESSAGE_KEY = 'lorebook_inspector';
const BACKGROUND_KEY = 'lorebook_inspector_background';
/** Message types that are not produced by a generation. */
const NOT_GENERATED = ['first_message', 'command', 'extension'];
/** Generation types that produce no chat message. */
const CHAT_LEVEL_TRIGGERS = ['quiet', 'impersonate'];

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

/**
 * @param {number} beforeIndex
 * @returns {LorebookRecord}
 */
function buildRecord(beforeIndex) {
    return {
        trigger: pending.trigger,
        time: Date.now(),
        replyTo: makeReplyTo(chat, beforeIndex),
        entries: pending.entries,
    };
}

/**
 * @param {any} data Outgoing request data
 * @param {boolean} dryRun
 */
function onGenerateAfterData(data, dryRun) {
    if (dryRun || !pending) return;
    pending.entries = markInPrompt(pending.entries, getPromptText(data));

    if (CHAT_LEVEL_TRIGGERS.includes(pending.trigger)) {
        const list = Array.isArray(chat_metadata[BACKGROUND_KEY]) ? chat_metadata[BACKGROUND_KEY] : [];
        /** @type {ChatLevelRecord} */
        const item = {
            ...buildRecord(chat.length),
            afterMessage: chat.length - 1,
            kind: pending.trigger === 'impersonate' ? 'impersonate' : 'background',
        };
        chat_metadata[BACKGROUND_KEY] = trimBackground([...list, item]);
        saveMetadataDebounced();
        pending = null;
    }
}

/**
 * @param {number} messageId
 * @param {string} type
 */
function onMessageReceived(messageId, type) {
    if (!pending || NOT_GENERATED.includes(type)) return;
    const message = chat[messageId];
    if (!message || message.is_user) return;

    const record = buildRecord(messageId);
    message.extra = message.extra || {};
    const existing = message.extra[MESSAGE_KEY];
    // The event's type is not reliably 'continue' for continuations, so the generation type decides
    const records = pending.trigger === 'continue' && Array.isArray(existing) ? [...existing, record] : [record];
    message.extra[MESSAGE_KEY] = records;

    // The streaming path snapshots swipe_info before this event, so the current swipe is updated here too
    const swipeInfo = Array.isArray(message.swipe_info) ? message.swipe_info[message.swipe_id ?? 0] : null;
    if (swipeInfo && typeof swipeInfo === 'object') {
        swipeInfo.extra = swipeInfo.extra || {};
        swipeInfo.extra[MESSAGE_KEY] = structuredClone(records);
    }
    pending = null;
}

/**
 * The current chat's log: replies (newest first) with chat-level requests placed after the message they followed.
 * @returns {LogItem[]}
 */
export function getChatLog() {
    /** @type {{ order: number, time: number, item: LogItem }[]} */
    const rows = [];
    chat.forEach((message, messageId) => {
        if (!message || message.is_user || message.is_system) return;
        const records = message.extra?.[MESSAGE_KEY];
        rows.push({
            order: messageId,
            time: 0,
            item: { kind: 'message', messageId, records: Array.isArray(records) && records.length ? records : null },
        });
    });

    const background = Array.isArray(chat_metadata[BACKGROUND_KEY]) ? chat_metadata[BACKGROUND_KEY] : [];
    for (const entry of background) {
        if (!entry || entry.afterMessage >= chat.length) continue;
        const { afterMessage, kind, ...record } = entry;
        rows.push({ order: afterMessage + 0.5, time: record.time ?? 0, item: { kind, record, afterMessage } });
    }

    return rows.sort((a, b) => b.order - a.order || b.time - a.time).map(row => row.item);
}

/**
 * Opens the inspector window for the current chat.
 * @returns {Promise<void>}
 */
export async function openLorebookInspector() {
    const content = renderInspector(getChatLog(), getCurrentChatId() || t`No chat open`);
    const popup = new Popup(content, POPUP_TYPE.TEXT, '', { wide: true, large: true, allowVerticalScrolling: true, leftAlign: true, okButton: t`Close` });
    await popup.show();
}

/**
 * Wires the inspector to generation events and the chat menu.
 */
export function initLorebookInspector() {
    $('#option_lorebook_inspector').on('click', () => openLorebookInspector());
    eventSource.on(event_types.GENERATION_STARTED, (/** @type {string} */ type, /** @type {object} */ _options, /** @type {boolean} */ dryRun) => {
        if (dryRun) return;
        // Each real generation starts clean, so a failed request can never attach to a later message
        pending = null;
        // A new swipe starts as a copy of the previous one; drop that copy's record so a stopped or
        // failed swipe never shows another request's entries. The old swipe keeps its own in swipe_info.
        if (type === 'swipe') {
            const message = chat[chat.length - 1];
            if (message?.extra) delete message.extra[MESSAGE_KEY];
        }
    });
    eventSource.on(event_types.GENERATE_AFTER_DATA, onGenerateAfterData);
    eventSource.on(event_types.MESSAGE_RECEIVED, onMessageReceived);
    // Not cleared on GENERATION_STOPPED: a stopped stream still saves its partial reply afterwards
    eventSource.on(event_types.CHAT_CHANGED, () => { pending = null; });
}
