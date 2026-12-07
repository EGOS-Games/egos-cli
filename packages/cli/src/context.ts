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

/** The API base: --api-url, then EGOS_API_URL, then the org's, then the public API. */
export function apiUrlFor(io: Io, options: GlobalOptions, orgApiUrl?: string): string {
    return options.apiUrl || io.env.EGOS_API_URL || orgApiUrl || DEFAULT_BASE_URL;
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

/** The client for a command: EGOS_TOKEN, else the stored login for --org or the current org. */
export async function authenticatedClient(io: Io, options: GlobalOptions): Promise<{ client: EgosClient; apiUrl: string }> {
    if (io.env.EGOS_TOKEN) {
        const apiUrl = apiUrlFor(io, options);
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
    const token = await storeFor(io, dir).get(accountFor(orgId), org.store);
    if (!token) throw new CliError(`The token for ${safeText(org.name)} is missing. Log in again: egos login --with-token`, EXIT.auth);
    const apiUrl = apiUrlFor(io, options, org.apiUrl);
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
