/**
 * Characters a terminal acts on rather than shows: C0 controls (ESC, CR, BEL …),
 * DEL, C1 controls (0x9b is a one-byte CSI on some terminals), the Unicode line
 * and paragraph separators, and bidi overrides and isolates (which reorder what
 * the user sees).
 */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/**
 * What JSON.stringify leaves raw: it escapes C0 controls inside strings, and
 * the only C0 characters outside strings are its own newlines.
 */
const UNSAFE_IN_JSON = /[\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** The same set, but keeping the CLI's own newline and tab. */
const UNSAFE_IN_OUTPUT = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

function escapeChar(c: string): string {
    return `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
}

/**
 * Text from the API made safe for a terminal: every control character,
 * newline included, is shown as `\u001b`-style text instead of acted on. Use it
 * on every API-sourced value the CLI prints (names, titles, cursors, ids).
 */
export function safeText(value: unknown): string {
    return String(value).replace(UNSAFE, escapeChar);
}

/**
 * The last line of defence on everything the CLI writes: escapes control
 * characters, keeping its own newlines and tabs.
 */
export function safeOutput(text: string): string {
    return text.replace(UNSAFE_IN_OUTPUT, escapeChar);
}

/** The value at a dotted path (`slot.name`), or undefined. */
export function valueAt(row: unknown, path: string): unknown {
    let node: unknown = row;
    for (const key of path.split('.')) {
        if (node === null || typeof node !== 'object') return undefined;
        node = (node as Record<string, unknown>)[key];
    }
    return node;
}

function cell(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (Array.isArray(value)) return value.map(cell).join(', ');
    if (typeof value === 'object') return json(value).trim().replace(/\s*\n\s*/g, ' ');
    return safeText(String(value).replace(/[ \t]+/g, ' '));
}

/** A column's heading: `slot.name` → `SLOT NAME`, `playerCount` → `PLAYER COUNT`. */
export function heading(column: string): string {
    return column
        .split('.')
        .map((part) => part.replace(/([a-z0-9])([A-Z])/g, '$1 $2'))
        .join(' ')
        .toUpperCase();
}

/** Rows as an aligned text table under `columns`' headings. Every cell is `safeText`. */
export function table(rows: unknown[], columns: string[], headings: string[] = columns.map(heading)): string {
    // Headings can come from API keys (a command with no columns uses the row's
    // keys): escaped before the widths are measured, like every cell.
    const heads = headings.map(safeText);
    const cells = rows.map((row) => columns.map((column) => cell(valueAt(row, column))));
    const widths = heads.map((h, i) => Math.max(h.length, ...cells.map((r) => r[i]!.length)));
    const line = (values: string[]) => values.map((v, i) => (i === values.length - 1 ? v : v.padEnd(widths[i]!))).join('  ').trimEnd();
    return [line(heads), ...cells.map(line)].join('\n') + '\n';
}

/**
 * JSON for --json. JSON.stringify escapes C0 controls but leaves C1 controls,
 * line separators and bidi controls raw; they are escaped too (as valid JSON
 * `\u` escapes), so the output parses back to the same values.
 */
export function json(value: unknown): string {
    return `${JSON.stringify(value, null, 2).replace(UNSAFE_IN_JSON, escapeChar)}\n`;
}
