/**
 * Pure helpers for the Prompt Cache Optimizer extension.
 * No SillyTavern imports, so this module can be unit-tested standalone.
 */

/**
 * @typedef {object} CacheUsage
 * @property {number} promptTokens Total prompt tokens billed for the request.
 * @property {number} cachedTokens Prompt tokens served from the provider cache.
 * @property {number} cacheCreationTokens Prompt tokens written into the cache (Anthropic).
 * @property {boolean} cacheAware Whether the provider actually reported cache fields.
 */

/**
 * @typedef {object} StatsBucket
 * @property {number} requests Requests where any usage was reported.
 * @property {number} cacheAwareRequests Requests that reported cache-specific fields.
 * @property {number} promptTokens Sum of prompt tokens over cache-aware requests.
 * @property {number} cachedTokens Sum of cached prompt tokens over cache-aware requests.
 * @property {number} cacheCreationTokens Sum of cache-write tokens over cache-aware requests.
 */

/**
 * Extracts prompt-cache usage from a provider response payload.
 * Supports OpenAI (usage.prompt_tokens_details.cached_tokens),
 * DeepSeek (usage.prompt_cache_hit_tokens),
 * Anthropic (usage.cache_read_input_tokens / cache_creation_input_tokens),
 * and Gemini (usageMetadata.cachedContentTokenCount).
 * @param {any} data Parsed response JSON (full response or a single SSE chunk)
 * @returns {CacheUsage|null} Null when no usable usage object is present.
 */
export function extractCacheUsage(data) {
    const u = data?.usage;
    if (u && typeof u === 'object') {
        // OpenAI-compatible shape (OpenAI, DeepSeek, OpenRouter, xAI, Groq, ...)
        if (typeof u.prompt_tokens === 'number') {
            const detailsCached = u.prompt_tokens_details?.cached_tokens;
            const deepseekCached = u.prompt_cache_hit_tokens;
            const cached = Number(detailsCached ?? deepseekCached ?? 0) || 0;
            const cacheAware = detailsCached != null || deepseekCached != null;
            return {
                promptTokens: u.prompt_tokens,
                cachedTokens: cached,
                cacheCreationTokens: 0,
                cacheAware,
            };
        }

        // Anthropic native shape (message_start carries input + cache tokens)
        if (typeof u.input_tokens === 'number' || u.cache_read_input_tokens != null || u.cache_creation_input_tokens != null) {
            const input = Number(u.input_tokens ?? 0) || 0;
            const read = Number(u.cache_read_input_tokens ?? 0) || 0;
            const created = Number(u.cache_creation_input_tokens ?? 0) || 0;
            return {
                promptTokens: input + read + created,
                cachedTokens: read,
                cacheCreationTokens: created,
                cacheAware: true,
            };
        }
    }

    // Gemini / Vertex AI shape
    const g = data?.usageMetadata;
    if (g && typeof g.promptTokenCount === 'number') {
        return {
            promptTokens: g.promptTokenCount,
            cachedTokens: Number(g.cachedContentTokenCount ?? 0) || 0,
            cacheCreationTokens: 0,
            cacheAware: g.cachedContentTokenCount != null,
        };
    }

    return null;
}

/**
 * Checks whether an SSE line is a data line carrying a usage object.
 * @param {string} line Trimmed SSE line.
 * @returns {boolean}
 */
export function isUsageDataLine(line) {
    return line.startsWith('data:') && /"usage(?:Metadata)?"\s*:/.test(line);
}

/**
 * Parses one SSE data line into cache usage.
 * @param {string} line Trimmed SSE line starting with "data:".
 * @returns {CacheUsage|null}
 */
export function parseUsageLine(line) {
    try {
        return extractCacheUsage(JSON.parse(line.slice(5).trim()));
    } catch {
        return null;
    }
}

/**
 * Adds Anthropic-style cache_control breakpoints to an OpenAI-format message array.
 * Marks the last system message plus the role boundaries at depth and depth + 2
 * counted from the end (mirrors SillyTavern's server-side cachingAtDepthForClaude).
 * Mutates the array in place. Existing markers are preserved; string content is
 * wrapped into a text content part so the marker has somewhere to live.
 * @param {any[]} messages Chat completion messages.
 * @param {number} depth Breakpoint depth in role changes from the end (-1 to skip).
 * @param {string} [ttl='5m'] Cache TTL written into cache_control.
 * @returns {number} Number of messages marked.
 */
export function markCacheControl(messages, depth, ttl = '5m') {
    if (!Array.isArray(messages)) return 0;
    let marked = 0;

    const markMessage = (message) => {
        if (!message || typeof message !== 'object') return;
        if (message.cache_control) return;
        if (typeof message.content === 'string') {
            if (!message.content) return;
            message.content = [{ type: 'text', text: message.content }];
        }
        if (!Array.isArray(message.content) || message.content.length === 0) return;
        const last = message.content[message.content.length - 1];
        if (!last || typeof last !== 'object' || last.cache_control) return;
        if (last.type !== 'text') return;
        last.cache_control = { type: 'ephemeral', ttl };
        marked++;
    };

    // System prompt breakpoint: the last system message.
    for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]?.role === 'system') {
            markMessage(messages[i]);
            break;
        }
    }

    // Conversation breakpoints at role-change boundaries from the end,
    // skipping a trailing assistant prefill.
    if (Number.isInteger(depth) && depth >= 0) {
        let passedThePrefill = false;
        let currentDepth = 0;
        let previousRole = '';

        for (let i = messages.length - 1; i >= 0; i--) {
            const message = messages[i];
            if (!message) continue;
            if (!passedThePrefill && message.role === 'assistant') continue;
            passedThePrefill = true;

            if (message.role !== previousRole) {
                if (currentDepth === depth || currentDepth === depth + 2) {
                    markMessage(message);
                }
                if (currentDepth === depth + 2) break;
                currentDepth++;
                previousRole = message.role;
            }
        }
    }

    return marked;
}

/**
 * Creates an empty statistics bucket.
 * @returns {StatsBucket}
 */
export function createStatsBucket() {
    return {
        requests: 0,
        cacheAwareRequests: 0,
        promptTokens: 0,
        cachedTokens: 0,
        cacheCreationTokens: 0,
    };
}

/**
 * Accumulates one request's usage into a bucket.
 * @param {StatsBucket} bucket Bucket to mutate.
 * @param {CacheUsage|null} usage Extracted usage (null counts as a request without usage).
 */
export function addUsageToBucket(bucket, usage) {
    bucket.requests++;
    if (!usage || !usage.cacheAware) return;
    bucket.cacheAwareRequests++;
    bucket.promptTokens += usage.promptTokens;
    bucket.cachedTokens += usage.cachedTokens;
    bucket.cacheCreationTokens += usage.cacheCreationTokens;
}

/**
 * Computes the cache hit rate of a bucket.
 * @param {{promptTokens: number, cachedTokens: number}} bucket
 * @returns {number|null} Ratio in [0, 1], or null when no prompt tokens were reported.
 */
export function getHitRate(bucket) {
    return bucket.promptTokens > 0 ? bucket.cachedTokens / bucket.promptTokens : null;
}

/**
 * Formats a hit ratio as a percentage string.
 * @param {number|null} ratio
 * @returns {string}
 */
export function formatPercent(ratio) {
    return ratio == null ? '\u2014' : `${(ratio * 100).toFixed(1)}%`;
}

// #region Lorebook move

/** world_info_position values (world-info.js) */
const POSITION_BEFORE = 0;
const POSITION_AFTER = 1;
const POSITION_AT_DEPTH = 4;

/**
 * Whether an activated lorebook entry should move from the top of the prompt down to a depth.
 * Only entries before or after the character move. Constant entries that never roll a chance stay,
 * because their text is the same every turn and helps the cache where it is.
 * @param {{position?: number, constant?: boolean, useProbability?: boolean, probability?: number}} entry
 * @returns {boolean}
 */
export function shouldMoveEntry(entry) {
    if (!entry || (entry.position !== POSITION_BEFORE && entry.position !== POSITION_AFTER)) return false;
    // Same test the lorebook scan uses to decide whether an entry rolls its chance
    const rollsChance = Boolean(entry.useProbability) && entry.probability !== 100;
    return !entry.constant || rollsChance;
}

/**
 * A copy of the entry placed at a depth. The entry itself is not changed.
 * @template T
 * @param {T} entry
 * @param {number} depth
 * @param {number} systemRole extension_prompt_roles.SYSTEM
 * @returns {T & {position: number, depth: number, role: number, pcoMoved: true}}
 */
export function moveEntry(entry, depth, systemRole) {
    return { ...entry, position: POSITION_AT_DEPTH, depth, role: systemRole, pcoMoved: true };
}

// #endregion

// #region Request comparison

/**
 * @typedef {object} Segment One message of a request (a text prompt is a single segment with role '').
 * @property {string} role
 * @property {string} text
 */

/**
 * @typedef {object} RequestComparison
 * @property {number} estimate Share of the current request identical to the previous one from the start (0\u20131).
 * @property {number} sharedChars Length of the identical start, in characters of the flattened text.
 * @property {number} totalChars Length of the current flattened text.
 * @property {number} breakSegment Current segment at the first difference; -1 when identical; the segment count when the current request ends there.
 * @property {number} breakOffset Offset of the first difference inside that segment's flattened block.
 * @property {boolean} appendOnly The current request starts with the whole previous one.
 */

/**
 * @typedef {object} PromptEntry A lorebook entry as it was sent.
 * @property {string} world
 * @property {number|string} uid
 * @property {string} title
 * @property {string} content
 */

/**
 * @typedef {object} BreakContext
 * @property {PromptEntry[]} [prevEntries]
 * @property {PromptEntry[]} [curEntries]
 * @property {string[]} [prevChatTexts] Chat message texts at the previous request, indexed by message number.
 * @property {string[]} [curChatTexts] Chat message texts at the current request.
 * @property {number} [depth] Deepest depth used by any depth block in the previous request.
 */

/**
 * @typedef {object} BreakReport
 * @property {'none'|'recent'|'lorebook'|'message-edited'|'message-removed'|'history-trimmed'|'other'} kind
 * @property {number} segment Current segment at the break (see RequestComparison.breakSegment).
 * @property {string} role Role of that segment, '' for text prompts.
 * @property {{title: string, world: string, change: 'appeared'|'removed'|'changed'}} [entry]
 * @property {number} [messageNumber]
 * @property {{before: string, after: string}} [snippet]
 */

/**
 * @param {any} content
 * @returns {string}
 */
function contentText(content) {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        return content.filter(part => typeof part?.text === 'string').map(part => part.text).join('\n');
    }
    return '';
}

/**
 * Splits an outgoing prompt into segments.
 * @param {any} prompt A chat completion message list or a text prompt.
 * @returns {Segment[]}
 */
export function toSegments(prompt) {
    if (typeof prompt === 'string') return [{ role: '', text: prompt }];
    if (!Array.isArray(prompt)) return [];
    return prompt.map((/** @type {any} */ message) => ({ role: String(message?.role ?? ''), text: contentText(message?.content) }));
}

/**
 * @param {Segment[]} segments
 * @returns {{text: string, starts: number[]}} Flattened text and where each segment starts in it
 */
function flatten(segments) {
    const parts = [];
    const starts = [];
    let offset = 0;
    for (const segment of segments) {
        const block = `${segment.role}\n${segment.text}\n`;
        starts.push(offset);
        parts.push(block);
        offset += block.length;
    }
    return { text: parts.join(''), starts };
}

/**
 * @param {number[]} starts
 * @param {number} offset
 * @param {number} length Flattened text length
 * @returns {number} Segment containing the offset, or the segment count when the offset is at the end
 */
function segmentAt(starts, offset, length) {
    if (offset >= length) return starts.length;
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (starts[middle] <= offset) low = middle;
        else high = middle - 1;
    }
    return low;
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number} Length of the identical start
 */
function commonPrefixLength(a, b) {
    const max = Math.min(a.length, b.length);
    let i = 0;
    while (i < max && a.charCodeAt(i) === b.charCodeAt(i)) i++;
    return i;
}

/**
 * Compares a request with the previous one: how much repeats from the start, and where they first differ.
 * @param {Segment[]} prev
 * @param {Segment[]} cur
 * @returns {RequestComparison}
 */
export function compareRequests(prev, cur) {
    const previous = flatten(prev);
    const current = flatten(cur);
    const sharedChars = commonPrefixLength(previous.text, current.text);
    const totalChars = current.text.length;
    const identical = sharedChars === previous.text.length && sharedChars === totalChars;
    const breakSegment = identical ? -1 : segmentAt(current.starts, sharedChars, totalChars);
    return {
        estimate: totalChars > 0 ? sharedChars / totalChars : 0,
        sharedChars,
        totalChars,
        breakSegment,
        breakOffset: breakSegment >= 0 && breakSegment < current.starts.length ? sharedChars - current.starts[breakSegment] : 0,
        appendOnly: !identical && sharedChars === previous.text.length,
    };
}

/**
 * Where each chat message's text sits in a flattened request. Searched from the end, because the
 * newest messages are at the end and short texts may also occur in the system prompt.
 * @param {string} text
 * @param {string[]} chatTexts
 * @returns {Map<number, {start: number, end: number}>} Message number -> span
 */
function findChatSpans(text, chatTexts) {
    const spans = new Map();
    let cursor = text.length;
    for (let n = chatTexts.length - 1; n >= 0; n--) {
        const chatText = typeof chatTexts[n] === 'string' ? chatTexts[n].trim() : '';
        if (!chatText || cursor - chatText.length < 0) continue;
        const start = text.lastIndexOf(chatText, cursor - chatText.length);
        if (start < 0) continue;
        spans.set(n, { start, end: start + chatText.length });
        cursor = start;
    }
    return spans;
}

/**
 * The lorebook entry at the break that differs between the two requests. Entries present in both
 * with the same text are not a cause, so they are skipped.
 * @param {{text: string, starts: number[]}} previous Flattened previous request
 * @param {{text: string, starts: number[]}} current Flattened current request
 * @param {number} position
 * @param {PromptEntry[]} prevEntries
 * @param {PromptEntry[]} curEntries
 * @returns {BreakReport['entry']|null}
 */
function findChangedEntry(previous, current, position, prevEntries, curEntries) {
    /** @param {PromptEntry} entry */
    const key = entry => `${entry.world}.${entry.uid}`;
    /** @param {PromptEntry} entry */
    const textOf = entry => String(entry?.content ?? '').trim();
    /**
     * The occurrence that contains the break, not just the first one in the prompt. An entry sent as a
     * request message of its own also counts when the break falls on that message's role header.
     * @param {{text: string, starts: number[]}} flat
     * @param {PromptEntry} entry
     */
    const spansBreak = ({ text, starts }, entry) => {
        const content = textOf(entry);
        if (!content) return false;
        const start = text.lastIndexOf(content, position);
        if (start >= 0 && position <= start + content.length) return true;
        const segmentEnd = starts[segmentAt(starts, position, text.length) + 1] ?? text.length;
        const next = text.indexOf(content, position);
        return next >= 0 && next + content.length <= segmentEnd;
    };
    /** @param {PromptEntry} entry @param {'appeared'|'removed'|'changed'} change */
    const describe = (entry, change) => ({ title: entry.title || `Entry ${entry.uid}`, world: entry.world, change });

    const prevByKey = new Map(prevEntries.map(entry => [key(entry), entry]));
    const curByKey = new Map(curEntries.map(entry => [key(entry), entry]));

    for (const entry of curEntries) {
        if (!spansBreak(current, entry)) continue;
        const before = prevByKey.get(key(entry));
        if (!before) return describe(entry, 'appeared');
        if (textOf(before) !== textOf(entry)) return describe(entry, 'changed');
    }
    for (const entry of prevEntries) {
        if (!spansBreak(previous, entry)) continue;
        const after = curByKey.get(key(entry));
        if (!after) return describe(entry, 'removed');
        if (textOf(after) !== textOf(entry)) return describe(entry, 'changed');
    }
    return null;
}

/**
 * Names the most likely cause of the first difference between two requests.
 * @param {Segment[]} prev
 * @param {Segment[]} cur
 * @param {RequestComparison} comparison compareRequests(prev, cur)
 * @param {BreakContext} context
 * @returns {BreakReport}
 */
export function classifyBreak(prev, cur, comparison, context) {
    const segment = comparison.breakSegment;
    const role = cur[segment]?.role ?? '';
    if (segment === -1 || comparison.appendOnly) return { kind: 'none', segment, role };

    const previous = flatten(prev);
    const current = flatten(cur);
    const position = comparison.sharedChars;
    const prevChatTexts = context.prevChatTexts ?? [];
    const curChatTexts = context.curChatTexts ?? [];
    const prevSpans = findChatSpans(previous.text, prevChatTexts);

    // Depth blocks shift down with every new message, so differences within the newest messages are expected
    const depth = Math.max(0, Number(context.depth) || 0);
    let messagesAfter = 0;
    for (const span of prevSpans.values()) {
        if (span.end > position) messagesAfter++;
    }
    if (messagesAfter < depth + 2) return { kind: 'recent', segment, role };

    const entry = findChangedEntry(previous, current, position, context.prevEntries ?? [], context.curEntries ?? []);
    if (entry) return { kind: 'lorebook', segment, role, entry };

    const messageNumber = findMessageAt(previous, prevSpans, position, prev.length > 1);
    if (messageNumber !== null) {
        const before = prevChatTexts[messageNumber];
        const now = curChatTexts[messageNumber];
        if (now === before) {
            const firstInPrompt = Math.min(...prevSpans.keys());
            if (messageNumber === firstInPrompt && !current.text.includes(String(before).trim())) {
                return { kind: 'history-trimmed', segment, role };
            }
        } else if (now === undefined || now === prevChatTexts[messageNumber + 1]) {
            return { kind: 'message-removed', segment, role, messageNumber };
        } else {
            return { kind: 'message-edited', segment, role, messageNumber };
        }
    }

    return {
        kind: 'other',
        segment,
        role,
        snippet: {
            before: current.text.slice(Math.max(0, position - 40), position),
            after: current.text.slice(position, position + 40),
        },
    };
}

/**
 * @param {{text: string, starts: number[]}} previous
 * @param {Map<number, {start: number, end: number}>} spans
 * @param {number} position
 * @param {boolean} bySegment Each message is its own segment (chat completion)
 * @returns {number|null} The chat message at the break in the previous request
 */
function findMessageAt(previous, spans, position, bySegment) {
    for (const [messageNumber, span] of spans) {
        if (span.start <= position && position <= span.end) return messageNumber;
    }
    if (!bySegment) return null;
    // The break may sit in the role header just before the message text
    const index = segmentAt(previous.starts, position, previous.text.length);
    const start = previous.starts[index] ?? previous.text.length;
    const end = previous.starts[index + 1] ?? previous.text.length;
    for (const [messageNumber, span] of spans) {
        if (span.start >= start && span.end <= end) return messageNumber;
    }
    return null;
}

/**
 * Text for a break report.
 * @param {BreakReport} report
 * @returns {string}
 */
export function describeBreak(report) {
    const where = report.role ? `, in request message #${report.segment + 1} (${report.role})` : '';
    switch (report.kind) {
        case 'none': return 'Nothing broke';
        case 'recent': return 'Only the recent part changed';
        case 'lorebook': {
            const change = { appeared: 'appeared', removed: 'was removed', changed: 'changed' }[report.entry.change];
            return `lorebook entry "${report.entry.title}" (${report.entry.world}) ${change}${where}`;
        }
        case 'message-edited': return `chat message #${report.messageNumber} was edited${where}`;
        case 'message-removed': return `chat message #${report.messageNumber} was removed${where}`;
        case 'history-trimmed': return `old messages were dropped (the chat is longer than the context)${where}`;
        default: return report.role ? `request message #${report.segment + 1} (${report.role})` : 'the prompt text';
    }
}

// #endregion

// #region Custom endpoint usage

/**
 * Adds a usage request to a Custom endpoint's "Include Body Parameters" text, which is the only way
 * extra fields reach the provider. The user's own stream_options, and text that is not a YAML or
 * JSON object, are left as they are.
 * @param {string} text
 * @param {{parse: (text: string) => any, stringify: (value: any) => string}} yaml
 * @returns {string}
 */
export function mergeUsageIntoIncludeBody(text, yaml) {
    const source = typeof text === 'string' ? text : '';
    const usage = { include_usage: true };
    if (!source.trim()) return yaml.stringify({ stream_options: usage });
    let parsed;
    try {
        parsed = yaml.parse(source);
    } catch {
        return source;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return source;
    if (Object.hasOwn(parsed, 'stream_options')) return source;
    return yaml.stringify({ ...parsed, stream_options: usage });
}

// #endregion
