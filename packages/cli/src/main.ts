import { Command, CommanderError } from 'commander';
import { authCommands } from './commands/auth.js';
import { operationCommands } from './commands/operations.js';
import { orgCommand } from './commands/org.js';
import { CliError, EXIT, type Io } from './io.js';
import { safeOutput } from './output.js';
import { CLI_VERSION } from './version.js';

function program(io: Io): Command {
    const egos = new Command('egos')
        .description('The EGOS command line. Log in with egos login --with-token, then try egos games list.')
        .version(CLI_VERSION, '-v, --version')
        .option('--json', 'print the API\'s answer as JSON')
        .option('--org <org>', 'act in this org (id or name) instead of the current one')
        .option('--api-url <url>', 'the API base URL (https). A stored login only talks to its own API; with EGOS_TOKEN, the default is EGOS_API_URL, else https://studio.egos.games/api/v1')
        .showHelpAfterError('(add --help for usage)')
        .enablePositionalOptions(false);
    for (const command of [...authCommands(io), orgCommand(io), ...operationCommands(io)]) egos.addCommand(command);

    // Every command and subcommand writes through io and never exits the process.
    const configure = (command: Command) => {
        command.exitOverride();
        command.configureOutput({ writeOut: io.stdout, writeErr: io.stderr });
        command.commands.forEach(configure);
    };
    configure(egos);
    return egos;
}

/**
 * Runs the CLI with `argv` (without node and the script) and returns the exit code.
 * Everything it writes goes through `safeOutput`, so no control sequence from
 * the API can reach the terminal (values are also escaped where they're printed).
 */
export async function run(argv: string[], rawIo: Io): Promise<number> {
    const io: Io = {
        ...rawIo,
        stdout: (text) => rawIo.stdout(safeOutput(text)),
        stderr: (text) => rawIo.stderr(safeOutput(text)),
    };
    try {
        await program(io).parseAsync(argv, { from: 'user' });
        return EXIT.ok;
    } catch (error) {
        if (error instanceof CommanderError) {
            // Help and --version exit 0; any other commander error is a usage error.
            return error.exitCode === 0 ? EXIT.ok : EXIT.usage;
        }
        if (error instanceof CliError) {
            io.stderr(`error: ${error.message}\n`);
            return error.code;
        }
        io.stderr(`error: ${error instanceof Error ? error.message : String(error)}\n`);
        return EXIT.failed;
    }
}
