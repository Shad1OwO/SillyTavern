/**
 * Pure helpers for the Lorebook Inspector. No imports, so they can be unit tested directly.
 */

/**
 * @typedef {'keyword'|'constant'|'sticky'|'decorator'|'forced'} SentReason
 *
 * @typedef {object} SentEntry
 * @property {string} world Lorebook name
 * @property {number} uid
 * @property {string} title Entry comment, or '' if none
 * @property {SentReason} reason
 * @property {boolean} viaRecursion Activated during a recursion pass
 * @property {string[]} keys Matched primary keywords, as written in the entry
 * @property {string[]} secondaryKeys Matched secondary keywords (AND ANY / AND ALL only)
 * @property {string} content Final text added to the prompt
 * @property {number} position world_info_position value
 * @property {number|null} depth
 * @property {number|null} role
 * @property {string|null} outlet
 * @property {boolean} [inPrompt] Whether the content was found in the outgoing request
 *
 * @typedef {object} LorebookRecord
 * @property {string} trigger Generation type
 * @property {number} time
 * @property {string} replyTo Start of the nearest earlier user message
 * @property {SentEntry[]} entries In prompt order
 */

/**
 * Text of an outgoing generation request, for text or chat completion.
 * @param {any} generateData
 * @returns {string}
 */
export function getPromptText(generateData) {
    if (!generateData || typeof generateData !== 'object') return '';
    if (typeof generateData.prompt === 'string') return generateData.prompt;
    if (typeof generateData.input === 'string') return generateData.input;
    // Chat completion keeps its message list in `prompt`
    const messages = Array.isArray(generateData.prompt) ? generateData.prompt : generateData.messages;
    if (!Array.isArray(messages)) return '';
    return messages.map(message => {
        const content = message?.content;
        if (typeof content === 'string') return content;
        if (Array.isArray(content)) {
            return content.filter(part => typeof part?.text === 'string').map(part => part.text).join('\n');
        }
        return '';
    }).join('\n');
}

/**
 * Marks each entry by whether its content appears in the outgoing prompt.
 * @param {SentEntry[]} entries
 * @param {string} promptText
 * @returns {SentEntry[]} New entry objects
 */
export function markInPrompt(entries, promptText) {
    // The prompt builder trims injected text, so compare without surrounding whitespace
    return entries.map(entry => {
        const text = entry.content.trim();
        return { ...entry, inPrompt: text !== '' && promptText.includes(text) };
    });
}

/**
 * @param {string} text
 * @param {number} [limit=300]
 * @returns {{ short: string, clipped: boolean }}
 */
export function clipText(text, limit = 300) {
    if (text.length <= limit) return { short: text, clipped: false };
    return { short: text.slice(0, limit), clipped: true };
}

/**
 * @template T
 * @param {T[]} list
 * @param {number} [max=50]
 * @returns {T[]} The last `max` items
 */
export function trimBackground(list, max = 50) {
    return list.slice(-max);
}

/**
 * @param {{ is_user?: boolean, mes?: string }[]} chat
 * @param {number} beforeIndex
 * @returns {string} First 80 characters of the nearest user message before the index
 */
export function makeReplyTo(chat, beforeIndex) {
    for (let i = beforeIndex - 1; i >= 0; i--) {
        if (chat[i]?.is_user) return String(chat[i].mes ?? '').slice(0, 80);
    }
    return '';
}
