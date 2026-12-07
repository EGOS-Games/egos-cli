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
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value).replace(/\s+/g, ' ');
}

/** A column's heading: `slot.name` → `SLOT NAME`, `playerCount` → `PLAYER COUNT`. */
export function heading(column: string): string {
    return column
        .split('.')
        .map((part) => part.replace(/([a-z0-9])([A-Z])/g, '$1 $2'))
        .join(' ')
        .toUpperCase();
}

/** Rows as an aligned text table under `columns`' headings. */
export function table(rows: unknown[], columns: string[], headings: string[] = columns.map(heading)): string {
    const cells = rows.map((row) => columns.map((column) => cell(valueAt(row, column))));
    const widths = headings.map((h, i) => Math.max(h.length, ...cells.map((r) => r[i]!.length)));
    const line = (values: string[]) => values.map((v, i) => (i === values.length - 1 ? v : v.padEnd(widths[i]!))).join('  ').trimEnd();
    return [line(headings), ...cells.map(line)].join('\n') + '\n';
}

export function json(value: unknown): string {
    return `${JSON.stringify(value, null, 2)}\n`;
}
