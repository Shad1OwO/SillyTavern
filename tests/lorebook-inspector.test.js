import { describe, expect, test } from '@jest/globals';
import { clipText, getPromptText, makeReplyTo, markInPrompt, trimBackground } from '../public/scripts/lorebook-inspector/record.js';

describe('getPromptText', () => {
    test('getPromptText reads text completion prompt', () => {
        expect(getPromptText({ prompt: 'A banana' })).toBe('A banana');
    });

    test('getPromptText joins chat messages', () => {
        const data = {
            messages: [
                { content: 'cat' },
                { content: [{ type: 'text', text: 'rain' }, { type: 'image_url' }] },
            ],
        };
        expect(getPromptText(data)).toBe('cat\nrain');
    });

    test('getPromptText reads chat completion messages stored in prompt', () => {
        const data = { prompt: [{ role: 'system', content: 'Weather' }, { role: 'user', content: [{ type: 'text', text: 'storm' }] }] };
        expect(getPromptText(data)).toBe('Weather\nstorm');
    });

    test('getPromptText reads the input field', () => {
        expect(getPromptText({ input: 'A mango' })).toBe('A mango');
    });

    test('getPromptText returns empty string for unknown data', () => {
        expect(getPromptText(null)).toBe('');
        expect(getPromptText({})).toBe('');
    });
});

describe('markInPrompt', () => {
    test('markInPrompt flags present and missing', () => {
        const entries = [{ content: 'Cats nap.' }, { content: 'Rain falls.' }];
        const result = markInPrompt(entries, 'x Cats nap. y');
        expect(result.map(e => e.inPrompt)).toEqual([true, false]);
        expect(entries[0]).not.toHaveProperty('inPrompt');
        expect(result[0]).not.toBe(entries[0]);
    });

    test('markInPrompt treats empty content as not in prompt', () => {
        expect(markInPrompt([{ content: '' }], 'anything')[0].inPrompt).toBe(false);
        expect(markInPrompt([{ content: ' \n ' }], 'anything \n ')[0].inPrompt).toBe(false);
    });

    test('markInPrompt finds content that the prompt builder trimmed', () => {
        const result = markInPrompt([{ content: 'Rain falls.\n\n' }, { content: '  Cats nap.' }], 'x\nRain falls.\nCats nap. y');
        expect(result.map(e => e.inPrompt)).toEqual([true, true]);
    });
});

describe('clipText', () => {
    test('clipText leaves short text', () => {
        const text = 'a'.repeat(300);
        expect(clipText(text)).toEqual({ short: text, clipped: false });
    });

    test('clipText clips long text', () => {
        const result = clipText('b'.repeat(301));
        expect(result.short.length).toBe(300);
        expect(result.clipped).toBe(true);
    });
});

describe('trimBackground', () => {
    test('trimBackground keeps last 50', () => {
        const list = Array.from({ length: 60 }, (_, i) => i);
        expect(trimBackground(list)).toEqual(list.slice(10));
    });
});

describe('makeReplyTo', () => {
    test('makeReplyTo finds the nearest earlier user message', () => {
        const long = 'my cat ' + 'x'.repeat(100);
        const chat = [
            { is_user: true, mes: 'Hi' },
            { is_user: false, mes: 'Hello' },
            { is_user: true, mes: long },
            { is_user: false, mes: 'Nice' },
        ];
        expect(makeReplyTo(chat, 3)).toBe(long.slice(0, 80));
        expect(makeReplyTo(chat, 0)).toBe('');
    });
});
