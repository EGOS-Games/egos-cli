// The SDK against a live EGOS API (egos-cloud#1613, plan PR 12 and 13):
// the dev environment, with a personal access token of a test org that has
// the public API on. Read only: nothing here changes the org.
//
//     EGOS_E2E_TOKEN     a personal access token (egos_pat_…) with egos:read,
//                        and no other scope, of a test org on dev
//     EGOS_E2E_BASE_URL  default https://dev.egos.games/api/v1
//
// Without EGOS_E2E_TOKEN every test is skipped, so CI stays green until the
// secret exists. Production is refused: never point this at egos.games.
//
// Run: pnpm run test:e2e (the default test run leaves this folder out).

import { describe, expect, it } from 'vitest';
import { EgosApiError, collect, createEgosClient, unwrap } from '../../src/index.js';

const TOKEN = process.env.EGOS_E2E_TOKEN ?? '';
const BASE_URL = (process.env.EGOS_E2E_BASE_URL || 'https://dev.egos.games/api/v1').replace(/\/+$/, '');
const PROD_HOSTS = new Set(['egos.games', 'www.egos.games', 'studio.egos.games', 'docs.egos.games']);

/** A Mongo-shaped id nothing has. */
const MISSING_ID = 'ffffffffffffffffffffffff';

if (TOKEN && PROD_HOSTS.has(new URL(BASE_URL).hostname)) {
    throw new Error('The live e2e reads a test org: never run it against production');
}

const client = createEgosClient({ token: TOKEN, baseUrl: BASE_URL, userAgent: 'egos-sdk-e2e' });

interface McpAnswer {
    status: number;
    message: any;
}

let rpcId = 0;

/** One MCP tools/call over raw JSON-RPC, with the same token, at the API's /api/mcp. */
async function mcpTool(name: string, args: Record<string, unknown> = {}): Promise<McpAnswer> {
    rpcId += 1;
    const id = rpcId;
    const res = await fetch(new URL('/api/mcp', BASE_URL), {
        method: 'POST',
        headers: {
            authorization: `Bearer ${TOKEN}`,
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'mcp-protocol-version': '2025-11-25',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
    });
    const text = await res.text();
    let message: any = null;
    try {
        message = JSON.parse(text);
    } catch {
        for (const line of text.split('\n')) {
            if (!line.startsWith('data:')) continue;
            try {
                const parsed = JSON.parse(line.slice(5).trim());
                if (parsed.id === id) message = parsed;
            } catch {
                // a keep-alive or partial line
            }
        }
    }
    return { status: res.status, message };
}

function structured(answer: McpAnswer): any {
    expect(answer.status).toBe(200);
    expect(answer.message?.result?.isError, JSON.stringify(answer.message)).not.toBe(true);
    return answer.message.result.structuredContent;
}

async function errorOf(call: Promise<unknown>): Promise<EgosApiError> {
    const error = await call.then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(EgosApiError);
    return error as EgosApiError;
}

describe.skipIf(!TOKEN)('the SDK against the live API', () => {
    it('reads the member and org the token acts for', async () => {
        const me = await unwrap(client.GET('/me'));
        expect(me.via).toBe('api');
        expect(me.org.id).toMatch(/^[0-9a-f]{24}$/);
        expect(me.scopes).toContain('egos:read');
    });

    it('pages through the games with cursors, and the pages add up to one long page', async () => {
        const paged = await collect(
            (cursor) => unwrap(client.GET('/games', { params: { query: { cursor, limit: 1 } } })),
            { maxPages: 5 },
        );
        const ids = paged.map((game) => game.id);
        expect(new Set(ids).size, 'no game twice').toBe(ids.length);
        const long = await unwrap(client.GET('/games', { params: { query: { limit: 100 } } }));
        expect(long.items.slice(0, ids.length).map((game) => game.id)).toEqual(ids);
    });

    it('reads one game as the list shows it', async () => {
        const { items } = await unwrap(client.GET('/games', { params: { query: { limit: 1 } } }));
        const first = items[0];
        if (!first) return;
        const game = await unwrap(client.GET('/games/{gameId}', { params: { path: { gameId: first.id } } }));
        expect([game.id, game.name]).toEqual([first.id, first.name]);
    });

    it('answers MCP the same as REST, for the same token', async () => {
        const me = await unwrap(client.GET('/me'));
        const viaMcp = structured(await mcpTool('me_get'));
        expect(viaMcp.via).toBe('mcp');
        expect({ ...viaMcp, via: 'api' }).toEqual(me);

        const games = await unwrap(client.GET('/games', { params: { query: { limit: 100 } } }));
        expect(structured(await mcpTool('games_list', { limit: 100 }))).toEqual(games);
    });

    it('raises EgosApiError with the stable code, over REST and MCP alike', async () => {
        const missing = await errorOf(unwrap(client.GET('/games/{gameId}', { params: { path: { gameId: MISSING_ID } } })));
        expect([missing.status, missing.code]).toEqual([404, 'not_found']);
        const viaMcp = await mcpTool('games_get', { gameId: MISSING_ID });
        expect(viaMcp.message?.result?.isError).toBe(true);
        expect(viaMcp.message.result.structuredContent?.error?.code).toBe('not_found');

        const stranger = createEgosClient({ token: 'egos_pat_not_a_real_token', baseUrl: BASE_URL, maxRetries: 0 });
        const refused = await errorOf(unwrap(stranger.GET('/me')));
        // 401 once publicApi is on for everyone; while it is targeted at some
        // orgs, a caller that isn't a flagged org's valid token gets 404
        expect([401, 404]).toContain(refused.status);
    });
});
