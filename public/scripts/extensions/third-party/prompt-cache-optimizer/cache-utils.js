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
