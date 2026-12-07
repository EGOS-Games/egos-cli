import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CliError, EXIT, type Io } from './io.js';

/** Where a login's token is kept. */
export type StoreKind = 'keychain' | 'file';

/** One org the CLI is logged in to. The token itself is never in this file. */
export interface OrgLogin {
    name: string;
    userName: string;
    role: string;
    scopes: string[];
    apiUrl: string;
    store: StoreKind;
    loggedInAt: string;
}

export interface Config {
    currentOrg: string | null;
    orgs: Record<string, OrgLogin>;
}

/** The CLI's config directory: EGOS_CONFIG_DIR, else %APPDATA%\egos on Windows, else $XDG_CONFIG_HOME/egos or ~/.config/egos. */
export function configDir(io: Io): string {
    if (io.env.EGOS_CONFIG_DIR) return io.env.EGOS_CONFIG_DIR;
    if (io.platform === 'win32' && io.env.APPDATA) return join(io.env.APPDATA, 'egos');
    return join(io.env.XDG_CONFIG_HOME || join(io.homedir, '.config'), 'egos');
}

export function ensureDir(dir: string): void {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
}

/**
 * Writes a file only the user can read: an existing file is set to 0600
 * before anything is written into it, and a new one is created 0600. (On
 * Windows the mode bits don't apply; the file inherits the ACL of the user's
 * profile directory.)
 */
export function writePrivateFile(path: string, data: string): void {
    if (existsSync(path)) chmodSync(path, 0o600);
    writeFileSync(path, data, { mode: 0o600 });
}

/**
 * Refuses a config file or directory that belongs to another user or that
 * group or others can write: someone else could point a login at their own
 * API. POSIX only; on Windows the profile folder's ACL protects it.
 */
export function assertPrivate(path: string): void {
    if (process.platform === 'win32' || typeof process.getuid !== 'function') return;
    let stat;
    try {
        stat = statSync(path);
    } catch {
        return; // Not there yet: nothing to trust or distrust.
    }
    if (stat.uid !== process.getuid()) {
        throw new CliError(`${path} belongs to another user, so the CLI won't use it.`, EXIT.usage);
    }
    if ((stat.mode & 0o022) !== 0) {
        throw new CliError(`${path} can be changed by other users (mode ${(stat.mode & 0o777).toString(8)}). Fix it with: chmod go-w ${path}`, EXIT.usage);
    }
}

export function loadConfig(dir: string): Config {
    assertPrivate(dir);
    assertPrivate(join(dir, 'config.json'));
    try {
        const parsed = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')) as Partial<Config>;
        return { currentOrg: parsed.currentOrg ?? null, orgs: parsed.orgs ?? {} };
    } catch {
        return { currentOrg: null, orgs: {} };
    }
}

export function saveConfig(dir: string, config: Config): void {
    ensureDir(dir);
    writePrivateFile(join(dir, 'config.json'), `${JSON.stringify(config, null, 4)}\n`);
}

/** The org `ref` names: its id, or its name (any case). Null when none or several match. */
export function findOrg(config: Config, ref: string): string | null {
    if (config.orgs[ref]) return ref;
    const matches = Object.entries(config.orgs).filter(([, org]) => org.name.toLowerCase() === ref.toLowerCase());
    return matches.length === 1 ? matches[0]![0] : null;
}
