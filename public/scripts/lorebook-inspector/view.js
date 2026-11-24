/**
 * Lorebook Inspector window. All entry text is set with textContent, never as HTML.
 */
import { t } from '../i18n.js';
import { clipText } from './record.js';

/** @typedef {import('./record.js').SentEntry} SentEntry */
/** @typedef {import('./record.js').LorebookRecord} LorebookRecord */
/** @typedef {import('./index.js').LogItem} LogItem */

/**
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

/**
 * @param {SentEntry} entry
 * @returns {string}
 */
function reasonText(entry) {
    switch (entry.reason) {
        case 'keyword': {
            let text = entry.keys.length === 1 ? t`keyword: ${entry.keys[0]}` : t`keywords: ${entry.keys.join(', ')}`;
            if (entry.secondaryKeys?.length) text += ` + ${entry.secondaryKeys.join(', ')}`;
            if (entry.viaRecursion) text += t` (via another entry)`;
            return text;
        }
        case 'constant': return t`always on (constant)`;
        case 'sticky': return t`still active (sticky)`;
        case 'decorator': return t`@@activate`;
        default: return t`forced by an extension or command`;
    }
}

/**
 * Placement label. Numbers follow world_info_position in world-info.js.
 * @param {SentEntry} entry
 * @returns {string}
 */
function placeText(entry) {
    switch (entry.position) {
        case 0: return t`before character`;
        case 1: return t`after character`;
        case 2: return t`author's note (top)`;
        case 3: return t`author's note (bottom)`;
        case 4: return t`at depth ${entry.depth}`;
        case 5: return t`example messages (top)`;
        case 6: return t`example messages (bottom)`;
        case 7: return t`outlet: ${entry.outlet}`;
        default: return '';
    }
}

/**
 * @param {SentEntry} entry
 * @returns {HTMLElement}
 */
function renderEntry(entry) {
    const node = el('div', 'lbiEntry');
    node.dataset.world = entry.world;
    node.dataset.uid = String(entry.uid);

    const head = el('div', 'lbiEntryHead');
    head.append(
        el('span', 'lbiTitle', entry.title || t`Entry ${entry.uid}`),
        el('span', 'lbiWorld', entry.world),
        el('span', 'lbiReason', reasonText(entry)),
        el('span', 'lbiPlace', placeText(entry)),
        el('span', `lbiCheck ${entry.inPrompt === false ? 'missing' : 'found'}`, entry.inPrompt === false ? `⚠ ${t`not found in final prompt`}` : `✔ ${t`in prompt`}`),
    );

    const { short, clipped } = clipText(entry.content);
    const content = el('div', 'lbiContent', short);
    node.append(head, content);
    if (clipped) {
        const more = el('a', 'lbiMore', t`Show more`);
        more.setAttribute('href', '#');
        more.addEventListener('click', (event) => {
            event.preventDefault();
            content.textContent = entry.content;
            more.remove();
        });
        node.append(more);
    }
    return node;
}

/**
 * @param {LorebookRecord[]} records
 * @returns {number}
 */
function countEntries(records) {
    return records.reduce((sum, record) => sum + record.entries.length, 0);
}

/**
 * @param {number} count
 * @returns {string}
 */
function countText(count) {
    return count === 1 ? t`1 entry` : t`${count} entries`;
}

/**
 * @param {LorebookRecord[]} records
 * @param {HTMLElement} group
 */
function appendRecords(records, group) {
    records.forEach((record, index) => {
        const block = el('div', 'lbiBlock');
        if (index > 0) block.append(el('div', 'lbiContinued', t`Continued`));
        record.entries.forEach(entry => block.append(renderEntry(entry)));
        group.append(block);
    });
}

/**
 * @param {LogItem} item
 * @returns {HTMLElement}
 */
function renderItem(item) {
    const group = /** @type {HTMLDetailsElement} */ (el('details', 'lbiMessage'));
    const toggle = el('summary');
    // The summary itself stays a list item so the browser keeps its fold arrow; the row layout lives inside
    const summary = el('span', 'lbiSummary');
    toggle.append(summary);
    group.append(toggle);

    if (item.kind === 'message') {
        group.dataset.messageId = String(item.messageId);
        summary.append(el('span', 'lbiLabel', t`Message #${item.messageId}`));
        const replyTo = item.records?.[0]?.replyTo;
        if (replyTo) {
            summary.append(el('span', 'lbiReplyTo', `${t`reply to:`} "${replyTo}"`));
        }
        if (item.records) {
            summary.append(el('span', 'lbiCount', countText(countEntries(item.records))));
            appendRecords(item.records, group);
        } else {
            group.append(el('div', 'lbiNoRecord', t`No record for this message`));
        }
    } else {
        group.classList.add('lbiChatLevel');
        group.dataset.kind = item.kind;
        summary.append(
            el('span', 'lbiLabel', item.kind === 'impersonate' ? t`Impersonate` : t`Background request`),
            el('span', 'lbiReplyTo', t`after message #${item.afterMessage}`),
            el('span', 'lbiCount', countText(item.record.entries.length)),
        );
        appendRecords([item.record], group);
    }
    return group;
}

/**
 * Builds the inspector content for one chat.
 * @param {LogItem[]} log Newest first
 * @param {string} chatName
 * @returns {HTMLElement}
 */
export function renderInspector(log, chatName) {
    const root = el('div', 'lbiInspector');
    root.append(el('h3', 'lbiHeader', t`Lorebook Inspector — ${chatName}`));

    const hasRecords = log.some(item => item.kind !== 'message' || item.records);
    // A chat with only its greeting has sent nothing; an older chat with replies but no records lists them
    if (!hasRecords && log.length <= 1) {
        root.append(el('div', 'lbiEmpty', t`Nothing sent yet in this chat`));
        return root;
    }

    let opened = false;
    for (const item of log) {
        const group = /** @type {HTMLDetailsElement} */ (renderItem(item));
        // Only the newest group with a record starts open
        if (!opened && (item.kind !== 'message' || item.records)) {
            group.open = true;
            opened = true;
        }
        root.append(group);
    }
    return root;
}
