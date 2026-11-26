import { extension_settings, getContext, renderExtensionTemplateAsync } from '../../../extensions.js';
import { eventSource, event_types } from '../../../events.js';
import { extension_prompt_roles, extension_prompt_types, extension_prompts, saveSettingsDebounced } from '../../../../script.js';
import { getPendingLorebookRecord } from '../../../lorebook-inspector/index.js';
import { power_user } from '../../../power-user.js';
import { oai_settings, chat_completion_sources } from '../../../openai.js';
import { macros } from '../../../macros/macro-system.js';
import { MacrosParser } from '../../../macros.js';
import { escapeHtml, getStringHash, timestampToMoment } from '../../../utils.js';
import { moment, yaml } from '../../../../lib.js';
import { SlashCommand } from '../../../slash-commands/SlashCommand.js';
import { SlashCommandParser } from '../../../slash-commands/SlashCommandParser.js';
import {
    addUsageToBucket,
    classifyBreak,
    compareRequests,
    createStatsBucket,
    describeBreak,
    extractCacheUsage,
    formatPercent,
    getHitRate,
    isUsageDataLine,
    markCacheControl,
    mergeUsageIntoIncludeBody,
    moveEntry,
    parseUsageLine,
    shouldMoveEntry,
    toSegments,
} from './cache-utils.js';

const MODULE_NAME = 'promptCacheOptimizer';
const EXTENSION_NAME = 'third-party/prompt-cache-optimizer';
const LOG_PREFIX = '[PromptCacheOptimizer]';

const defaultSettings = {
    enabled: true,
    freezeTimeMacros: true,
    sendPromptCacheKey: true,
    extendedRetention: false,
    requestStreamUsage: true,
    claudeCacheBreakpoints: false,
    cacheDepth: 2,
    forceCustom: false,
    trackCacheStats: true,
    showToasts: false,
    moveLorebookEntries: true,
    moveDepth: 4,
    requestCustomUsage: false,
    lifetime: createStatsBucket(),
};

/** Default depth for moved lorebook entries. */
const DEFAULT_MOVE_DEPTH = 4;
/** Deepest allowed depth for moved lorebook entries. */
const MAX_MOVE_DEPTH = 10;

/**
 * @param {any} value
 * @returns {number} A valid depth for moved lorebook entries
 */
function normalizeMoveDepth(value) {
    const depth = Number(value);
    return Number.isInteger(depth) && depth >= 0 && depth <= MAX_MOVE_DEPTH ? depth : DEFAULT_MOVE_DEPTH;
}

/**
 * Gets the extension settings, initializing defaults on first access.
 * @returns {typeof defaultSettings}
 */
function getSettings() {
    if (!extension_settings[MODULE_NAME] || typeof extension_settings[MODULE_NAME] !== 'object') {
        extension_settings[MODULE_NAME] = {};
    }
    const settings = extension_settings[MODULE_NAME];
    for (const key of Object.keys(defaultSettings)) {
        if (settings[key] === undefined) {
            settings[key] = structuredClone(defaultSettings[key]);
        }
    }
    if (!settings.lifetime || typeof settings.lifetime !== 'object') {
        settings.lifetime = createStatsBucket();
    }
    return settings;
}

// #region Time macro freezing

/** Time macros wrapped in the new macro engine. */
const TIME_MACROS = ['time', 'date', 'weekday', 'isotime', 'isodate', 'datetimeformat', 'idleDuration', 'idle_duration'];
/** Simple time macros freezable in the legacy macro engine (0-arg only). */
const LEGACY_TIME_MACROS = { time: 'LT', date: 'LL', weekday: 'dddd', isotime: 'HH:mm', isodate: 'YYYY-MM-DD' };

/** @type {Map<string, string>} Frozen macro values, keyed by macro name + arguments. */
const frozenValues = new Map();
/** @type {string|null} Chat the current frozen values belong to. */
let frozenChatKey = null;
/** @type {boolean|null} Which macro engine the freeze was installed for. */
let freezeInstalledEngine = null;

/**
 * Stable identifier of the currently open chat.
 * @returns {string}
 */
function currentChatKey() {
    const context = getContext();
    return String(context.chatId ?? context.getCurrentChatId?.() ?? 'default');
}

/**
 * Returns a frozen value for the given key, computing it once per chat.
 * When freezing is disabled, computes live on every call.
 * @param {string} key Freeze key (macro name + arguments).
 * @param {() => any} compute Live value producer.
 * @returns {string}
 */
function getFrozenValue(key, compute) {
    const settings = getSettings();
    if (!settings.enabled || !settings.freezeTimeMacros) {
        return String(compute() ?? '');
    }
    const chatKey = currentChatKey();
    if (frozenChatKey !== chatKey) {
        frozenValues.clear();
        frozenChatKey = chatKey;
    }
    if (!frozenValues.has(key)) {
        let value = '';
        try {
            value = String(compute() ?? '');
        } catch (error) {
            console.warn(LOG_PREFIX, 'Failed to compute frozen macro value', error);
        }
        frozenValues.set(key, value);
    }
    return frozenValues.get(key);
}

/** Clears all frozen values so the next evaluation captures fresh ones. */
function refreshFrozenValues() {
    frozenValues.clear();
    frozenChatKey = null;
}

/**
 * Replica of the legacy engine's idle_duration macro.
 * @returns {string}
 */
function legacyIdleDuration() {
    const chat = getContext().chat;
    const now = moment();
    if (Array.isArray(chat) && chat.length > 0) {
        let lastMessage;
        let takeNext = false;
        for (let i = chat.length - 1; i >= 0; i--) {
            const message = chat[i];
            if (message.is_system) continue;
            if (message.is_user && takeNext) {
                lastMessage = message;
                break;
            }
            takeNext = true;
        }
        if (lastMessage?.send_date) {
            const lastMessageDate = timestampToMoment(lastMessage.send_date);
            return moment.duration(now.diff(lastMessageDate)).humanize();
        }
    }
    return 'just now';
}

/**
 * Wraps volatile time macros so their values stay constant within a chat.
 * A changing {{time}}/{{date}} in the system prompt or world info invalidates
 * the provider's cached prefix on every generation; freezing it keeps the
 * prefix byte-identical between turns.
 */
function installMacroFreeze() {
    const useNewEngine = !!power_user.experimental_macro_engine;
    if (freezeInstalledEngine === useNewEngine) return;
    freezeInstalledEngine = useNewEngine;

    if (useNewEngine) {
        for (const name of TIME_MACROS) {
            const def = macros.registry.getMacro(name);
            if (!def || typeof def.handler !== 'function' || def.handler.__pcoWrapped) continue;
            const original = def.handler;
            const wrapper = (ctx) => getFrozenValue(`${name}::${(ctx?.unnamedArgs ?? []).join('::')}`, () => original(ctx));
            wrapper.__pcoWrapped = true;
            /** @type {any} */
            const options = {
                category: def.category,
                description: def.description,
                handler: wrapper,
            };
            if (def.returns) options.returns = def.returns;
            if (Array.isArray(def.unnamedArgDefs) && def.unnamedArgDefs.length > 0) options.unnamedArgs = def.unnamedArgDefs;
            if (def.displayOverride) options.displayOverride = def.displayOverride;
            if (Array.isArray(def.exampleUsage) && def.exampleUsage.length > 0) options.exampleUsage = def.exampleUsage;
            macros.register(name, options);
        }
    } else {
        // Legacy engine: registered env macros run before the built-in time
        // regexes, so registering the same names effectively overrides them.
        for (const [name, format] of Object.entries(LEGACY_TIME_MACROS)) {
            MacrosParser.registerMacro(name, () => getFrozenValue(name, () => moment().format(format)), 'Time/date frozen per chat by Prompt Cache Optimizer for better prompt cache hits.');
        }
        MacrosParser.registerMacro('idle_duration', () => getFrozenValue('idle_duration', legacyIdleDuration), 'Idle duration frozen per chat by Prompt Cache Optimizer.');
    }

    console.debug(LOG_PREFIX, 'Time macro freeze installed', useNewEngine ? '(macro engine)' : '(legacy macros)');
}

// #endregion

// #region Request optimizations

/** OpenAI-compatible sources known to accept stream_options.include_usage. */
const STREAM_USAGE_SOURCES = new Set([
    chat_completion_sources.OPENAI,
    chat_completion_sources.DEEPSEEK,
    chat_completion_sources.OPENROUTER,
    chat_completion_sources.XAI,
    chat_completion_sources.GROQ,
    chat_completion_sources.MISTRALAI,
    chat_completion_sources.MOONSHOT,
    chat_completion_sources.FIREWORKS,
    chat_completion_sources.SILICONFLOW,
    chat_completion_sources.ZAI,
    chat_completion_sources.AIMLAPI,
    chat_completion_sources.NANOGPT,
    chat_completion_sources.CHUTES,
    chat_completion_sources.COMETAPI,
    chat_completion_sources.POLLINATIONS,
    chat_completion_sources.ELECTRONHUB,
]);

/**
 * Stable per-chat key for OpenAI prompt_cache_key routing.
 * @returns {string}
 */
function getStableCacheKey() {
    const context = getContext();
    const basis = `st|${context.chatId ?? 'no-chat'}|${context.characterId ?? context.groupId ?? 'no-char'}`;
    return `st-pco-${getStringHash(basis)}`;
}

/**
 * Adjusts the final chat completion request body:
 * - prompt_cache_key: routes requests from the same chat to the same cache
 *   partition on OpenAI, improving prefix cache hit rates.
 * - prompt_cache_retention: optional extended (24h) retention on OpenAI.
 * - stream_options.include_usage: makes streaming responses report usage so
 *   the cache monitor can read cached token counts. For the Custom source the
 *   server only forwards Include Body Parameters, so it goes there instead.
 * @param {any} generate_data Mutable request payload.
 */
function onChatCompletionSettingsReady(generate_data) {
    const settings = getSettings();
    if (!settings.enabled || !generate_data || typeof generate_data !== 'object') return;

    try {
        const source = generate_data.chat_completion_source ?? oai_settings.chat_completion_source;
        const isOpenAI = source === chat_completion_sources.OPENAI;
        const customAllowed = source === chat_completion_sources.CUSTOM && settings.forceCustom;

        if (settings.sendPromptCacheKey && (isOpenAI || customAllowed) && !generate_data.prompt_cache_key) {
            generate_data.prompt_cache_key = getStableCacheKey();
            if (settings.extendedRetention) {
                generate_data.prompt_cache_retention = '24h';
            }
        }

        if (settings.requestStreamUsage && generate_data.stream && STREAM_USAGE_SOURCES.has(source)) {
            generate_data.stream_options = { ...(generate_data.stream_options ?? {}), include_usage: true };
        }

        // Changes only this request; the saved Include Body Parameters stay as they are
        if (settings.requestCustomUsage && generate_data.stream && source === chat_completion_sources.CUSTOM) {
            generate_data.custom_include_body = mergeUsageIntoIncludeBody(generate_data.custom_include_body ?? '', yaml);
        }
    } catch (error) {
        console.warn(LOG_PREFIX, 'Failed to adjust generation parameters', error);
    }
}

/**
 * Adds Anthropic-style cache_control breakpoints for custom OpenAI-compatible
 * endpoints that proxy Claude. Native Claude and OpenRouter sources are left
 * alone: SillyTavern already applies caching for them server-side via the
 * claude.* options in config.yaml.
 * @param {{chat: any[], dryRun: boolean}} eventData Prompt-ready event payload.
 */
function onChatCompletionPromptReady(eventData) {
    const settings = getSettings();
    if (!settings.enabled || !eventData || eventData.dryRun || !settings.claudeCacheBreakpoints) return;
    const source = oai_settings.chat_completion_source;
    if (!(source === chat_completion_sources.CUSTOM && settings.forceCustom)) return;

    try {
        const marked = markCacheControl(eventData.chat, settings.cacheDepth);
        if (marked > 0) {
            console.debug(LOG_PREFIX, `Added ${marked} cache_control breakpoint(s)`);
        }
    } catch (error) {
        console.warn(LOG_PREFIX, 'Failed to add cache breakpoints', error);
    }
}

/**
 * Moves lorebook entries whose text can change between turns from the top of the prompt down to a
 * depth, so the top stays the same and can be cached. Runs after each lorebook scan pass, on the
 * activated entries the prompt is built from. Copies replace the entries in that list, so the loaded
 * lorebooks and the timers (which track entries by hash) see the entries as they are.
 * @param {any} args WORLDINFO_SCAN_DONE payload
 */
function onWorldInfoScanDone(args) {
    const settings = getSettings();
    if (!settings.enabled || !settings.moveLorebookEntries) return;

    try {
        const entries = args?.activated?.entries;
        if (!(entries instanceof Map)) return;
        const depth = normalizeMoveDepth(settings.moveDepth);
        for (const [key, entry] of entries) {
            if (entry?.pcoMoved || !shouldMoveEntry(entry)) continue;
            entries.set(key, moveEntry(entry, depth, extension_prompt_roles.SYSTEM));
        }
    } catch (error) {
        console.warn(LOG_PREFIX, 'Failed to move lorebook entries', error);
    }
}

// #endregion

// #region Cache hit monitor

const GENERATE_ENDPOINTS = ['/api/backends/chat-completions/generate', '/api/backends/text-completions/generate'];
let fetchObserverInstalled = false;
const sessionStats = createStatsBucket();
/** @type {Map<string, import('./cache-utils.js').StatsBucket>} */
const chatStats = new Map();
/** @type {import('./cache-utils.js').CacheUsage|null} */
let lastUsage = null;

/**
 * Passively observes generation responses to collect cache usage statistics.
 * Wraps window.fetch once; non-generation requests pass through untouched.
 */
function installFetchObserver() {
    if (fetchObserverInstalled) return;
    fetchObserverInstalled = true;
    const originalFetch = window.fetch.bind(window);

    window.fetch = async function (...args) {
        const response = await originalFetch(...args);
        try {
            const settings = getSettings();
            if (!settings.enabled || !settings.trackCacheStats || !response?.ok) return response;
            const input = args[0];
            const url = typeof input === 'string' ? input : (input instanceof URL ? input.href : (input?.url ?? ''));
            if (!GENERATE_ENDPOINTS.some(endpoint => url.includes(endpoint))) return response;
            return observeGenerationResponse(response);
        } catch (error) {
            console.debug(LOG_PREFIX, 'Fetch observer error', error);
            return response;
        }
    };
}

/**
 * Reads usage from a generation response without consuming it:
 * streaming bodies are tee'd through a scanning transform, JSON bodies are
 * read from a clone.
 * @param {Response} response
 * @returns {Response}
 */
function observeGenerationResponse(response) {
    const contentType = response.headers?.get('content-type') ?? '';

    // The server forwards streamed replies without a content type, so anything that is not JSON is read as a stream
    if (!contentType.includes('application/json') && response.body) {
        const decoder = new TextDecoder();
        let buffer = '';
        /** @type {import('./cache-utils.js').CacheUsage|null} */
        let bestUsage = null;

        const transform = new TransformStream({
            transform(chunk, controller) {
                controller.enqueue(chunk);
                try {
                    buffer += decoder.decode(chunk, { stream: true });
                    let newline;
                    while ((newline = buffer.indexOf('\n')) >= 0) {
                        const line = buffer.slice(0, newline).trim();
                        buffer = buffer.slice(newline + 1);
                        if (isUsageDataLine(line)) {
                            const usage = parseUsageLine(line);
                            if (usage && (!bestUsage || usage.promptTokens > bestUsage.promptTokens)) {
                                bestUsage = usage;
                            }
                        }
                    }
                    // Bound the scan buffer; usage lines are always near the end.
                    if (buffer.length > 262144) buffer = buffer.slice(-65536);
                } catch {
                    // Scanning must never break the generation stream.
                }
            },
            flush() {
                recordUsage(bestUsage);
            },
        });

        return new Response(response.body.pipeThrough(transform), {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
        });
    }

    if (contentType.includes('application/json')) {
        response.clone().json()
            .then(data => recordUsage(extractCacheUsage(data)))
            .catch(() => { /* not JSON or unreadable; ignore */ });
    }

    return response;
}

/**
 * Records one request's usage into session, per-chat and lifetime buckets.
 * @param {import('./cache-utils.js').CacheUsage|null} usage
 */
function recordUsage(usage) {
    const settings = getSettings();
    if (!settings.enabled || !settings.trackCacheStats) return;

    addUsageToBucket(sessionStats, usage);
    const chatKey = currentChatKey();
    if (!chatStats.has(chatKey)) chatStats.set(chatKey, createStatsBucket());
    addUsageToBucket(chatStats.get(chatKey), usage);
    addUsageToBucket(settings.lifetime, usage);
    lastUsage = usage;

    saveSettingsDebounced();
    updateStatsUI();

    if (pendingReport) {
        pendingReport.usage = usage;
        const report = pendingReport;
        pendingReport = null;
        updateReportUI();
        if (settings.showToasts) showReportToast(report);
        return;
    }

    if (settings.showToasts && usage?.cacheAware) {
        const rate = formatPercent(getHitRate(usage));
        toastr.info(`Cached ${usage.cachedTokens}/${usage.promptTokens} prompt tokens (${rate})`, 'Prompt Cache Optimizer', { timeOut: 4000 });
    }
}

/**
 * Formats a bucket as a compact stats string.
 * @param {import('./cache-utils.js').StatsBucket} bucket
 * @returns {string}
 */
function formatBucket(bucket) {
    if (!bucket.requests) return '\u2014';
    const rate = formatPercent(getHitRate(bucket));
    return `${rate} \u00b7 ${bucket.cachedTokens}/${bucket.promptTokens} tok \u00b7 ${bucket.cacheAwareRequests}/${bucket.requests} req`;
}

/** Renders the statistics block in the settings drawer. */
function updateStatsUI() {
    const container = document.getElementById('pco_stats');
    if (!container) return;
    const settings = getSettings();
    const chatBucket = chatStats.get(currentChatKey()) ?? createStatsBucket();
    const lastText = lastUsage?.cacheAware
        ? `${lastUsage.cachedTokens}/${lastUsage.promptTokens} (${formatPercent(getHitRate(lastUsage))})`
        : (lastUsage ? 'no cache info' : '\u2014');
    const rows = [
        ['Last request', lastText],
        ['This chat', formatBucket(chatBucket)],
        ['This session', formatBucket(sessionStats)],
        ['Lifetime', formatBucket(settings.lifetime)],
    ];
    container.innerHTML = rows
        .map(([label, value]) => `<div class="pco_stats_row"><span>${label}</span><b>${value}</b></div>`)
        .join('');
}

// #endregion

// #region Cache report

/**
 * @typedef {object} CacheReport
 * @property {number} estimate Share of the request that repeats the previous one from the start (0–1)
 * @property {import('./cache-utils.js').BreakReport} report
 * @property {string} text describeBreak(report)
 * @property {import('./cache-utils.js').CacheUsage|null} usage What the provider reported for this request
 */

/**
 * @typedef {object} RequestCapture One request as the report needs it. Kept in memory only.
 * @property {string} chatKey
 * @property {import('./cache-utils.js').Segment[]} segments
 * @property {string[]} chatTexts
 * @property {import('./cache-utils.js').PromptEntry[]} entries
 * @property {number} depth
 */

/** Generation types that are not compared: background requests and impersonation. */
const UNREPORTED_TYPES = ['quiet', 'impersonate'];
/** @type {string} Type of the generation in progress */
let lastGenerationType = 'normal';
/** @type {RequestCapture|null} */
let previousRequest = null;
/** @type {CacheReport|null} */
let lastReport = null;
/** @type {CacheReport|null} The report still waiting for the provider's numbers */
let pendingReport = null;

/**
 * @returns {CacheReport|null} The report for the last compared request
 */
export function getLastReport() {
    return lastReport;
}

/** Forgets the previous request and the last report. */
export function resetCacheReport() {
    previousRequest = null;
    lastReport = null;
    pendingReport = null;
    updateReportUI();
}

/**
 * The deepest depth any block placed inside the chat history uses: lorebook entries at a depth
 * (moved ones included), the Author's Note and the character's depth prompt.
 * @returns {number}
 */
function getDeepestDepth() {
    let deepest = 0;
    for (const prompt of Object.values(extension_prompts)) {
        if (prompt?.position !== extension_prompt_types.IN_CHAT || !String(prompt?.value ?? '').trim()) continue;
        const depth = Number(prompt.depth);
        if (Number.isFinite(depth) && depth > deepest) deepest = depth;
    }
    return deepest;
}

/**
 * @param {any} type
 * @param {any} _options
 * @param {boolean} dryRun
 */
function onGenerationStarted(type, _options, dryRun) {
    if (dryRun) return;
    lastGenerationType = String(type || 'normal');
}

/**
 * Compares the outgoing request with the previous one from the same chat.
 * @param {any} data Outgoing request data
 * @param {boolean} dryRun
 */
function onGenerateAfterData(data, dryRun) {
    const settings = getSettings();
    if (!settings.enabled || dryRun) return;

    try {
        // Lets the tests check that a failure here leaves the request alone
        if (/** @type {any} */ (window).__pcoFailReport) throw new Error('Test failure');
        if (UNREPORTED_TYPES.includes(lastGenerationType)) {
            // Its numbers must not end up on the report of the request before it
            pendingReport = null;
            return;
        }

        const record = getPendingLorebookRecord();
        /** @type {RequestCapture} */
        const capture = {
            chatKey: currentChatKey(),
            segments: toSegments(data?.prompt ?? data?.input ?? data?.messages),
            chatTexts: (getContext().chat ?? []).map(message => String(message?.mes ?? '')),
            entries: (record?.entries ?? []).map(entry => ({ world: entry.world, uid: entry.uid, title: entry.title, content: entry.content })),
            depth: getDeepestDepth(),
        };
        const previous = previousRequest?.chatKey === capture.chatKey ? previousRequest : null;
        previousRequest = capture;
        if (!previous) return;

        const comparison = compareRequests(previous.segments, capture.segments);
        const report = classifyBreak(previous.segments, capture.segments, comparison, {
            prevEntries: previous.entries,
            curEntries: capture.entries,
            prevChatTexts: previous.chatTexts,
            curChatTexts: capture.chatTexts,
            depth: previous.depth,
        });
        lastReport = { estimate: comparison.estimate, report, text: describeBreak(report), usage: null };
        updateReportUI();
        if (settings.trackCacheStats) {
            // The toast waits for the provider's numbers (recordUsage)
            pendingReport = lastReport;
        } else {
            pendingReport = null;
            if (settings.showToasts) showReportToast(lastReport);
        }
    } catch (error) {
        console.warn(LOG_PREFIX, 'Failed to compare the request with the previous one', error);
    }
}

/**
 * @param {CacheReport} report
 * @returns {string[]} The report's lines, in the panel's order
 */
function getReportLines(report) {
    const usage = report.usage;
    const lines = [
        `Repeats the previous one: ${Math.round(report.estimate * 100)}% (estimate)`,
        usage?.cacheAware
            ? `Provider says: ${usage.cachedTokens} / ${usage.promptTokens} tokens cached (${formatPercent(getHitRate(usage))})`
            : 'Provider says: no cache numbers',
        ['none', 'recent'].includes(report.report.kind) ? report.text : `Cache broke at: ${report.text}`,
    ];
    return lines;
}

/** @param {CacheReport} report */
function showReportToast(report) {
    // Entry titles come from the user's lorebooks, so they are escaped before the toast shows them
    toastr.info(getReportLines(report).map(line => escapeHtml(line)).join('<br>'), 'Prompt Cache Optimizer', { timeOut: 6000, escapeHtml: false });
}

/** Renders the last report above the statistics. Prompt text is set as text, never as HTML. */
function updateReportUI() {
    const container = $('#pco_last_report');
    if (!container.length) return;
    container.empty();
    if (!lastReport) return;
    for (const line of getReportLines(lastReport)) {
        container.append($('<div class="pco_report_line"></div>').text(line));
    }
    const snippet = lastReport.report.snippet;
    if (snippet) {
        const block = $('<div class="pco_report_snippet"></div>');
        block.append($('<span></span>').text(snippet.before));
        block.append($('<span class="pco_report_mark"></span>').text('|'));
        block.append($('<span></span>').text(snippet.after));
        container.append(block);
    }
}

// #endregion

// #region Settings UI

function loadSettings() {
    const settings = getSettings();
    $('#pco_enabled').prop('checked', settings.enabled);
    $('#pco_freeze_time').prop('checked', settings.freezeTimeMacros);
    $('#pco_cache_key').prop('checked', settings.sendPromptCacheKey);
    $('#pco_extended_retention').prop('checked', settings.extendedRetention);
    $('#pco_stream_usage').prop('checked', settings.requestStreamUsage);
    $('#pco_claude_breakpoints').prop('checked', settings.claudeCacheBreakpoints);
    $('#pco_cache_depth').val(settings.cacheDepth);
    $('#pco_force_custom').prop('checked', settings.forceCustom);
    $('#pco_track_stats').prop('checked', settings.trackCacheStats);
    $('#pco_toasts').prop('checked', settings.showToasts);
    $('#pco_move_entries').prop('checked', settings.moveLorebookEntries);
    $('#pco_move_depth').val(normalizeMoveDepth(settings.moveDepth));
    $('#pco_custom_usage').prop('checked', settings.requestCustomUsage);
    updateStatsUI();
}

function bindUI() {
    /**
     * @param {string} selector
     * @param {string} key
     * @param {() => void} [onChange]
     */
    const bindCheckbox = (selector, key, onChange) => {
        $(selector).on('input', function () {
            getSettings()[key] = !!$(this).prop('checked');
            saveSettingsDebounced();
            onChange?.();
        });
    };

    bindCheckbox('#pco_enabled', 'enabled');
    bindCheckbox('#pco_freeze_time', 'freezeTimeMacros', refreshFrozenValues);
    bindCheckbox('#pco_cache_key', 'sendPromptCacheKey');
    bindCheckbox('#pco_extended_retention', 'extendedRetention');
    bindCheckbox('#pco_stream_usage', 'requestStreamUsage');
    bindCheckbox('#pco_claude_breakpoints', 'claudeCacheBreakpoints');
    bindCheckbox('#pco_force_custom', 'forceCustom');
    bindCheckbox('#pco_track_stats', 'trackCacheStats');
    bindCheckbox('#pco_toasts', 'showToasts');
    bindCheckbox('#pco_move_entries', 'moveLorebookEntries');
    bindCheckbox('#pco_custom_usage', 'requestCustomUsage');

    $('#pco_move_depth').on('input', function () {
        getSettings().moveDepth = normalizeMoveDepth($(this).val());
        saveSettingsDebounced();
    });

    $('#pco_cache_depth').on('input', function () {
        const value = Number($(this).val());
        getSettings().cacheDepth = Number.isInteger(value) ? Math.min(8, Math.max(0, value)) : 2;
        saveSettingsDebounced();
    });

    $('#pco_refresh_time').on('click', () => {
        refreshFrozenValues();
        toastr.success('Frozen time macro values will be refreshed on next use.', 'Prompt Cache Optimizer');
    });

    $('#pco_reset_stats').on('click', () => {
        sessionStats.requests = 0;
        sessionStats.cacheAwareRequests = 0;
        sessionStats.promptTokens = 0;
        sessionStats.cachedTokens = 0;
        sessionStats.cacheCreationTokens = 0;
        chatStats.clear();
        lastUsage = null;
        getSettings().lifetime = createStatsBucket();
        saveSettingsDebounced();
        updateStatsUI();
    });
}

// #endregion

export async function init() {
    getSettings();

    const settingsHtml = await renderExtensionTemplateAsync(EXTENSION_NAME, 'settings');
    $('#extensions_settings').append(settingsHtml);
    loadSettings();
    bindUI();

    installMacroFreeze();
    installFetchObserver();

    eventSource.on(event_types.CHAT_COMPLETION_SETTINGS_READY, onChatCompletionSettingsReady);
    eventSource.on(event_types.CHAT_COMPLETION_PROMPT_READY, onChatCompletionPromptReady);
    eventSource.on(event_types.WORLDINFO_SCAN_DONE, onWorldInfoScanDone);
    eventSource.on(event_types.GENERATION_STARTED, onGenerationStarted);
    eventSource.on(event_types.GENERATE_AFTER_DATA, onGenerateAfterData);
    eventSource.on(event_types.CHAT_CHANGED, () => {
        refreshFrozenValues();
        resetCacheReport();
        updateStatsUI();
    });
    // Re-install if the user switches between the legacy and new macro engines.
    eventSource.on(event_types.SETTINGS_UPDATED, () => installMacroFreeze());

    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'prompt-cache-stats',
        callback: async () => {
            const settings = getSettings();
            const chatBucket = chatStats.get(currentChatKey()) ?? createStatsBucket();
            const stats = `Prompt cache hit rate \u2014 chat: ${formatBucket(chatBucket)} | session: ${formatBucket(sessionStats)} | lifetime: ${formatBucket(settings.lifetime)}`;
            return lastReport ? `${stats} | last request: ${lastReport.text}` : stats;
        },
        returns: 'cache hit statistics',
        helpString: 'Shows prompt cache hit statistics collected by Prompt Cache Optimizer, and what changed in the last request.',
    }));

    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'prompt-cache-refresh',
        callback: async () => {
            refreshFrozenValues();
            return 'Frozen time macro values refreshed.';
        },
        returns: 'confirmation',
        helpString: 'Refreshes the frozen time/date macro values used by Prompt Cache Optimizer.',
    }));

    updateStatsUI();
    console.debug(LOG_PREFIX, 'Activated');
}
