/** One page of a list operation: the items and the cursor of the next page (null on the last). */
export interface Page<T> {
    items: T[];
    nextCursor: string | null;
}

export interface PaginateOptions {
    /** Stop after this many pages. Default: no limit. */
    maxPages?: number;
}

/**
 * Every item of a list operation, page after page. `fetchPage` gets the
 * cursor to send (undefined for the first page) and returns the page.
 *
 *     for await (const game of paginate((cursor) => unwrap(client.GET('/games', { params: { query: { cursor } } })))) { … }
 */
export async function* paginate<T>(fetchPage: (cursor: string | undefined) => Promise<Page<T>>, options: PaginateOptions = {}): AsyncGenerator<T> {
    let cursor: string | undefined;
    for (let page = 0; options.maxPages === undefined || page < options.maxPages; page++) {
        const result = await fetchPage(cursor);
        yield* result.items;
        if (!result.nextCursor) return;
        cursor = result.nextCursor;
    }
}

/** Every item of a list operation, as an array. */
export async function collect<T>(fetchPage: (cursor: string | undefined) => Promise<Page<T>>, options: PaginateOptions = {}): Promise<T[]> {
    const items: T[] = [];
    for await (const item of paginate(fetchPage, options)) items.push(item);
    return items;
}
