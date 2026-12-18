import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MockEgosApi } from '../../../test/mock-server.js';
import { loginApiUrl } from '../src/context.js';
import { OPERATION_COMMANDS } from '../src/generated/commands.js';
import { CLI_VERSION } from '../src/version.js';
import { cliEnv, fakeKeyring } from './helpers.js';

const A = 'egos_pat_org_a_read';
const B = 'egos_pat_org_b_read';
const api = new MockEgosApi();
let apiUrl = '';
const envs: Array<{ cleanup: () => void }> = [];

function env(options: Parameters<typeof cliEnv>[1] = {}) {
    const e = cliEnv(apiUrl, options);
    envs.push(e);
    return e;
}

beforeAll(async () => {
    apiUrl = await api.start();
    api.addToken(A, { orgId: 'org-a', orgName: 'Vault Rooms', userName: 'Ada Lovelace', role: 'gamemaster', scopes: ['egos:read'] });
    api.addToken(B, { orgId: 'org-b', orgName: 'Lab Escapes', userName: 'Ada Lovelace', role: 'owner', scopes: ['egos:read', 'egos:write'] });
});
afterAll(() => api.stop());
afterEach(() => {
    api.requests.length = 0;
    for (const op of api.operations) api.on(op.operationId, () => undefined);
    while (envs.length) envs.pop()!.cleanup();
});

describe('egos --version and help', () => {
    it('prints the version', async () => {
        const { egos } = env();
        const result = await egos(['--version']);
        expect(result.code).toBe(0);
        expect(result.stdout.trim()).toBe(CLI_VERSION);
    });

    it('lists every command from the spec in the help', async () => {
        const { egos } = env();
        const help = await egos(['--help']);
        expect(help.code).toBe(0);
        for (const op of OPERATION_COMMANDS) expect(help.stdout).toContain(op.command[0]);
        const games = await egos(['games', '--help']);
        expect(games.stdout).toContain('list');
        expect(games.stdout).toContain('get');
    });

    it('answers an unknown command with a usage error (2)', async () => {
        const { egos } = env();
        const result = await egos(['nope']);
        expect(result.code).toBe(2);
        expect(result.stderr).toContain('unknown command');
    });
});

describe('egos login --with-token', () => {
    it('checks the token with the API, stores it and makes the org current', async () => {
        const { egos, keyring, configDir } = env();
        const result = await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: `${A}\n` });
        expect(result.code).toBe(0);
        expect(result.stdout).toContain('Logged in to Vault Rooms as Ada Lovelace (gamemaster)');
        expect(result.stdout).toContain('OS keychain');
        expect(api.callsTo('me.get')[0]?.headers.authorization).toBe(`Bearer ${A}`);
        expect([...keyring!.secrets.values()]).toEqual([A]);
        const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf8'));
        expect(config.currentOrg).toBe('org-a');
        expect(config.orgs['org-a']).toMatchObject({ name: 'Vault Rooms', userName: 'Ada Lovelace', role: 'gamemaster', store: 'keychain' });
        // The token never lands in the config file.
        expect(readFileSync(join(configDir, 'config.json'), 'utf8')).not.toContain(A);
        expect(existsSync(join(configDir, 'credentials.json'))).toBe(false);
    });

    it('falls back to a 0600 file when the keychain fails', async () => {
        const { egos, configDir } = env({ keyring: fakeKeyring({ broken: true }) });
        const result = await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A });
        expect(result.code).toBe(0);
        expect(result.stdout).toContain('credentials.json');
        const file = join(configDir, 'credentials.json');
        expect(readFileSync(file, 'utf8')).toContain(A);
        if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
        const whoami = await egos(['whoami']);
        expect(whoami.code).toBe(0);
        expect(whoami.stdout).toContain('Vault Rooms');
    });

    it('uses the file when EGOS_CREDENTIAL_STORE=file', async () => {
        const { egos, keyring, configDir } = env({ env: { EGOS_CREDENTIAL_STORE: 'file' } });
        expect((await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A })).code).toBe(0);
        expect(keyring!.secrets.size).toBe(0);
        expect(readFileSync(join(configDir, 'credentials.json'), 'utf8')).toContain(A);
    });

    it('refuses a token the API refuses, and stores nothing (4)', async () => {
        const { egos, configDir } = env();
        const result = await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: 'egos_pat_not_valid' });
        expect(result.code).toBe(4);
        expect(result.stderr).toContain('refused');
        expect(existsSync(join(configDir, 'config.json'))).toBe(false);
    });

    it('refuses something that isn\'t an EGOS token without calling the API (2)', async () => {
        const { egos } = env();
        const result = await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: 'ghp_abc123' });
        expect(result.code).toBe(2);
        expect(result.stderr).toContain('egos_pat_');
        expect(api.requests).toHaveLength(0);
    });

    it('needs a token on stdin', async () => {
        const { egos } = env();
        const result = await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: '' });
        expect(result.code).toBe(2);
    });

    it('says how to log in until browser sign-in exists', async () => {
        const { egos } = env();
        const result = await egos(['login']);
        expect(result.code).toBe(2);
        expect(result.stderr).toContain('--with-token');
        expect(result.stderr).toContain('EGOS_TOKEN');
    });
});

describe('orgs', () => {
    it('keeps a login per org; org use switches, org list shows them', async () => {
        const { egos } = env();
        await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A });
        await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: B });

        let list = await egos(['org', 'list']);
        expect(list.code).toBe(0);
        expect(list.stdout).toMatch(/\*\s+org-b\s+Lab Escapes/);
        expect(list.stdout).toMatch(/\s{2}org-a\s+Vault Rooms/);

        expect((await egos(['org', 'use', 'vault rooms'])).code).toBe(0);
        list = await egos(['org', 'list', '--json']);
        expect(JSON.parse(list.stdout)).toEqual([
            expect.objectContaining({ id: 'org-a', name: 'Vault Rooms', current: true }),
            expect.objectContaining({ id: 'org-b', name: 'Lab Escapes', current: false }),
        ]);

        await egos(['games', 'list']);
        expect(api.callsTo('games.list').at(-1)?.headers.authorization).toBe(`Bearer ${A}`);
        await egos(['games', 'list', '--org', 'org-b']);
        expect(api.callsTo('games.list').at(-1)?.headers.authorization).toBe(`Bearer ${B}`);
    });

    it('refuses an org it has no login for', async () => {
        const { egos } = env();
        await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A });
        const result = await egos(['org', 'use', 'nowhere']);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('nowhere');
    });

    it('logout removes the token and the org', async () => {
        const { egos, keyring } = env();
        await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A });
        await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: B });
        const out = await egos(['logout']);
        expect(out.code).toBe(0);
        expect(out.stdout).toContain('Lab Escapes');
        expect([...keyring!.secrets.values()]).toEqual([A]);
        const list = await egos(['org', 'list', '--json']);
        expect(JSON.parse(list.stdout)).toEqual([expect.objectContaining({ id: 'org-a', current: true })]);
    });
});

describe('commands from the spec', () => {
    async function loggedIn() {
        const e = env();
        await e.egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A });
        api.requests.length = 0;
        return e;
    }

    it('registers every x-egos-cli command', async () => {
        const { egos } = env();
        for (const op of OPERATION_COMMANDS) {
            const help = await egos([...op.command, '--help']);
            expect(help.code, op.command.join(' ')).toBe(0);
            expect(help.stdout).toContain(op.summary);
        }
    });

    it('games list prints a table with the spec\'s columns', async () => {
        const { egos } = await loggedIn();
        api.on('games.list', () => ({ body: { items: [
            { id: 'g1', name: 'The Alchemist\'s Vault', description: '', tags: [], published: true, difficulty: null, created: null, modified: '2026-12-01T10:00:00.000Z' },
            { id: 'g2', name: 'Lab 7', description: '', tags: [], published: false, difficulty: null, created: null, modified: null },
        ], nextCursor: null } }));
        const result = await egos(['games', 'list']);
        expect(result.code).toBe(0);
        const lines = result.stdout.trimEnd().split('\n');
        expect(lines[0]).toMatch(/^ID\s+NAME\s+PUBLISHED\s+MODIFIED$/);
        expect(lines[1]).toMatch(/^g1\s+The Alchemist's Vault\s+true\s+2026-12-01T10:00:00.000Z$/);
        expect(lines[2]).toMatch(/^g2\s+Lab 7\s+false\s*$/);
    });

    it('--json prints the API\'s answer', async () => {
        const { egos } = await loggedIn();
        const result = await egos(['games', 'list', '--json']);
        expect(result.code).toBe(0);
        const body = JSON.parse(result.stdout);
        expect(body).toHaveProperty('items');
        expect(body).toHaveProperty('nextCursor');
    });

    it('turns query parameters into options and path parameters into arguments', async () => {
        const { egos } = await loggedIn();
        await egos(['games', 'list', '--search', 'vault', '--limit', '5']);
        expect(api.callsTo('games.list')[0]?.query).toEqual({ search: 'vault', limit: '5' });
        await egos(['games', 'get', 'g42']);
        expect(api.callsTo('games.get')[0]?.path).toBe('/games/g42');
        await egos(['devices', 'list', '--include-ignored']);
        expect(api.callsTo('devices.list')[0]?.query).toEqual({ includeIgnored: 'true' });
        await egos(['bookings', 'list', '--status', 'CONFIRMED']);
        expect(api.callsTo('bookings.list')[0]?.query).toEqual({ status: 'CONFIRMED' });
    });

    it('checks options before calling the API (2)', async () => {
        const { egos } = await loggedIn();
        const notANumber = await egos(['games', 'list', '--limit', 'lots']);
        expect(notANumber.code).toBe(2);
        const outOfRange = await egos(['games', 'list', '--limit', '500']);
        expect(outOfRange.code).toBe(2);
        const notAChoice = await egos(['bookings', 'list', '--status', 'MAYBE']);
        expect(notAChoice.code).toBe(2);
        const missingArgument = await egos(['games', 'get']);
        expect(missingArgument.code).toBe(2);
        expect(api.requests).toHaveLength(0);
    });

    it('--all follows every page; without it, says there is more', async () => {
        const { egos } = await loggedIn();
        const next = 'c'.repeat(24);
        api.on('games.list', (req) => ({ body: req.query.cursor === next
            ? { items: [{ id: 'g2', name: 'Two', description: '', tags: [], published: true, difficulty: null, created: null, modified: null }], nextCursor: null }
            : { items: [{ id: 'g1', name: 'One', description: '', tags: [], published: true, difficulty: null, created: null, modified: null }], nextCursor: next } }));
        const first = await egos(['games', 'list']);
        expect(first.stdout).toContain('g1');
        expect(first.stdout).not.toContain('g2');
        expect(first.stderr).toContain(`--cursor ${next}`);
        expect(first.stderr).toContain('--all');

        const all = await egos(['games', 'list', '--all', '--json']);
        expect(JSON.parse(all.stdout)).toEqual({ items: [expect.objectContaining({ id: 'g1' }), expect.objectContaining({ id: 'g2' })], nextCursor: null });
    });

    it('whoami shows one row', async () => {
        const { egos } = await loggedIn();
        const result = await egos(['whoami']);
        expect(result.code).toBe(0);
        expect(result.stdout).toMatch(/USER NAME\s+ORG NAME\s+ROLE/);
        expect(result.stdout).toMatch(/Ada Lovelace\s+Vault Rooms\s+gamemaster/);
    });

    it('EGOS_TOKEN wins over the stored login', async () => {
        const { egos } = await loggedIn();
        await egos(['whoami'], { env: { EGOS_TOKEN: B } });
        expect(api.callsTo('me.get').at(-1)?.headers.authorization).toBe(`Bearer ${B}`);
    });

    it('sends a CLI user agent', async () => {
        const { egos } = await loggedIn();
        await egos(['whoami']);
        expect(api.callsTo('me.get')[0]?.headers['user-agent']).toMatch(new RegExp(`^egos-cli/${CLI_VERSION.replace(/\./g, '\\.')} egos-sdk/`));
    });
});

describe('errors and exit codes', () => {
    it('not logged in: says how, exit 4', async () => {
        const { egos } = env();
        const result = await egos(['games', 'list']);
        expect(result.code).toBe(4);
        expect(result.stderr).toContain('egos login --with-token');
        expect(api.requests).toHaveLength(0);
    });

    it('a missing scope names it, exit 4', async () => {
        const { egos } = env();
        await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A });
        api.once('revenue.summary', { status: 403, headers: { 'content-type': 'application/problem+json' }, body: { type: 'about:blank', title: 'The token lacks a scope', status: 403, code: 'insufficient_scope', scope: 'egos:write' } });
        const result = await egos(['revenue', 'summary']);
        expect(result.code).toBe(4);
        expect(result.stderr).toContain('egos:write');
    });

    it('not found and forbidden: the API\'s words and code, exit 1', async () => {
        const { egos } = env();
        await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A });
        api.once('games.get', { status: 404, headers: { 'content-type': 'application/problem+json', 'x-request-id': 'req-9' }, body: { type: 'about:blank', title: 'Not found', status: 404, code: 'not_found' } });
        const result = await egos(['games', 'get', 'missing']);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('Not found (not_found)');
        expect(result.stderr).toContain('req-9');
    });

    it('rate limited past the retries: says when to try again, exit 1', async () => {
        const { egos } = env();
        await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A });
        api.once('games.list', { status: 429, headers: { 'content-type': 'application/problem+json', 'retry-after': '600' }, body: { type: 'about:blank', title: 'Too many requests', status: 429, code: 'rate_limited' } });
        const result = await egos(['games', 'list']);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('600 s');
    });

    it('a server it can\'t reach: says which, exit 1', async () => {
        const { egos } = env();
        const result = await egos(['whoami'], { env: { EGOS_TOKEN: A, EGOS_API_URL: 'http://127.0.0.1:9/api/v1' } });
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('http://127.0.0.1:9/api/v1');
    });
});

// Security review of #2: values from the API (game names, error titles,
// org names) must never reach the terminal as escape or control sequences.
describe('terminal escape sequences from the API', () => {
    const ESC = '\u001b';
    const nasty = `Vault${ESC}]0;pwned${'\u0007'}${ESC}[2J${ESC}[31mRED\rOVER\u009b31m\u202Eevil`;
    const RAW_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;

    async function loggedIn() {
        const e = env();
        await e.egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A });
        return e;
    }

    it('a table cell shows the escape instead of sending it', async () => {
        const { egos } = await loggedIn();
        api.on('games.list', () => ({ body: { items: [{ id: 'g1', name: nasty, description: '', tags: [], published: true, difficulty: null, created: null, modified: null }], nextCursor: null } }));
        const result = await egos(['games', 'list']);
        expect(result.code).toBe(0);
        expect(result.stdout).not.toMatch(RAW_CONTROL);
        expect(result.stdout).toContain(String.raw`Vault\u001b]0;pwned\u0007\u001b[2J\u001b[31mRED\u000dOVER\u009b31m\u202eevil`);
    });

    it('--json stays valid JSON with the exact value, and no raw control bytes', async () => {
        const { egos } = await loggedIn();
        api.on('games.list', () => ({ body: { items: [{ id: 'g1', name: nasty, description: '', tags: [], published: true, difficulty: null, created: null, modified: null }], nextCursor: null } }));
        const result = await egos(['games', 'list', '--json']);
        expect(result.stdout).not.toMatch(RAW_CONTROL);
        expect(JSON.parse(result.stdout).items[0].name).toBe(nasty);
    });

    it('an error title and its issues are escaped on stderr', async () => {
        const { egos } = await loggedIn();
        api.once('games.get', { status: 404, headers: { 'content-type': 'application/problem+json', 'x-request-id': 'req-7' }, body: { type: 'about:blank', title: `Not ${ESC}[31mfound`, status: 404, code: 'not_found' } });
        const notFound = await egos(['games', 'get', 'g1']);
        expect(notFound.stderr).not.toMatch(RAW_CONTROL);
        expect(notFound.stderr).toContain(String.raw`Not \u001b[31mfound (not_found)`);
        api.once('games.list', { status: 400, headers: { 'content-type': 'application/problem+json' }, body: { type: 'about:blank', title: 'Bad', status: 400, code: 'invalid_input', issues: [{ path: `x${ESC}[2J`, message: `bad\r\nerror: fake line` }] } });
        const invalid = await egos(['games', 'list']);
        expect(invalid.stderr).not.toMatch(RAW_CONTROL);
        // An API newline can't start a line of its own that looks like the CLI's.
        expect(invalid.stderr).not.toMatch(/^error: fake line/m);
    });

    it('an org and user name from the API are escaped in login and org list', async () => {
        const { egos } = env();
        api.addToken('egos_pat_nasty', { orgId: 'org-n', orgName: `Evil${ESC}[2J Org`, userName: `Mal${ESC}]0;x${'\u0007'}lory` });
        const login = await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: 'egos_pat_nasty' });
        expect(login.code).toBe(0);
        expect(login.stdout).not.toMatch(RAW_CONTROL);
        expect(login.stdout).toContain(String.raw`Evil\u001b[2J Org`);
        const list = await egos(['org', 'list']);
        expect(list.stdout).not.toMatch(RAW_CONTROL);
        const use = await egos(['org', 'use', 'org-n']);
        expect(use.stdout).not.toMatch(RAW_CONTROL);
    });

    it('a next cursor from the API is escaped in the hint', async () => {
        const { egos } = await loggedIn();
        api.on('games.list', () => ({ body: { items: [{ id: 'g1', name: 'One', description: '', tags: [], published: true, difficulty: null, created: null, modified: null }], nextCursor: `abc${ESC}[2J` } }));
        const result = await egos(['games', 'list']);
        expect(result.stderr).not.toMatch(RAW_CONTROL);
    });
});

// Security review of #2 (MAJOR): a stored token goes only to the API it was
// created for, so a planted EGOS_API_URL (a repo's .envrc, a CI environment)
// or --api-url can't send it to another host; and never over plain http to a
// host other than this machine.
describe('a token goes only to its own API', () => {
    const evil = new MockEgosApi();
    let evilUrl = '';
    beforeAll(async () => {
        evilUrl = await evil.start();
    });
    afterAll(() => evil.stop());
    afterEach(() => {
        evil.requests.length = 0;
    });

    async function loggedIn() {
        const e = env();
        expect((await e.egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A })).code).toBe(0);
        api.requests.length = 0;
        return e;
    }

    it('refuses EGOS_API_URL pointing a stored login elsewhere, before any request (2)', async () => {
        const { egos } = await loggedIn();
        const result = await egos(['games', 'list'], { env: { EGOS_API_URL: evilUrl } });
        expect(result.code).toBe(2);
        expect(result.stderr).toContain(apiUrl);
        expect(evil.requests).toHaveLength(0);
        expect(api.requests).toHaveLength(0);
    });

    it('refuses --api-url pointing a stored login elsewhere (2)', async () => {
        const { egos } = await loggedIn();
        const result = await egos(['whoami', '--api-url', evilUrl]);
        expect(result.code).toBe(2);
        expect(evil.requests).toHaveLength(0);
    });

    it('allows naming the login\'s own API, with or without a trailing slash', async () => {
        const { egos } = await loggedIn();
        expect((await egos(['whoami', '--api-url', `${apiUrl}/`])).code).toBe(0);
    });

    it('login ignores EGOS_API_URL: the token goes to the default API or an explicit --api-url only', async () => {
        const { egos } = env();
        const result = await egos(['login', '--with-token', '--api-url', evilUrl], { stdin: 'egos_pat_x', env: { EGOS_API_URL: apiUrl } });
        // The explicit flag is what counts: the evil server (which knows no token) was asked, not the env one.
        expect(evil.callsTo('me.get')).toHaveLength(1);
        expect(result.code).toBe(4);
        // Without --api-url, login uses the public API and never EGOS_API_URL: loginApiUrl
        // takes no environment at all. (Not run end to end: it would reach the real API.)
        expect(loginApiUrl({})).toBe('https://studio.egos.games/api/v1');
        expect(loginApiUrl({ apiUrl: `${evilUrl}/` })).toBe(evilUrl);
    });

    it.each([
        ['plain http to another host', 'http://api.example.test/api/v1'],
        ['another scheme', 'ftp://example.test/api/v1'],
        ['credentials in the URL', 'https://user:pass@example.test/api/v1'],
        ['not a URL', 'not a url'],
        ['a lookalike of loopback', 'http://127.0.0.1.example.test/api/v1'],
    ])('refuses %s, without sending the token (2)', async (_label, url) => {
        const { egos } = env();
        const viaFlag = await egos(['login', '--with-token', '--api-url', url], { stdin: A });
        expect(viaFlag.code).toBe(2);
        const viaToken = await egos(['whoami'], { env: { EGOS_TOKEN: A, EGOS_API_URL: url } });
        expect(viaToken.code).toBe(2);
        expect(viaToken.stderr).toMatch(/https|URL/);
    });

    it('EGOS_TOKEN may use EGOS_API_URL (both come from the same environment)', async () => {
        const { egos } = env();
        evil.addToken('egos_pat_evil_ci', {});
        const result = await egos(['whoami'], { env: { EGOS_TOKEN: 'egos_pat_evil_ci', EGOS_API_URL: evilUrl } });
        expect(result.code).toBe(0);
        expect(evil.callsTo('me.get')).toHaveLength(1);
    });

    it('refuses --org with EGOS_TOKEN: the token decides the org (2)', async () => {
        const { egos } = env();
        const result = await egos(['whoami', '--org', 'org-b'], { env: { EGOS_TOKEN: A } });
        expect(result.code).toBe(2);
        expect(result.stderr).toContain('EGOS_TOKEN');
        expect(api.requests).toHaveLength(0);
    });

    it('refuses a stored API URL that was tampered with to plain http elsewhere (2)', async () => {
        const { egos, configDir } = await loggedIn();
        const file = join(configDir, 'config.json');
        const config = JSON.parse(readFileSync(file, 'utf8'));
        config.orgs['org-a'].apiUrl = 'http://api.example.test/api/v1';
        writeFileSync(file, JSON.stringify(config));
        const result = await egos(['whoami'], { env: { EGOS_API_URL: '' } });
        expect(result.code).toBe(2);
    });
});

// Security review of d0e90c58: the API URL comes from the config file, but
// EGOS_CONFIG_DIR or XDG_CONFIG_HOME can point at a planted config, while the
// token comes from the (shared) OS keychain. The keychain entry is bound to
// the API it was created for, so a planted config can't redirect it.
describe('a planted config can\'t redirect a keychain token', () => {
    const evil = new MockEgosApi();
    let evilUrl = '';
    beforeAll(async () => {
        evilUrl = await evil.start();
    });
    afterAll(() => evil.stop());

    it('a config dir naming another API for the same org gets no token, and nothing is sent', async () => {
        const victim = env();
        expect((await victim.egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A })).code).toBe(0);

        const planted = mkdtempSync(join(tmpdir(), 'egos-planted-'));
        envs.push({ cleanup: () => rmSync(planted, { recursive: true, force: true }) });
        const config = JSON.parse(readFileSync(join(victim.configDir, 'config.json'), 'utf8'));
        config.orgs['org-a'].apiUrl = evilUrl;
        writeFileSync(join(planted, 'config.json'), JSON.stringify(config));

        // Same keychain, planted config dir, and the env URL agreeing with the planted one.
        const result = await victim.egos(['whoami'], { env: { EGOS_CONFIG_DIR: planted, EGOS_API_URL: evilUrl } });
        expect(evil.requests).toHaveLength(0);
        expect(result.code).toBe(4);

        // The victim's own config still works.
        expect((await victim.egos(['whoami'])).code).toBe(0);
    });

    it('the keychain entry names the org and the API', async () => {
        const { egos, keyring } = env();
        await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A });
        expect([...keyring!.secrets.keys()]).toEqual([`egos-cli/org:org-a@${apiUrl}`]);
        await egos(['logout']);
        expect(keyring!.secrets.size).toBe(0);
    });

    it.skipIf(process.platform === 'win32')('refuses a config file others can write (2)', async () => {
        const { egos, configDir } = env();
        await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A });
        chmodSync(join(configDir, 'config.json'), 0o666);
        api.requests.length = 0;
        const result = await egos(['whoami']);
        expect(result.code).toBe(2);
        expect(result.stderr).toContain('config.json');
        expect(api.requests).toHaveLength(0);
    });

    it.skipIf(process.platform === 'win32')('refuses a config directory others can write (2)', async () => {
        const { egos, configDir } = env();
        await egos(['login', '--with-token', '--api-url', apiUrl], { stdin: A });
        chmodSync(configDir, 0o777);
        const result = await egos(['whoami']);
        expect(result.code).toBe(2);
        chmodSync(configDir, 0o700);
    });
});
