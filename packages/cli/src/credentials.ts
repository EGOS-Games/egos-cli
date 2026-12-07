import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AsyncEntry } from '@napi-rs/keyring';
import { ensureDir, writePrivateFile, type StoreKind } from './config.js';

/** One OS keychain entry (the shape of @napi-rs/keyring's AsyncEntry). */
export interface KeyringEntry {
    getPassword(): Promise<string | null>;
    setPassword(password: string): Promise<void>;
    deletePassword(): Promise<boolean>;
}

export type KeyringFactory = (service: string, account: string) => KeyringEntry;

/** The OS keychain: Keychain on macOS, Credential Manager on Windows, the Secret Service on Linux. */
export const osKeyring: KeyringFactory = (service, account) => new AsyncEntry(service, account);

const SERVICE = 'egos-cli';
const FILE = 'credentials.json';

/**
 * Tokens, kept in the OS keychain when it works, else in credentials.json
 * in the config directory, readable by the user only (0600; on Windows the
 * file is in the user's own profile). `EGOS_CREDENTIAL_STORE=file` skips the
 * keychain.
 */
export class CredentialStore {
    constructor(
        private readonly dir: string,
        private readonly keyring: KeyringFactory | null,
        private readonly preferFile = false,
    ) {}

    get filePath(): string {
        return join(this.dir, FILE);
    }

    /** Stores `token` and says where it went. */
    async set(account: string, token: string): Promise<StoreKind> {
        if (this.keyring && !this.preferFile) {
            try {
                const entry = this.keyring(SERVICE, account);
                await entry.setPassword(token);
                if ((await entry.getPassword()) === token) {
                    this.writeFile(account, undefined);
                    return 'keychain';
                }
            } catch {
                // No usable keychain (a headless Linux box, a locked store): use the file.
            }
        }
        this.writeFile(account, token);
        return 'file';
    }

    async get(account: string, kind: StoreKind): Promise<string | null> {
        if (kind === 'keychain' && this.keyring) {
            try {
                return await this.keyring(SERVICE, account).getPassword();
            } catch {
                return null;
            }
        }
        return this.readFile()[account] ?? null;
    }

    async delete(account: string): Promise<void> {
        if (this.keyring) {
            try {
                await this.keyring(SERVICE, account).deletePassword();
            } catch {
                // Nothing there, or no keychain.
            }
        }
        this.writeFile(account, undefined);
    }

    private readFile(): Record<string, string> {
        try {
            return (JSON.parse(readFileSync(this.filePath, 'utf8')) as { tokens?: Record<string, string> }).tokens ?? {};
        } catch {
            return {};
        }
    }

    private writeFile(account: string, token: string | undefined): void {
        const tokens = this.readFile();
        if (token === undefined && !(account in tokens)) return;
        if (token === undefined) delete tokens[account];
        else tokens[account] = token;
        ensureDir(this.dir);
        // The mode is set before the token is written, not after.
        writePrivateFile(this.filePath, `${JSON.stringify({ tokens }, null, 4)}\n`);
    }
}

/**
 * The keychain account for a login: the org and the (normalised) API URL it
 * was created for. Binding the API to the secret means a config file that
 * names another API for the same org (a planted EGOS_CONFIG_DIR or
 * XDG_CONFIG_HOME) finds no token, so the keychain token can't be sent there.
 */
export function accountFor(orgId: string, apiUrl: string): string {
    return `org:${orgId}@${apiUrl}`;
}
