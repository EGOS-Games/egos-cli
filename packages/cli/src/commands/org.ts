import { Command } from 'commander';
import { configDir, findOrg, loadConfig, saveConfig } from '../config.js';
import type { GlobalOptions } from '../context.js';
import { CliError, type Io } from '../io.js';
import { json, safeText, table } from '../output.js';

export function orgCommand(io: Io): Command {
    const org = new Command('org').description('The organizations you are logged in to');

    org.command('list')
        .description('List the organizations you are logged in to; * marks the current one')
        .action((_options: unknown, command: Command) => {
            const config = loadConfig(configDir(io));
            const rows = Object.entries(config.orgs).map(([id, o]) => ({
                current: id === config.currentOrg,
                id,
                name: o.name,
                user: o.userName,
                role: o.role,
                scopes: o.scopes,
            }));
            if (command.optsWithGlobals<GlobalOptions>().json) {
                io.stdout(json(rows));
                return;
            }
            if (rows.length === 0) {
                io.stderr('Not logged in to any organization. Run egos login --with-token.\n');
                return;
            }
            io.stdout(table(rows.map((r) => ({ ...r, current: r.current ? '*' : '' })), ['current', 'id', 'name', 'user', 'role'], ['', 'ID', 'NAME', 'USER', 'ROLE']));
        });

    org.command('use')
        .description('Make an organization the current one')
        .argument('<org>', 'the org id or name')
        .action((ref: string) => {
            const dir = configDir(io);
            const config = loadConfig(dir);
            const orgId = findOrg(config, ref);
            if (!orgId) throw new CliError(`Not logged in to an org called "${safeText(ref)}". See egos org list, or log in to it with egos login --with-token.`);
            config.currentOrg = orgId;
            saveConfig(dir, config);
            io.stdout(`Now using ${safeText(config.orgs[orgId]!.name)}.\n`);
        });

    return org;
}
