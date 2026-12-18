import { DEFAULT_BASE_URL, EgosApiError, createEgosClient, type EgosClient } from '@egos/sdk';
import { configDir, findOrg, loadConfig, type Config } from './config.js';
import { CredentialStore, accountFor } from './credentials.js';
import { CliError, EXIT, type Io } from './io.js';
import { safeText } from './output.js';
import { CLI_VERSION } from './version.js';

/** Options every command takes. */
export interface GlobalOptions {
    json?: boolean;
    org?: string;
    apiUrl?: string;
}

export function storeFor(io: Io, dir = configDir(io)): CredentialStore {
    return new CredentialStore(dir, io.keyring, io.env.EGOS_CREDENTIAL_STORE === 'file');
}

/** Plain http is allowed to these hosts only: this machine. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * An API base URL the CLI will send a token to: https, or plain http to this
 * machine only, with no credentials in it. Returned normalized (no trailing
 * slash) for comparing; anything else is a usage error.
 */
export function checkApiUrl(raw: string): string {
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new CliError(`Not a URL: "${safeText(raw)}". The API URL looks like https://studio.egos.games/api/v1.`, EXIT.usage);
    }
    if (url.username || url.password) throw new CliError('The API URL must not contain a user name or password.', EXIT.usage);
    const secure = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
    if (!secure) {
        throw new CliError(`The API URL must use https (plain http only to localhost): ${safeText(raw)}`, EXIT.usage);
    }
    return url.toString().replace(/\/+$/, '');
}

/** The API URL asked for on this run, if any: --api-url, then EGOS_API_URL. */
function requestedApiUrl(io: Io, options: GlobalOptions): string | undefined {
    return options.apiUrl || io.env.EGOS_API_URL || undefined;
}

/**
 * The API a new login sends its token to: --api-url on the command line, else
 * the public API. EGOS_API_URL is ignored here, so a planted one (a repo's
 * .envrc, a CI environment) can't receive a freshly pasted token.
 */
export function loginApiUrl(options: GlobalOptions): string {
    return checkApiUrl(options.apiUrl || DEFAULT_BASE_URL);
}

export function clientFor(io: Io, token: string, apiUrl: string): EgosClient {
    return createEgosClient({
        token,
        baseUrl: apiUrl,
        userAgent: `egos-cli/${CLI_VERSION}`,
        onDeprecation: (notice) => {
            const sunset = notice.sunset ? ` It stops working on ${safeText(notice.sunset)}.` : '';
            io.stderr(`warning: ${notice.method} ${safeText(notice.path)} is deprecated.${sunset} Update the CLI: npm install -g @egos/cli\n`);
        },
    });
}

/**
 * The client for a command: EGOS_TOKEN, else the stored login for --org or the current org.
 *
 * A stored token goes only to the API it was created for (security review of
 * #2): an --api-url or EGOS_API_URL naming another API is refused, so neither
 * can send a keychain token to another host. EGOS_TOKEN may use EGOS_API_URL,
 * since both come from the same environment; every URL must be https or
 * loopback.
 */
export async function authenticatedClient(io: Io, options: GlobalOptions): Promise<{ client: EgosClient; apiUrl: string }> {
    if (io.env.EGOS_TOKEN) {
        if (options.org) throw new CliError("--org can't be used with EGOS_TOKEN: the token decides the organization.", EXIT.usage);
        const apiUrl = checkApiUrl(requestedApiUrl(io, options) ?? DEFAULT_BASE_URL);
        return { client: clientFor(io, io.env.EGOS_TOKEN, apiUrl), apiUrl };
    }
    const dir = configDir(io);
    const config: Config = loadConfig(dir);
    const orgId = options.org ? findOrg(config, options.org) : config.currentOrg;
    if (options.org && !orgId) throw new CliError(`Not logged in to an org called "${safeText(options.org)}". See egos org list.`, EXIT.auth);
    const org = orgId ? config.orgs[orgId] : undefined;
    if (!orgId || !org) {
        throw new CliError('Not logged in. Run `egos login --with-token` with a personal access token on stdin, or set EGOS_TOKEN.', EXIT.auth);
    }
    const apiUrl = checkApiUrl(org.apiUrl);
    const requested = requestedApiUrl(io, options);
    if (requested !== undefined && checkApiUrl(requested) !== apiUrl) {
        throw new CliError(
            `The login for ${safeText(org.name)} only sends its token to ${safeText(apiUrl)}, not ${safeText(requested)}. `
            + 'To use another API, set EGOS_TOKEN for it, or log in there: egos login --with-token --api-url <url>.',
            EXIT.usage,
        );
    }
    // Looked up under the URL it will be sent to: a token stored for another API isn't found.
    const token = await storeFor(io, dir).get(accountFor(orgId, apiUrl), org.store);
    if (!token) throw new CliError(`The token for ${safeText(org.name)} is missing. Log in again: egos login --with-token`, EXIT.auth);
    return { client: clientFor(io, token, apiUrl), apiUrl };
}

/** An API error as a CliError with the right exit code. */
export function describeApiError(error: unknown, apiUrl: string): CliError {
    if (error instanceof CliError) return error;
    if (error instanceof EgosApiError) {
        // Everything from the API is escaped: titles, scopes, issues and ids are server text.
        const ref = error.requestId ? ` (request ${safeText(error.requestId)})` : '';
        switch (error.code) {
            case 'unauthenticated':
                return new CliError(`The API refused the token (unauthenticated). It may have expired or been revoked; log in again: egos login --with-token${ref}`, EXIT.auth);
            case 'insufficient_scope':
                return new CliError(`The token doesn't have the ${safeText(error.scope ?? 'needed')} scope. Create a token with it, then: egos login --with-token${ref}`, EXIT.auth);
            case 'rate_limited':
                return new CliError(`Rate limited (rate_limited). Try again in ${Number(error.retryAfterSec ?? 60)} s.${ref}`);
            case 'invalid_input': {
                const issues = (error.issues ?? []).map((i) => `\n  ${i.path ? `${safeText(i.path)}: ` : ''}${safeText(i.message ?? '')}`).join('');
                return new CliError(`${safeText(error.message)} (invalid_input)${issues}${ref}`);
            }
            default:
                return new CliError(`${safeText(error.message)} (${safeText(error.code)})${ref}`);
        }
    }
    const cause = error instanceof Error && error.cause instanceof Error ? `: ${safeText(error.cause.message)}` : error instanceof Error ? `: ${safeText(error.message)}` : '';
    return new CliError(`Could not reach ${apiUrl}${cause}`);
}
