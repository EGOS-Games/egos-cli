import { Command, InvalidArgumentError, Option } from 'commander';
import { unwrap } from '@egos/sdk';
import { authenticatedClient, describeApiError, type GlobalOptions } from '../context.js';
import { OPERATION_COMMANDS, type CommandParameter, type OperationCommand } from '../generated/commands.js';
import type { Io } from '../io.js';
import { json, safeText, table } from '../output.js';

/** `includeIgnored` → `include-ignored`. */
function kebab(name: string): string {
    return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

function camel(flag: string): string {
    return flag.replace(/-([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
}

function numberParser(param: CommandParameter) {
    return (value: string): number => {
        const n = Number(value);
        if (value.trim() === '' || Number.isNaN(n) || (param.type === 'integer' && !Number.isInteger(n))) {
            throw new InvalidArgumentError(`Expected ${param.type === 'integer' ? 'a whole number' : 'a number'}.`);
        }
        if (param.minimum !== undefined && n < param.minimum) throw new InvalidArgumentError(`Must be at least ${param.minimum}.`);
        if (param.maximum !== undefined && n > param.maximum) throw new InvalidArgumentError(`Must be at most ${param.maximum}.`);
        return n;
    };
}

function optionFor(param: CommandParameter): Option {
    const flag = kebab(param.name);
    const option = param.type === 'boolean'
        ? new Option(`--${flag}`, param.description)
        : new Option(`--${flag} <${param.type === 'string' ? 'value' : param.type}>`, param.description);
    if (param.enum) option.choices(param.enum);
    if (param.type === 'integer' || param.type === 'number') option.argParser(numberParser(param));
    if (param.required) option.makeOptionMandatory();
    return option;
}

function action(io: Io, op: OperationCommand, pathParams: CommandParameter[], queryParams: CommandParameter[]) {
    return async (...args: unknown[]) => {
        const command = args[args.length - 1] as Command;
        const globals = command.optsWithGlobals<GlobalOptions & { all?: boolean } & Record<string, unknown>>();
        const path: Record<string, string> = {};
        pathParams.forEach((param, i) => {
            path[param.name] = String(args[i]);
        });
        const query: Record<string, unknown> = {};
        for (const param of queryParams) {
            const value = globals[camel(kebab(param.name))];
            if (value !== undefined) query[param.name] = value;
        }

        const { client, apiUrl } = await authenticatedClient(io, globals);
        // The path and parameters come from the spec at run time, so the typed
        // client is called through its untyped `request`.
        const call = (q: Record<string, unknown>) => unwrap((client.request as unknown as (
            method: string, url: string, init: object) => Promise<{ data?: unknown; error?: unknown; response: Response }>)(
            op.method.toLowerCase(), op.path, { params: { path, query: q } }));

        let body: unknown;
        try {
            if (op.paginated && globals.all) {
                const items: unknown[] = [];
                let cursor = query.cursor as string | undefined;
                for (;;) {
                    const page = (await call({ ...query, cursor })) as { items: unknown[]; nextCursor: string | null };
                    items.push(...page.items);
                    if (!page.nextCursor) break;
                    cursor = page.nextCursor;
                }
                body = { items, nextCursor: null };
            } else {
                body = await call(query);
            }
        } catch (error) {
            throw describeApiError(error, apiUrl);
        }

        if (globals.json) {
            io.stdout(json(body));
            return;
        }
        const list = body && typeof body === 'object' && Array.isArray((body as { items?: unknown }).items) ? (body as { items: unknown[]; nextCursor?: string | null }) : null;
        const rows = list ? list.items : [body];
        if (rows.length === 0) io.stderr('No results.\n');
        else io.stdout(table(rows, op.columns.length > 0 ? op.columns : Object.keys(rows[0] as object)));
        if (list?.nextCursor) io.stderr(`More results: add --cursor ${safeText(list.nextCursor)}, or --all for every page.\n`);
    };
}

function commandFor(io: Io, op: OperationCommand, name: string): Command {
    const pathParams = op.parameters.filter((p) => p.in === 'path');
    const queryParams = op.parameters.filter((p) => p.in === 'query');
    const command = new Command(name).description(op.summary);
    for (const param of pathParams) command.argument(`<${param.name}>`, param.description);
    for (const param of queryParams) command.addOption(optionFor(param));
    if (op.paginated) command.option('--all', 'follow every page');
    if (op.scope) command.addHelpText('after', `\nNeeds a token with the ${op.scope} scope.`);
    command.action(action(io, op, pathParams, queryParams));
    return command;
}

/** The commands generated from the spec's x-egos-cli: `whoami`, `games list`, `games get` … */
export function operationCommands(io: Io): Command[] {
    const top: Command[] = [];
    const groups = new Map<string, Command>();
    for (const op of OPERATION_COMMANDS) {
        const [first, second] = op.command;
        if (!first) continue;
        if (!second) {
            top.push(commandFor(io, op, first));
            continue;
        }
        let group = groups.get(first);
        if (!group) {
            group = new Command(first).description(`${first[0]!.toUpperCase()}${first.slice(1)}`);
            groups.set(first, group);
            top.push(group);
        }
        group.addCommand(commandFor(io, op, second));
    }
    return top;
}
