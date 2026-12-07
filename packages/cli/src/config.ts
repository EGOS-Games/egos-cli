import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Io } from './io.js';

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

export function loadConfig(dir: string): Config {
    try {
        const parsed = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')) as Partial<Config>;
        return { currentOrg: parsed.currentOrg ?? null, orgs: parsed.orgs ?? {} };
    } catch {
        return { currentOrg: null, orgs: {} };
    }
}

export function saveConfig(dir: string, config: Config): void {
    ensureDir(dir);
    writeFileSync(join(dir, 'config.json'), `${JSON.stringify(config, null, 4)}\n`, { mode: 0o600 });
}

/** The org `ref` names: its id, or its name (any case). Null when none or several match. */
export function findOrg(config: Config, ref: string): string | null {
    if (config.orgs[ref]) return ref;
    const matches = Object.entries(config.orgs).filter(([, org]) => org.name.toLowerCase() === ref.toLowerCase());
    return matches.length === 1 ? matches[0]![0] : null;
}
