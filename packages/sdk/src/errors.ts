/** An RFC 9457 problem, as the EGOS API answers every error. `code` is stable; switch on it. */
export interface Problem {
    type: string;
    title: string;
    status: number;
    code: string;
    detail?: string;
    /** With rate_limited and unavailable: seconds to wait. */
    retryAfterSec?: number;
    /** With insufficient_scope: the scope the token needs. */
    scope?: string;
    /** With invalid_input: what is wrong, field by field. */
    issues?: Array<{ path?: string; message?: string }>;
    [key: string]: unknown;
}

function isProblem(value: unknown): value is Problem {
    return typeof value === 'object' && value !== null
        && typeof (value as Problem).code === 'string'
        && typeof (value as Problem).status === 'number';
}

/** An error answer from the EGOS API. */
export class EgosApiError extends Error {
    readonly status: number;
    /** The problem's stable code, or `http_<status>` when the answer wasn't a problem. */
    readonly code: string;
    readonly problem: Problem;
    readonly retryAfterSec: number | undefined;
    readonly scope: string | undefined;
    readonly issues: Problem['issues'];
    /** The server's request id (`x-request-id`), to quote when reporting a problem. */
    readonly requestId: string | undefined;

    constructor(problem: Problem, requestId?: string) {
        super(problem.detail ? `${problem.title}: ${problem.detail}` : problem.title);
        this.name = 'EgosApiError';
        this.status = problem.status;
        this.code = problem.code;
        this.problem = problem;
        this.retryAfterSec = problem.retryAfterSec;
        this.scope = problem.scope;
        this.issues = problem.issues;
        this.requestId = requestId;
    }

    /** The error for a response, whatever its body. A Retry-After header fills in retryAfterSec. */
    static from(body: unknown, response: Response): EgosApiError {
        const requestId = response.headers.get('x-request-id') ?? undefined;
        const retryAfter = response.headers.get('retry-after');
        const headerSeconds = retryAfter && /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter.trim()) : undefined;
        if (isProblem(body)) {
            return new EgosApiError(body.retryAfterSec === undefined && headerSeconds !== undefined ? { ...body, retryAfterSec: headerSeconds } : body, requestId);
        }
        const title = typeof body === 'string' && body.trim() !== '' ? body.trim().slice(0, 200) : response.statusText || `HTTP ${response.status}`;
        return new EgosApiError({ type: 'about:blank', title, status: response.status, code: `http_${response.status}`, ...(headerSeconds !== undefined ? { retryAfterSec: headerSeconds } : {}) }, requestId);
    }
}
