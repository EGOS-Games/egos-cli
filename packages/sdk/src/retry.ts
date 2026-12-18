/** Statuses the client waits on and tries again: the server didn't act on the request. */
export const RETRY_STATUSES = new Set([429, 503]);

/**
 * Whether to wait and try `response` again: a status in RETRY_STATUSES, or a
 * 500 whose problem code is `unavailable`. The EGOS cloud answers
 * "unavailable" as a 500, because its host replaces any 502, 503 or 504 with
 * its own page (egos-cloud#1980); 503 stays for other servers.
 */
export async function isRetryable(response: Response): Promise<boolean> {
    if (RETRY_STATUSES.has(response.status)) return true;
    if (response.status !== 500) return false;
    try {
        const body = (await response.clone().json()) as { code?: unknown };
        return body.code === 'unavailable';
    } catch {
        return false;
    }
}

/** Seconds from a Retry-After header: a number of seconds, or an HTTP date. */
function retryAfterHeader(value: string | null, now: number): number | undefined {
    if (!value) return undefined;
    if (/^\d+$/.test(value.trim())) return Number(value.trim());
    const at = Date.parse(value);
    return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - now) / 1000));
}

/** The problem's retryAfterSec, read from a copy of the response. */
async function retryAfterBody(response: Response): Promise<number | undefined> {
    try {
        const body = (await response.clone().json()) as { retryAfterSec?: unknown };
        return typeof body.retryAfterSec === 'number' && body.retryAfterSec >= 0 ? body.retryAfterSec : undefined;
    } catch {
        return undefined;
    }
}

/**
 * How long to wait before trying `response` again, in ms: Retry-After, then
 * the problem's retryAfterSec, then RateLimit-Reset, then exponential backoff
 * with jitter (1 s, 2 s, 4 s … for attempts 0, 1, 2 …).
 */
export async function retryDelayMs(response: Response, attempt: number, random: () => number, now = Date.now()): Promise<number> {
    const seconds = retryAfterHeader(response.headers.get('retry-after'), now)
        ?? await retryAfterBody(response)
        ?? retryAfterHeader(response.headers.get('ratelimit-reset'), now);
    if (seconds !== undefined) return seconds * 1000;
    const base = 1000 * 2 ** attempt;
    return Math.round(base + base * random());
}
