import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../src/main.js';
import type { KeyringEntry } from '../src/credentials.js';

export interface CliResult {
    code: number;
    stdout: string;
    stderr: string;
}

/** An in-memory keyring, or one that fails like a headless Linux box with no secret service. */
export function fakeKeyring(options: { broken?: boolean } = {}) {
    const secrets = new Map<string, string>();
    const factory = (service: string, account: string): KeyringEntry => {
        const key = `${service}/${account}`;
        return {
            async getPassword() {
                if (options.broken) throw new Error('Platform secure storage failure: no secret service');
                return secrets.get(key) ?? null;
            },
            async setPassword(password: string) {
                if (options.broken) throw new Error('Platform secure storage failure: no secret service');
                secrets.set(key, password);
            },
            async deletePassword() {
                if (options.broken) throw new Error('Platform secure storage failure: no secret service');
                return secrets.delete(key);
            },
        };
    };
    return { factory, secrets };
}

/** A temporary config directory and a CLI runner bound to it and to the mock API. */
export function cliEnv(apiUrl: string, options: { keyring?: ReturnType<typeof fakeKeyring> | null; env?: Record<string, string> } = {}) {
    const configDir = mkdtempSync(join(tmpdir(), 'egos-cli-test-'));
    const keyring = options.keyring === undefined ? fakeKeyring() : options.keyring;
    const baseEnv: Record<string, string> = { EGOS_CONFIG_DIR: configDir, EGOS_API_URL: apiUrl, ...options.env };

    async function egos(args: string[], input: { stdin?: string; env?: Record<string, string>; stdinIsTTY?: boolean } = {}): Promise<CliResult> {
        let stdout = '';
        let stderr = '';
        const code = await run(args, {
            stdout: (text) => {
                stdout += text;
            },
            stderr: (text) => {
                stderr += text;
            },
            readStdin: async () => input.stdin ?? '',
            stdinIsTTY: input.stdinIsTTY ?? false,
            env: { ...baseEnv, ...input.env },
            platform: process.platform,
            homedir: configDir,
            keyring: keyring ? keyring.factory : null,
        });
        return { code, stdout, stderr };
    }

    return { egos, configDir, keyring, cleanup: () => rmSync(configDir, { recursive: true, force: true }) };
}

