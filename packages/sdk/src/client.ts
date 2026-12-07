import createClient, { type Client } from 'openapi-fetch';
import type { paths } from './generated/schema.js';
import { EgosApiError } from './errors.js';
import { RETRY_STATUSES, retryDelayMs } from './retry.js';
import { SDK_VERSION } from './version.js';

/** The public EGOS API. */
export const DEFAULT_BASE_URL = 'https://studio.egos.games/api/v1';

export interface DeprecationNotice {
    method: string;
    path: string;
    /** The Deprecation header (RFC 9745). */
    deprecation: string;
    /** The Sunset header (RFC 8594), when the server sends one. */
    sunset: string | undefined;
    /** A Link header, when the server sends one. */
    link: string | undefined;
}

export interface EgosClientOptions {
    /**
     * A personal access token (egos_pat_…) or an OAuth access token
     * (egos_at_…), or a function returning one; the function is asked on
     * every request, so it can refresh a token.
     */
    token: string | (() => string | Promise<string>);
    /** Default: the public API, https://studio.egos.games/api/v1. */
    baseUrl?: string;
    /** How many times to try a 429 or 503 again. Default: 3. */
    maxRetries?: number;
    /** The longest the client waits before a retry; a longer wait is answered as the error instead. Default: 60 000. */
    maxRetryDelayMs?: number;
    /** Prepended to the User-Agent, e.g. `my-tool/1.2.0`. */
    userAgent?: string;
    /** Called once per operation that answers with a Deprecation header. Default: a console warning. */
    onDeprecation?: (notice: DeprecationNotice) => void;
    /** The fetch to use. Default: the global fetch. */
    fetch?: typeof globalThis.fetch;
    /** For tests: how to wait. */
    sleep?: (ms: number) => Promise<void>;
    /** For tests: the jitter source. */
    random?: () => number;
}

export type EgosClient = Client<paths>;

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function defaultDeprecationWarning(notice: DeprecationNotice): void {
    const sunset = notice.sunset ? `; it stops working on ${notice.sunset}` : '';
    console.warn(`EGOS API: ${notice.method} ${notice.path} is deprecated${sunset}.`);
}

/**
 * A typed client for the EGOS API (openapi-fetch over the generated types).
 * On top of openapi-fetch it:
 * - sends the bearer token;
 * - gives every write an Idempotency-Key, kept across its retries, unless the caller sets one;
 * - waits and tries again on 429 and 503 (Retry-After, retryAfterSec, RateLimit-Reset, else backoff);
 * - reports Deprecation and Sunset headers once per operation.
 *
 * Use `unwrap` to get the data or an `EgosApiError`, and `paginate` for lists.
 */
export function createEgosClient(options: EgosClientOptions): EgosClient {
    const baseFetch = options.fetch ?? globalThis.fetch;
    const maxRetries = options.maxRetries ?? 3;
    const maxRetryDelayMs = options.maxRetryDelayMs ?? 60_000;
    const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const random = options.random ?? Math.random;
    const onDeprecation = options.onDeprecation ?? defaultDeprecationWarning;
    const userAgent = [options.userAgent, `egos-sdk/${SDK_VERSION}`].filter(Boolean).join(' ');
    const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    const basePath = new URL(baseUrl).pathname.replace(/\/+$/, '');
    const warned = new Set<string>();

    const egosFetch = async (input: Request): Promise<Response> => {
        const token = typeof options.token === 'function' ? await options.token() : options.token;
        const headers = new Headers(input.headers);
        headers.set('authorization', `Bearer ${token}`);
        if (!headers.has('accept')) headers.set('accept', 'application/json, application/problem+json');
        headers.set('user-agent', userAgent);
        if (!READ_METHODS.has(input.method) && !headers.has('idempotency-key')) headers.set('idempotency-key', crypto.randomUUID());
        // Read the body once, so every attempt sends the same bytes.
        const body = READ_METHODS.has(input.method) ? undefined : await input.arrayBuffer();

        for (let attempt = 0; ; attempt++) {
            const response = await baseFetch(new Request(input.url, { method: input.method, headers, body, redirect: input.redirect, signal: input.signal }));
            const deprecation = response.headers.get('deprecation');
            if (deprecation) {
                const path = new URL(input.url).pathname.replace(basePath, '') || '/';
                const key = `${input.method} ${path}`;
                if (!warned.has(key)) {
                    warned.add(key);
                    onDeprecation({ method: input.method, path, deprecation, sunset: response.headers.get('sunset') ?? undefined, link: response.headers.get('link') ?? undefined });
                }
            }
            if (!RETRY_STATUSES.has(response.status) || attempt >= maxRetries) return response;
            const delay = await retryDelayMs(response, attempt, random);
            if (delay > maxRetryDelayMs) return response;
            await response.body?.cancel();
            await sleep(delay);
        }
    };

    return createClient<paths>({ baseUrl, fetch: egosFetch as typeof globalThis.fetch });
}

/**
 * The data of a call, or an `EgosApiError` for an error answer.
 *
 *     const me = await unwrap(client.GET('/me'));
 */
export async function unwrap<D>(call: Promise<{ data?: D; error?: unknown; response: Response }>): Promise<NonNullable<D>> {
    const { data, error, response } = await call;
    if (!response.ok) throw EgosApiError.from(error, response);
    return data as NonNullable<D>;
}
