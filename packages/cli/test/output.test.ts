import { describe, expect, it } from 'vitest';
import { table } from '../src/output.js';

const RAW_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;

describe('table', () => {
    it('escapes headings, which can come from API keys, before measuring widths', () => {
        const ESC = '\u001b';
        const key = `na${ESC}[2Jme`;
        const out = table([{ [key]: 'x' }, { [key]: 'longer value' }], [key], [key]);
        expect(out).not.toMatch(RAW_CONTROL);
        const [head, first] = out.split('\n');
        expect(head).toBe(String.raw`na\u001b[2Jme`);
        // Aligned on the escaped text: the first value column starts where the heading does.
        expect(first).toBe('x');
    });

    it('aligns columns by the escaped width of every cell and heading', () => {
        const ESC = '\u001b';
        const out = table([{ a: `${ESC}[31m`, b: 'y' }], ['a', 'b'], [`A${ESC}`, 'B']);
        const [head, row] = out.split('\n');
        expect(head!.indexOf('B')).toBe(row!.indexOf('y'));
        expect(out).not.toMatch(RAW_CONTROL);
    });
});
