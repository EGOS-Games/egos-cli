// A mock EGOS API built from spec/openapi.json, for the SDK's and CLI's
// tests. It serves every operation in the spec on a local port:
//
// - checks the bearer token (only tokens given to `addToken` are valid);
// - checks path and query parameters against their schemas (400
//   invalid_input as the API answers, with `issues`);
// - answers with a body sampled from the response schema, so the shape
//   matches the spec;
// - lets a test override any operation's answer (`on`), queue answers
//   (`once`), and read back every request it received (`requests`).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Schema = { [key: string]: any };

export interface Operation {
    operationId: string;
    method: string;
    path: string;
    parameters: Array<{ name: string; in: string; required?: boolean; schema?: Schema }>;
    responseSchema: Schema | undefined;
}

export interface RecordedRequest {
    operationId: string | null;
    method: string;
    path: string;
    query: Record<string, string>;
    headers: Record<string, string>;
    body: string;
}

export interface MockReply {
    status?: number;
    body?: unknown;
    headers?: Record<string, string>;
}

export type MockHandler = (request: RecordedRequest & { pathParams: Record<string, string>; token: string | null }) => MockReply | undefined;

/** A token's identity: what GET /me answers for it. */
export interface MockIdentity {
    userName?: string;
    orgId?: string;
    orgName?: string;
    role?: string;
    scopes?: string[];
}

export const SPEC_PATH = fileURLToPath(new URL('../spec/openapi.json', import.meta.url));

export function loadSpec(): Schema {
    return JSON.parse(readFileSync(SPEC_PATH, 'utf8')) as Schema;
}

function resolveRef(spec: Schema, schema: Schema | undefined): Schema | undefined {
    if (!schema || typeof schema.$ref !== 'string') return schema;
    const parts = schema.$ref.replace(/^#\//, '').split('/');
    let node: any = spec;
    for (const part of parts) node = node?.[part];
    return node as Schema;
}

export function operationsOf(spec: Schema): Operation[] {
    const operations: Operation[] = [];
    for (const [path, item] of Object.entries<Schema>(spec.paths ?? {})) {
        for (const [method, op] of Object.entries<Schema>(item)) {
            if (!['get', 'put', 'post', 'delete', 'patch'].includes(method)) continue;
            const ok = op.responses?.['200'] ?? op.responses?.['201'];
            const content = ok?.content?.['application/json'];
            operations.push({
                operationId: op.operationId,
                method: method.toUpperCase(),
                path,
                parameters: (op.parameters ?? []).map((p: Schema) => resolveRef(spec, p) as Operation['parameters'][number]),
                responseSchema: resolveRef(spec, content?.schema),
            });
        }
    }
    return operations;
}

/** A value of `schema`, deterministic: required properties only, one array item, the first enum value. */
export function sample(spec: Schema, schema: Schema | undefined, name = 'value'): Json {
    const s = resolveRef(spec, schema);
    if (!s) return null;
    if (s.const !== undefined) return s.const as Json;
    if (Array.isArray(s.enum) && s.enum.length > 0) return s.enum[0] as Json;
    if (s.oneOf || s.anyOf) return sample(spec, (s.oneOf ?? s.anyOf)[0], name);
    const types: string[] = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
    const type = types.find((t) => t !== 'null') ?? types[0] ?? (s.properties ? 'object' : 'string');
    switch (type) {
        case 'null':
            return null;
        case 'boolean':
            return true;
        case 'integer':
        case 'number':
            return typeof s.minimum === 'number' ? s.minimum : 1;
        case 'array':
            return [sample(spec, s.items, name)];
        case 'object': {
            const out: { [key: string]: Json } = {};
            for (const key of s.required ?? []) out[key] = sample(spec, s.properties?.[key], key);
            return out;
        }
        default:
            if (s.format === 'date-time' || /At$|^(created|modified|date|lastSeen|startTime|endTime)$/.test(name)) return '2026-12-01T10:00:00.000Z';
            if (s.pattern === '^[0-9a-f]{24}$') return 'a'.repeat(24);
            return `${name}-1`;
    }
}

/** Why `value` doesn't fit a parameter's schema, or null when it does. */
function checkParam(spec: Schema, schema: Schema | undefined, value: string): string | null {
    const s = resolveRef(spec, schema) ?? {};
    const types: string[] = Array.isArray(s.type) ? s.type : s.type ? [s.type] : ['string'];
    if (types.includes('integer')) {
        if (!/^-?\d+$/.test(value)) return 'Expected an integer';
        const n = Number(value);
        if (typeof s.minimum === 'number' && n < s.minimum) return `Must be at least ${s.minimum}`;
        if (typeof s.maximum === 'number' && n > s.maximum) return `Must be at most ${s.maximum}`;
        return null;
    }
    if (types.includes('boolean')) return value === 'true' || value === 'false' ? null : 'Expected true or false';
    if (Array.isArray(s.enum) && !s.enum.includes(value)) return `Expected one of ${s.enum.join(', ')}`;
    if (typeof s.pattern === 'string' && !new RegExp(s.pattern).test(value)) return `Must match ${s.pattern}`;
    if (typeof s.maxLength === 'number' && value.length > s.maxLength) return `At most ${s.maxLength} characters`;
    return null;
}

function problem(status: number, code: string, title: string, extra: Record<string, unknown> = {}): MockReply {
    return {
        status,
        headers: { 'content-type': 'application/problem+json' },
        body: { type: `https://studio.egos.games/api/v1/problems/${code}`, title, status, code, ...extra },
    };
}

export class MockEgosApi {
    readonly spec = loadSpec();
    readonly operations = operationsOf(this.spec);
    readonly requests: RecordedRequest[] = [];
    private readonly tokens = new Map<string, MockIdentity>();
    private readonly handlers = new Map<string, MockHandler>();
    private readonly queued = new Map<string, MockReply[]>();
    private server: Server | undefined;
    url = '';

    /** A token the server accepts, and who it is. */
    addToken(token: string, identity: MockIdentity = {}): void {
        this.tokens.set(token, identity);
    }

    /** Answer `operationId` with `handler` (undefined falls back to the sampled answer). */
    on(operationId: string, handler: MockHandler): void {
        this.handlers.set(operationId, handler);
    }

    /** Answer the next calls of `operationId` with these replies, in order, then as usual. */
    once(operationId: string, ...replies: MockReply[]): void {
        this.queued.set(operationId, [...(this.queued.get(operationId) ?? []), ...replies]);
    }

    callsTo(operationId: string): RecordedRequest[] {
        return this.requests.filter((r) => r.operationId === operationId);
    }

    async start(): Promise<string> {
        this.server = createServer((req, res) => {
            void this.handle(req, res);
        });
        await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
        const { port } = this.server.address() as AddressInfo;
        this.url = `http://127.0.0.1:${port}/api/v1`;
        return this.url;
    }

    async stop(): Promise<void> {
        await new Promise<void>((resolve, reject) => this.server?.close((error) => (error ? reject(error) : resolve())));
    }

    private match(method: string, path: string): { op: Operation; pathParams: Record<string, string> } | null {
        for (const op of this.operations) {
            if (op.method !== method) continue;
            const names: string[] = [];
            const pattern = new RegExp(`^${op.path.replace(/\{([^}]+)\}/g, (_m, name: string) => {
                names.push(name);
                return '([^/]+)';
            })}$`);
            const m = pattern.exec(path);
            if (!m) continue;
            const pathParams: Record<string, string> = {};
            names.forEach((name, i) => {
                pathParams[name] = decodeURIComponent(m[i + 1] ?? '');
            });
            return { op, pathParams };
        }
        return null;
    }

    private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const url = new URL(req.url ?? '/', 'http://localhost');
        const path = url.pathname.replace(/^\/api\/v1/, '') || '/';
        const method = (req.method ?? 'GET').toUpperCase();
        const headers: Record<string, string> = {};
        for (const [key, value] of Object.entries(req.headers)) headers[key] = Array.isArray(value) ? value.join(', ') : value ?? '';
        const query = Object.fromEntries(url.searchParams.entries());
        const found = this.match(method, path);
        const recorded: RecordedRequest = { operationId: found?.op.operationId ?? null, method, path, query, headers, body: Buffer.concat(chunks).toString('utf8') };
        this.requests.push(recorded);
        const reply = this.reply(recorded, found);
        const status = reply.status ?? 200;
        res.writeHead(status, { 'content-type': 'application/json', ...reply.headers });
        res.end(reply.body === undefined ? '' : JSON.stringify(reply.body));
    }

    private reply(request: RecordedRequest, found: { op: Operation; pathParams: Record<string, string> } | null): MockReply {
        const auth = request.headers.authorization ?? '';
        const token = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : null;
        const operationId = found?.op.operationId ?? `${request.method} ${request.path}`;

        // Custom routes (not in the spec) can still be answered through `on`/`once`.
        const queue = this.queued.get(operationId);
        if (queue && queue.length > 0) return queue.shift()!;
        const custom = this.handlers.get(operationId);
        if (!found) {
            const reply = custom?.({ ...request, pathParams: {}, token });
            return reply ?? problem(404, 'not_found', 'Not found');
        }
        if (!token || !this.tokens.has(token)) return problem(401, 'unauthenticated', 'No valid bearer token');

        const issues: Array<{ path: string; message: string }> = [];
        for (const param of found.op.parameters) {
            const value = param.in === 'path' ? found.pathParams[param.name] : param.in === 'query' ? request.query[param.name] : undefined;
            if (value === undefined) {
                if (param.required) issues.push({ path: param.name, message: 'Required' });
                continue;
            }
            const why = checkParam(this.spec, param.schema, value);
            if (why) issues.push({ path: param.name, message: why });
        }
        const known = new Set(found.op.parameters.filter((p) => p.in === 'query').map((p) => p.name));
        for (const key of Object.keys(request.query)) {
            if (!known.has(key)) issues.push({ path: key, message: 'Unknown parameter' });
        }
        if (issues.length > 0) return problem(400, 'invalid_input', 'The request is not valid', { issues });

        const reply = custom?.({ ...request, pathParams: found.pathParams, token });
        if (reply) return reply;
        if (found.op.operationId === 'me.get') return { body: this.me(token) };
        return { body: sample(this.spec, found.op.responseSchema) };
    }

    private me(token: string): Json {
        const id = this.tokens.get(token) ?? {};
        const body = sample(this.spec, this.operations.find((o) => o.operationId === 'me.get')?.responseSchema) as { [key: string]: Json };
        return {
            ...body,
            user: { id: 'user-1', name: id.userName ?? 'Ada Lovelace' },
            org: { id: id.orgId ?? 'org-1', name: id.orgName ?? 'Vault Rooms' },
            role: id.role ?? 'owner',
            scopes: id.scopes ?? ['egos:read'],
        };
    }
}
