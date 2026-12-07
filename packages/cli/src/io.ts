import type { KeyringFactory } from './credentials.js';

/** Everything the CLI touches outside itself, so tests can stand in for it. */
export interface Io {
    stdout: (text: string) => void;
    stderr: (text: string) => void;
    /** stdin as text: everything piped in, or one line typed at a terminal. */
    readStdin: () => Promise<string>;
    stdinIsTTY: boolean;
    env: Record<string, string | undefined>;
    platform: NodeJS.Platform;
    homedir: string;
    /** The OS keychain, or null where there is none. */
    keyring: KeyringFactory | null;
}

/** Exit codes: 0 ok, 1 the command failed, 2 a usage error, 4 not logged in or the token can't do it. */
export const EXIT = { ok: 0, failed: 1, usage: 2, auth: 4 } as const;

/** An error the CLI reports with its message and exits with `code`. */
export class CliError extends Error {
    constructor(message: string, readonly code: number = EXIT.failed) {
        super(message);
        this.name = 'CliError';
    }
}
