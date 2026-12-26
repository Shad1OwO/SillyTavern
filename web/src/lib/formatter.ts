/**
 * Safe SillyTavern message formatter using Showdown + DOMPurify.
 * - Extracts inline <think>/<thought> reasoning blocks when not already stored in extra.reasoning
 * - Substitutes display placeholders {{user}} / {{char}}
 * - Formats Markdown (GFM tables, strikethrough, fenced code, line breaks)
 * - Highlights quoted dialogue with <q> styled via --SmartThemeQuoteColor
 * - Strictly sanitizes all output HTML with DOMPurify to neutralize XSS
 */

import showdown from 'showdown';
import DOMPurify from 'dompurify';
import type { CharacterSummary } from '@/types/sillytavern';
import { applyRegexScripts, regex_placement } from '@/lib/extensions/regex-engine';

const converter = new showdown.Converter({
    tables: true,
    strikethrough: true,
    tasklists: true,
    simpleLineBreaks: true,
    openLinksInNewWindow: true,
    literalMidWordUnderscores: true,
    emoji: false,
    ghCodeBlocks: true,
});

export interface FormattedMessageResult {
    html: string;
    reasoning: string | null;
}

/**
 * Extracts <think>...</think> or <thought>...</thought> blocks when inline in message text.
 */
export function extractInlineReasoning(rawText: string): { content: string; reasoning: string | null } {
    if (!rawText) return { content: '', reasoning: null };
    const thinkMatch = rawText.match(/^\s*<(think|thought)>([\s\S]*?)<\/\1>\s*/i);
    if (!thinkMatch) {
        return { content: rawText, reasoning: null };
    }
    const reasoning = thinkMatch[2].trim();
    const content = rawText.slice(thinkMatch[0].length);
    return { content, reasoning: reasoning || null };
}

/**
 * Basic display-time substitution for {{user}} and {{char}} (case-insensitive).
 */
export function substituteBasicMacros(
    text: string,
    { userName = 'User', charName = 'Character' }: { userName?: string; charName?: string } = {},
): string {
    if (!text) return '';
    return text
        .replace(/\{\{user\}\}/gi, userName)
        .replace(/\{\{char\}\}/gi, charName);
}

/**
 * Wraps dialogue inside double quotes ("..." or “...”) in <q> tags outside HTML tags and code blocks.
 */
function highlightQuotesInHtml(html: string): string {
    const segments = html.split(/(<code[\s\S]*?<\/code>|<pre[\s\S]*?<\/pre>|<[^>]+>)/gi);
    return segments
        .map((segment) => {
            if (!segment || segment.startsWith('<')) {
                return segment;
            }
            return segment.replace(/(?:&quot;|"|“)([^"&“”]+?)(?:&quot;|"|”)/g, '<q>&ldquo;$1&rdquo;</q>');
        })
        .join('');
}

/**
 * Formats a SillyTavern chat message into sanitized HTML + extracted reasoning text,
 * applying Regex extension rules (`markdownOnly` / display) before Markdown conversion.
 */
export function formatMessageHtml(
    rawText: string,
    options: {
        userName?: string;
        charName?: string;
        extraReasoning?: string;
        enableQuoteHighlight?: boolean;
        isUser?: boolean;
        depth?: number;
        character?: CharacterSummary | null;
    } = {},
): FormattedMessageResult {
    const {
        userName,
        charName,
        extraReasoning,
        enableQuoteHighlight = true,
        isUser = false,
        depth = 0,
        character = null,
    } = options;

    const extracted = extractInlineReasoning(rawText ?? '');
    const rawReasoning = extraReasoning?.trim() || extracted.reasoning || null;
    const reasoning = rawReasoning
        ? applyRegexScripts(rawReasoning, regex_placement.REASONING, {
              isMarkdown: true,
              depth,
              character,
          })
        : null;

    const substituted = substituteBasicMacros(extracted.content, { userName, charName });
    const regexed = applyRegexScripts(
        substituted,
        isUser ? regex_placement.USER_INPUT : regex_placement.AI_OUTPUT,
        { isMarkdown: true, depth, character },
    );

    let html = converter.makeHtml(regexed);
    if (enableQuoteHighlight) {
        html = highlightQuotesInHtml(html);
    }

    const sanitized =
        typeof window !== 'undefined'
            ? DOMPurify.sanitize(html, {
                  USE_PROFILES: { html: true },
                  FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
                  FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus'],
              })
            : html;

    return {
        html: sanitized,
        reasoning,
    };
}
