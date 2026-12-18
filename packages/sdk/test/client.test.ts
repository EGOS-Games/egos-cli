import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MockEgosApi } from '../../../test/mock-server.js';
import { DEFAULT_BASE_URL, EgosApiError, createEgosClient, paginate, unwrap, type EgosClientOptions } from '../src/index.js';

const TOKEN = 'egos_pat_test_read';
const api = new MockEgosApi();
let baseUrl = '';
const sleeps: number[] = [];

beforeAll(async () => {
    baseUrl = await api.start();
    api.addToken(TOKEN, { orgName: 'Vault Rooms', userName: 'Ada Lovelace', role: 'gamemaster' });
});
afterAll(() => api.stop());
afterEach(() => {
    api.requests.length = 0;
    sleeps.length = 0;
});

function client(options: Partial<EgosClientOptions> = {}) {
    return createEgosClient({
        baseUrl,
        token: TOKEN,
        sleep: async (ms) => {
            sleeps.push(ms);
        },
        ...options,
    });
}

describe('createEgosClient', () => {
    it('defaults to the public API', () => {
        expect(DEFAULT_BASE_URL).toBe('https://studio.egos.games/api/v1');
    });

    it('sends the bearer token and reads a typed answer', async () => {
        const me = await unwrap(client().GET('/me'));
        expect(me.org.name).toBe('Vault Rooms');
        expect(me.role).toBe('gamemaster');
        const [request] = api.callsTo('me.get');
        expect(request?.headers.authorization).toBe(`Bearer ${TOKEN}`);
        expect(request?.headers.accept).toContain('application/json');
        expect(request?.headers['user-agent']).toMatch(/^egos-sdk\//);
    });

    it('asks a token provider for the token on every call', async () => {
        const provider = vi.fn(async () => TOKEN);
        const c = client({ token: provider });
        await unwrap(c.GET('/me'));
        await unwrap(c.GET('/me'));
        expect(provider).toHaveBeenCalledTimes(2);
    });

    it('sends path and query parameters as the spec has them', async () => {
        const c = client();
        await unwrap(c.GET('/games/{gameId}', { params: { path: { gameId: 'g 1' } } }));
        await unwrap(c.GET('/games', { params: { query: { search: 'vault', limit: 10 } } }));
        expect(api.callsTo('games.get')[0]?.path).toBe('/games/g%201');
        expect(api.callsTo('games.list')[0]?.query).toEqual({ search: 'vault', limit: '10' });
    });

    it('adds a userAgent suffix', async () => {
        await unwrap(client({ userAgent: 'egos-cli/0.1.0' }).GET('/me'));
        expect(api.callsTo('me.get')[0]?.headers['user-agent']).toMatch(/^egos-cli\/0\.1\.0 egos-sdk\//);
    });
});

describe('errors', () => {
    it('throws an EgosApiError carrying the problem', async () => {
        const c = client({ token: 'egos_pat_unknown' });
        const error = await unwrap(c.GET('/me')).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(EgosApiError);
        expect(error).toMatchObject({ status: 401, code: 'unauthenticated' });
        expect((error as EgosApiError).message).toContain('No valid bearer token');
    });

    it('keeps the scope of an insufficient_scope answer, and the request id', async () => {
        api.once('games.list', {
            status: 403,
            headers: { 'content-type': 'application/problem+json', 'x-request-id': 'req-42' },
            body: { type: 'about:blank', title: 'The token lacks a scope', status: 403, code: 'insufficient_scope', scope: 'egos:write' },
        });
        const error = (await unwrap(client().GET('/games')).catch((e: unknown) => e)) as EgosApiError;
        expect(error.code).toBe('insufficient_scope');
        expect(error.scope).toBe('egos:write');
        expect(error.requestId).toBe('req-42');
    });

    it('keeps the issues of an invalid_input answer', async () => {
        const error = (await unwrap(client().GET('/games', { params: { query: { limit: 500 } } })).catch((e: unknown) => e)) as EgosApiError;
        expect(error.code).toBe('invalid_input');
        expect(error.issues).toEqual([{ path: 'limit', message: 'Must be at most 100' }]);
    });

    it('turns a non-problem error body into an error too', async () => {
        api.once('games.list', { status: 502, headers: { 'content-type': 'text/plain' }, body: 'Bad gateway' });
        const error = (await unwrap(client({ maxRetries: 0 }).GET('/games')).catch((e: unknown) => e)) as EgosApiError;
        expect(error).toBeInstanceOf(EgosApiError);
        expect(error.status).toBe(502);
        expect(error.code).toBe('http_502');
    });
});

describe('retries on 429 and 503', () => {
    const limited = (headers: Record<string, string> = {}, extra: Record<string, unknown> = {}) => ({
        status: 429,
        headers: { 'content-type': 'application/problem+json', ...headers },
        body: { type: 'about:blank', title: 'Too many requests', status: 429, code: 'rate_limited', ...extra },
    });

    it('waits for Retry-After, then succeeds', async () => {
        api.once('games.list', limited({ 'retry-after': '2' }));
        const page = await unwrap(client().GET('/games'));
        expect(page.items).toHaveLength(1);
        expect(api.callsTo('games.list')).toHaveLength(2);
        expect(sleeps).toEqual([2000]);
    });

    it('uses the problem\'s retryAfterSec when there is no header', async () => {
        api.once('games.list', limited({}, { retryAfterSec: 3 }));
        await unwrap(client().GET('/games'));
        expect(sleeps).toEqual([3000]);
    });

    it('falls back to RateLimit-Reset, then to backoff', async () => {
        api.once('games.list', limited({ 'ratelimit-reset': '4' }), limited());
        await unwrap(client({ random: () => 0 }).GET('/games'));
        expect(sleeps).toEqual([4000, 2000]);
    });

    it('retries a 503 the same way', async () => {
        api.once('games.list', { status: 503, headers: { 'content-type': 'application/problem+json', 'retry-after': '1' }, body: { type: 'about:blank', title: 'Unavailable', status: 503, code: 'unavailable' } });
        await unwrap(client().GET('/games'));
        expect(api.callsTo('games.list')).toHaveLength(2);
    });

    it('retries a 500 whose code is unavailable (the EGOS cloud\'s answer, egos-cloud#1980)', async () => {
        api.once('games.list', { status: 500, headers: { 'content-type': 'application/problem+json', 'retry-after': '2' }, body: { type: 'about:blank', title: 'Unavailable', status: 500, code: 'unavailable' } });
        await unwrap(client().GET('/games'));
        expect(api.callsTo('games.list')).toHaveLength(2);
        expect(sleeps).toEqual([2000]);
    });

    it('gives up after maxRetries and throws the last answer', async () => {
        api.once('games.list', limited({ 'retry-after': '1' }), limited({ 'retry-after': '1' }), limited({ 'retry-after': '1' }));
        const error = (await unwrap(client({ maxRetries: 2 }).GET('/games')).catch((e: unknown) => e)) as EgosApiError;
        expect(error.code).toBe('rate_limited');
        expect(api.callsTo('games.list')).toHaveLength(3);
        expect(error.retryAfterSec).toBe(1);
    });

    it('does not wait longer than maxRetryDelayMs: it answers instead', async () => {
        api.once('games.list', limited({ 'retry-after': '120' }));
        const error = (await unwrap(client({ maxRetryDelayMs: 30_000 }).GET('/games')).catch((e: unknown) => e)) as EgosApiError;
        expect(error.code).toBe('rate_limited');
        expect(error.retryAfterSec).toBe(120);
        expect(sleeps).toEqual([]);
    });

    it('does not retry other errors', async () => {
        api.once('games.list', { status: 500, headers: { 'content-type': 'application/problem+json' }, body: { type: 'about:blank', title: 'Boom', status: 500, code: 'internal_error' } });
        await unwrap(client().GET('/games')).catch(() => undefined);
        expect(api.callsTo('games.list')).toHaveLength(1);
    });
});

describe('Idempotency-Key', () => {
    // No write operation is in the spec yet, so these go through `request`
    // to a route the mock answers by hand.
    const post = (c: ReturnType<typeof client>, headers: Record<string, string> = {}) =>
        (c.request as unknown as (m: string, p: string, i: object) => Promise<{ data?: unknown; error?: unknown; response: Response }>)(
            'post', '/changes', { body: { a: 1 }, headers },
        );

    it('adds one to a write, and keeps it across retries', async () => {
        api.once('POST /changes', { status: 429, headers: { 'retry-after': '1' }, body: { code: 'rate_limited', status: 429, title: 'x', type: 'about:blank' } }, { status: 200, body: { ok: true } });
        const result = await post(client());
        expect(result.response.status).toBe(200);
        const [first, second] = api.requests.filter((r) => r.path === '/changes');
        expect(first?.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
        expect(second?.headers['idempotency-key']).toBe(first?.headers['idempotency-key']);
        expect(second?.body).toBe('{"a":1}');
    });

    it('keeps a key the caller gives', async () => {
        api.once('POST /changes', { status: 200, body: { ok: true } });
        await post(client(), { 'Idempotency-Key': 'my-key' });
        expect(api.requests.find((r) => r.path === '/changes')?.headers['idempotency-key']).toBe('my-key');
    });

    it('never adds one to a read', async () => {
        await unwrap(client().GET('/me'));
        expect(api.callsTo('me.get')[0]?.headers['idempotency-key']).toBeUndefined();
    });
});

describe('deprecation', () => {
    it('reports a Deprecation header once per operation', async () => {
        const onDeprecation = vi.fn();
        api.on('games.list', () => ({ headers: { deprecation: '@1767225600', sunset: 'Wed, 01 Dec 2027 00:00:00 GMT' }, body: { items: [], nextCursor: null } }));
        const c = client({ onDeprecation });
        await unwrap(c.GET('/games'));
        await unwrap(c.GET('/games'));
        expect(onDeprecation).toHaveBeenCalledTimes(1);
        expect(onDeprecation).toHaveBeenCalledWith(expect.objectContaining({ method: 'GET', path: '/games', deprecation: '@1767225600', sunset: 'Wed, 01 Dec 2027 00:00:00 GMT' }));
        api.on('games.list', () => undefined);
    });
});

describe('paginate', () => {
    it('follows nextCursor until it is null', async () => {
        const pages: Record<string, { items: Array<{ id: string }>; nextCursor: string | null }> = {
            '': { items: [{ id: 'a' }, { id: 'b' }], nextCursor: 'c'.repeat(24) },
            ['c'.repeat(24)]: { items: [{ id: 'c' }], nextCursor: 'd'.repeat(24) },
            ['d'.repeat(24)]: { items: [{ id: 'd' }], nextCursor: null },
        };
        api.on('games.list', (req) => {
            const page = pages[req.query.cursor ?? ''];
            return { body: { items: page?.items.map((g) => ({ id: g.id, name: g.id, description: '', tags: [], published: true, difficulty: null, created: null, modified: null })), nextCursor: page?.nextCursor ?? null } };
        });
        const c = client();
        const ids: string[] = [];
        for await (const game of paginate((cursor) => unwrap(c.GET('/games', { params: { query: { cursor, limit: 2 } } })))) {
            ids.push(game.id);
        }
        expect(ids).toEqual(['a', 'b', 'c', 'd']);
        expect(api.callsTo('games.list').map((r) => r.query.cursor ?? null)).toEqual([null, 'c'.repeat(24), 'd'.repeat(24)]);
        api.on('games.list', () => undefined);
    });

    it('stops at maxPages', async () => {
        api.on('games.list', () => ({ body: { items: [], nextCursor: 'e'.repeat(24) } }));
        const c = client();
        const seen: unknown[] = [];
        for await (const item of paginate((cursor) => unwrap(c.GET('/games', { params: { query: { cursor } } })), { maxPages: 3 })) seen.push(item);
        expect(api.callsTo('games.list')).toHaveLength(3);
        api.on('games.list', () => undefined);
    });
});
