import { describe, expect, test } from '@jest/globals';
import yaml from 'yaml';
import {
    classifyBreak,
    compareRequests,
    describeBreak,
    mergeUsageIntoIncludeBody,
    moveEntry,
    shouldMoveEntry,
    toSegments,
} from '../public/scripts/extensions/third-party/prompt-cache-optimizer/cache-utils.js';

/**
 * @param {string} role
 * @param {string} text
 */
const seg = (role, text) => ({ role, text });
/** @param {{role: string, text: string}[]} segments */
const flat = segments => segments.map(s => `${s.role}\n${s.text}\n`).join('');

const SYSTEM = 'You are a helpful narrator.';
const CHAT = ['Hello', 'my cat', 'Nice cat', 'a dog'];
/** System prompt, the chat as alternating assistant/user messages, then a post-history prompt. */
const BASE = [seg('system', SYSTEM), seg('assistant', 'Hello'), seg('user', 'my cat'), seg('assistant', 'Nice cat'), seg('user', 'a dog'), seg('system', 'Post')];

/**
 * @param {any[]} prev
 * @param {any[]} cur
 * @param {object} [context]
 */
function classify(prev, cur, context = {}) {
    return classifyBreak(prev, cur, compareRequests(prev, cur), {
        prevEntries: [],
        curEntries: [],
        prevChatTexts: CHAT,
        curChatTexts: CHAT,
        depth: 0,
        ...context,
    });
}

describe('shouldMoveEntry', () => {
    test('keyword entries before or after the character move', () => {
        expect(shouldMoveEntry({ position: 0 })).toBe(true);
        expect(shouldMoveEntry({ position: 1 })).toBe(true);
    });

    test('constant entries stay unless they roll a chance', () => {
        expect(shouldMoveEntry({ position: 0, constant: true })).toBe(false);
        expect(shouldMoveEntry({ position: 0, constant: true, useProbability: true, probability: 100 })).toBe(false);
        expect(shouldMoveEntry({ position: 1, constant: true, useProbability: true, probability: 50 })).toBe(true);
    });

    test('other placements and entries without a position are left alone', () => {
        for (const position of [2, 3, 4, 5, 6, 7]) {
            expect(shouldMoveEntry({ position })).toBe(false);
        }
        expect(shouldMoveEntry({})).toBe(false);
    });
});

describe('moveEntry', () => {
    test('returns a moved copy and leaves the entry alone', () => {
        const entry = { uid: 1, world: 'Book', position: 0, depth: null, role: null };
        const moved = moveEntry(entry, 4, 0);
        expect(moved).toMatchObject({ uid: 1, world: 'Book', position: 4, depth: 4, role: 0, pcoMoved: true });
        expect(entry).toEqual({ uid: 1, world: 'Book', position: 0, depth: null, role: null });
    });
});

describe('toSegments', () => {
    test('one segment per chat message', () => {
        const prompt = [{ role: 'system', content: 'A' }, { role: 'user', content: [{ type: 'text', text: 'B' }, { type: 'image_url' }] }];
        expect(toSegments(prompt)).toEqual([{ role: 'system', text: 'A' }, { role: 'user', text: 'B' }]);
    });

    test('a text prompt is one segment', () => {
        expect(toSegments('plain')).toEqual([{ role: '', text: 'plain' }]);
    });

    test('anything else is empty', () => {
        expect(toSegments(null)).toEqual([]);
        expect(toSegments(undefined)).toEqual([]);
    });
});

describe('compareRequests', () => {
    test('identical requests', () => {
        const result = compareRequests(BASE, BASE);
        expect(result.estimate).toBe(1);
        expect(result.breakSegment).toBe(-1);
    });

    test('a request that only adds to the end', () => {
        const result = compareRequests(BASE, [...BASE, seg('user', 'more')]);
        expect(result.appendOnly).toBe(true);
        expect(result.sharedChars).toBe(flat(BASE).length);
    });

    test('a difference in the second segment', () => {
        const cur = [BASE[0], seg('assistant', 'Hellx'), ...BASE.slice(2)];
        const result = compareRequests(BASE, cur);
        expect(result.breakSegment).toBe(1);
        expect(result.appendOnly).toBe(false);
        expect(result.sharedChars).toBe(flat([BASE[0]]).length + 'assistant\nHell'.length);
        expect(result.totalChars).toBe(flat(cur).length);
        expect(result.estimate).toBeCloseTo(result.sharedChars / result.totalChars);
    });

    test('compares very large prompts quickly', () => {
        const prev = [seg('system', 'a'.repeat(2_000_000))];
        const cur = [seg('system', 'a'.repeat(1_999_999) + 'b')];
        const start = performance.now();
        const result = compareRequests(prev, cur);
        expect(performance.now() - start).toBeLessThan(200);
        expect(result.breakSegment).toBe(0);
    });
});

describe('classifyBreak', () => {
    test('new messages before the post-history prompt are the recent part', () => {
        const cur = [...BASE.slice(0, 5), seg('assistant', 'Woof'), seg('user', 'and rain'), BASE[5]];
        const report = classify(BASE, cur, { curChatTexts: [...CHAT, 'Woof', 'and rain'] });
        expect(report.kind).toBe('recent');
    });

    test('a swipe is the recent part', () => {
        const prev = [...BASE.slice(0, 4), BASE[5]];
        const cur = [...BASE.slice(0, 3), BASE[5]];
        const report = classify(prev, cur, { prevChatTexts: CHAT.slice(0, 3), curChatTexts: CHAT.slice(0, 3) });
        expect(report.kind).toBe('recent');
    });

    test('identical and append-only requests broke nothing', () => {
        expect(classify(BASE, BASE).kind).toBe('none');
        expect(classify(BASE, [...BASE, seg('user', 'more')]).kind).toBe('none');
    });

    test('a lorebook entry that appeared', () => {
        const weather = { world: 'Book', uid: 3, title: 'Weather', content: 'Rain falls from grey clouds.' };
        const cur = [seg('system', `${SYSTEM}\n${weather.content}`), ...BASE.slice(1)];
        const report = classify(BASE, cur, { curEntries: [weather] });
        expect(report).toMatchObject({ kind: 'lorebook', segment: 0, role: 'system', entry: { title: 'Weather', world: 'Book', change: 'appeared' } });
    });

    test('a lorebook entry that was removed or changed', () => {
        const rules = { world: 'Book', uid: 1, title: 'Rules', content: 'The story is in a village.' };
        const animals = { world: 'Book', uid: 2, title: 'Animals', content: 'Cats nap in the sun.' };
        const prev = [seg('system', `${SYSTEM}\n${animals.content}\n${rules.content}`), ...BASE.slice(1)];

        const removed = classify(prev, [seg('system', `${SYSTEM}\n${rules.content}`), ...BASE.slice(1)], { prevEntries: [animals, rules], curEntries: [rules] });
        expect(removed).toMatchObject({ kind: 'lorebook', entry: { title: 'Animals', change: 'removed' } });

        const newAnimals = { ...animals, content: 'Cats nap in the shade.' };
        const changed = classify(prev, [seg('system', `${SYSTEM}\n${newAnimals.content}\n${rules.content}`), ...BASE.slice(1)], { prevEntries: [animals, rules], curEntries: [newAnimals, rules] });
        expect(changed).toMatchObject({ kind: 'lorebook', entry: { title: 'Animals', change: 'changed' } });
    });

    test('a lorebook entry in a request message of its own', () => {
        // The break falls on the new message's role header, just before the entry text
        const animals = { world: 'Book', uid: 2, title: 'Animals', content: 'Cats nap in the sun.' };
        const withEntry = [BASE[0], seg('system', animals.content), ...BASE.slice(1)];
        expect(classify(BASE, withEntry, { curEntries: [animals] })).toMatchObject({ kind: 'lorebook', segment: 1, entry: { title: 'Animals', change: 'appeared' } });
        expect(classify(withEntry, BASE, { prevEntries: [animals] })).toMatchObject({ kind: 'lorebook', entry: { title: 'Animals', change: 'removed' } });
    });

    test('an edited chat message', () => {
        const cur = [BASE[0], BASE[1], seg('user', 'my dog'), ...BASE.slice(3)];
        const report = classify(BASE, cur, { curChatTexts: ['Hello', 'my dog', 'Nice cat', 'a dog'] });
        expect(report).toMatchObject({ kind: 'message-edited', messageNumber: 1, segment: 2, role: 'user' });
    });

    test('a removed chat message', () => {
        const cur = [BASE[0], BASE[1], ...BASE.slice(3)];
        const report = classify(BASE, cur, { curChatTexts: ['Hello', 'Nice cat', 'a dog'] });
        expect(report).toMatchObject({ kind: 'message-removed', messageNumber: 1 });
    });

    test('old messages dropped from the start of the history', () => {
        const cur = [BASE[0], ...BASE.slice(2)];
        const report = classify(BASE, cur);
        expect(report.kind).toBe('history-trimmed');
    });

    test('classifyBreak picks the span at the break', () => {
        // The entry's text is already earlier in the prompt (in the character text), so the first match is not the break
        const weather = { world: 'Book', uid: 3, title: 'Weather', content: 'Rain falls.' };
        const prev = [seg('system', `Rain falls.\n${SYSTEM}`), ...BASE.slice(1)];
        const cur = [seg('system', `Rain falls.\n${SYSTEM}\nRain falls.`), ...BASE.slice(1)];
        const report = classify(prev, cur, { curEntries: [weather] });
        expect(report).toMatchObject({ kind: 'lorebook', entry: { title: 'Weather', change: 'appeared' } });
    });

    test('any other difference shows a snippet', () => {
        const cur = [seg('system', 'You are a grumpy narrator.'), ...BASE.slice(1)];
        const report = classify(BASE, cur);
        expect(report.kind).toBe('other');
        expect(report.segment).toBe(0);
        expect(report.snippet.before.endsWith('You are a ')).toBe(true);
        expect(report.snippet.after.startsWith('grumpy')).toBe(true);
        expect(report.snippet.before.length).toBeLessThanOrEqual(40);
        expect(report.snippet.after.length).toBeLessThanOrEqual(40);
    });

    test('text prompts name entries and other changes without message numbers', () => {
        const weather = { world: 'Book', uid: 3, title: 'Weather', content: 'Rain falls.' };
        const prevText = `${SYSTEM}\nHello\nmy cat\nNice cat\na dog\n`;
        const added = classify(toSegments(prevText), toSegments(`${SYSTEM}\nRain falls.\nHello\nmy cat\nNice cat\na dog\n`), { curEntries: [weather] });
        expect(added).toMatchObject({ kind: 'lorebook', role: '', entry: { title: 'Weather', change: 'appeared' } });
        expect(added.messageNumber).toBeUndefined();

        const other = classify(toSegments(prevText), toSegments('You are a grumpy narrator.\nHello\nmy cat\nNice cat\na dog\n'));
        expect(other.kind).toBe('other');
        expect(other.messageNumber).toBeUndefined();
    });
});

describe('describeBreak', () => {
    test('each kind has its own text', () => {
        expect(describeBreak({ kind: 'none', segment: -1, role: '' })).toBe('Nothing broke');
        expect(describeBreak({ kind: 'recent', segment: 4, role: 'user' })).toBe('Only the recent part changed');
        expect(describeBreak({ kind: 'lorebook', segment: 0, role: 'system', entry: { title: 'Weather', world: 'Book', change: 'appeared' } }))
            .toBe('lorebook entry "Weather" (Book) appeared, in request message #1 (system)');
        expect(describeBreak({ kind: 'lorebook', segment: 0, role: 'system', entry: { title: 'Weather', world: 'Book', change: 'removed' } }))
            .toBe('lorebook entry "Weather" (Book) was removed, in request message #1 (system)');
        expect(describeBreak({ kind: 'lorebook', segment: 0, role: 'system', entry: { title: 'Weather', world: 'Book', change: 'changed' } }))
            .toBe('lorebook entry "Weather" (Book) changed, in request message #1 (system)');
        expect(describeBreak({ kind: 'message-edited', segment: 2, role: 'user', messageNumber: 1 })).toBe('chat message #1 was edited, in request message #3 (user)');
        expect(describeBreak({ kind: 'message-removed', segment: 2, role: 'user', messageNumber: 1 })).toBe('chat message #1 was removed, in request message #3 (user)');
        expect(describeBreak({ kind: 'history-trimmed', segment: 1, role: 'user' })).toBe('old messages were dropped (the chat is longer than the context), in request message #2 (user)');
        expect(describeBreak({ kind: 'other', segment: 0, role: 'system', snippet: { before: 'a', after: 'b' } })).toBe('request message #1 (system)');
    });

    test('text prompts have no request message numbers', () => {
        expect(describeBreak({ kind: 'lorebook', segment: 0, role: '', entry: { title: 'Weather', world: 'Book', change: 'appeared' } }))
            .toBe('lorebook entry "Weather" (Book) appeared');
        expect(describeBreak({ kind: 'other', segment: 0, role: '', snippet: { before: 'a', after: 'b' } })).toBe('the prompt text');
    });
});

describe('mergeUsageIntoIncludeBody', () => {
    test('an empty box asks for usage', () => {
        expect(yaml.parse(mergeUsageIntoIncludeBody('', yaml))).toEqual({ stream_options: { include_usage: true } });
        expect(yaml.parse(mergeUsageIntoIncludeBody('  \n', yaml))).toEqual({ stream_options: { include_usage: true } });
    });

    test('the user\'s own fields are kept', () => {
        expect(yaml.parse(mergeUsageIntoIncludeBody('temperature: 1', yaml))).toEqual({ temperature: 1, stream_options: { include_usage: true } });
        expect(yaml.parse(mergeUsageIntoIncludeBody('{"top_k": 5}', yaml))).toEqual({ top_k: 5, stream_options: { include_usage: true } });
    });

    test('the user\'s own stream_options wins', () => {
        const text = 'stream_options:\n  include_usage: false';
        expect(mergeUsageIntoIncludeBody(text, yaml)).toBe(text);
    });

    test('invalid or non-object text is left alone', () => {
        expect(mergeUsageIntoIncludeBody('a: [1', yaml)).toBe('a: [1');
        expect(mergeUsageIntoIncludeBody('- 1\n- 2', yaml)).toBe('- 1\n- 2');
    });
});
