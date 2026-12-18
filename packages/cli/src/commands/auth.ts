import { Command } from 'commander';
import { EgosApiError, unwrap } from '@egos/sdk';
import { configDir, findOrg, loadConfig, saveConfig } from '../config.js';
import { accountFor } from '../credentials.js';
import { clientFor, describeApiError, loginApiUrl, storeFor, type GlobalOptions } from '../context.js';
import { CliError, EXIT, type Io } from '../io.js';
import { safeText } from '../output.js';

const TOKEN_PREFIXES = ['egos_pat_', 'egos_at_'];

export function authCommands(io: Io): Command[] {
    const login = new Command('login')
        .description('Log in to an EGOS organization with a personal access token')
        .option('--with-token', 'read a personal access token (egos_pat_…) from stdin')
        .addHelpText('after', '\nThe token is sent to the public API, or to the one given with --api-url on the command line (https, or http to localhost). EGOS_API_URL is not used for a login, and a stored login only ever talks to the API it was created for.')
        .addHelpText('after', '\nCreate a token in EGOS Studio: Settings, AI & API access. In CI, set EGOS_TOKEN instead of logging in.\nBrowser sign-in comes with OAuth in a later version.')
        .action(async (options: { withToken?: boolean }, command: Command) => {
            const globals = command.optsWithGlobals<GlobalOptions>();
            if (!options.withToken) {
                throw new CliError('Browser sign-in isn\'t available yet. Pipe a personal access token: egos login --with-token < token.txt, or set EGOS_TOKEN.', EXIT.usage);
            }
            if (io.stdinIsTTY) io.stderr('Paste a personal access token: ');
            const token = (await io.readStdin()).trim();
            if (!token) throw new CliError('No token on stdin. Pipe one in: egos login --with-token < token.txt', EXIT.usage);
            if (!TOKEN_PREFIXES.some((prefix) => token.startsWith(prefix))) {
                throw new CliError('That isn\'t an EGOS token: it should start with egos_pat_ (a personal access token) or egos_at_.', EXIT.usage);
            }

            // Only the default API or an explicit --api-url: never EGOS_API_URL.
            const apiUrl = loginApiUrl(globals);
            let me;
            try {
                me = await unwrap(clientFor(io, token, apiUrl).GET('/me'));
            } catch (error) {
                if (error instanceof EgosApiError && error.code === 'unauthenticated') {
                    throw new CliError('The API refused the token. Check it hasn\'t expired or been revoked.', EXIT.auth);
                }
                throw describeApiError(error, apiUrl);
            }

            const dir = configDir(io);
            const config = loadConfig(dir);
            const previous = config.orgs[me.org.id];
            // A login to the same org at another API replaces it: its old token goes.
            if (previous && previous.apiUrl !== apiUrl) await storeFor(io, dir).delete(accountFor(me.org.id, previous.apiUrl));
            const store = await storeFor(io, dir).set(accountFor(me.org.id, apiUrl), token);
            config.orgs[me.org.id] = {
                name: me.org.name,
                userName: me.user.name,
                role: me.role,
                scopes: me.scopes,
                apiUrl,
                store,
                loggedInAt: new Date().toISOString(),
            };
            config.currentOrg = me.org.id;
            saveConfig(dir, config);
            const where = store === 'keychain' ? 'the OS keychain' : storeFor(io, dir).filePath;
            io.stdout(`Logged in to ${safeText(me.org.name)} as ${safeText(me.user.name)} (${safeText(me.role)}). Scopes: ${safeText(me.scopes.join(', ') || 'none')}. Token stored in ${safeText(where)}.\n`);
        });

    const logout = new Command('logout')
        .description('Forget the token for an organization (default: the current one)')
        .argument('[org]', 'the org id or name')
        .action(async (ref: string | undefined) => {
            const dir = configDir(io);
            const config = loadConfig(dir);
            const orgId = ref ? findOrg(config, ref) : config.currentOrg;
            const org = orgId ? config.orgs[orgId] : undefined;
            if (!orgId || !org) throw new CliError(ref ? `Not logged in to an org called "${safeText(ref)}".` : 'Not logged in.');
            await storeFor(io, dir).delete(accountFor(orgId, org.apiUrl));
            delete config.orgs[orgId];
            if (config.currentOrg === orgId) config.currentOrg = Object.keys(config.orgs)[0] ?? null;
            saveConfig(dir, config);
            io.stdout(`Logged out of ${safeText(org.name)}. The token still works until it expires or is revoked in EGOS Studio.\n`);
        });

    return [login, logout];
}
