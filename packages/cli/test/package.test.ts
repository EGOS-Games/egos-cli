import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MockEgosApi } from '../../../test/mock-server.js';
import { CLI_VERSION } from '../src/version.js';

const bin = fileURLToPath(new URL('../dist/bin.js', import.meta.url));

describe('package', () => {
    it('reports the version package.json has', () => {
        const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string; bin: Record<string, string> };
        expect(CLI_VERSION).toBe(pkg.version);
        expect(pkg.bin.egos).toBe('./dist/bin.js');
    });
});

// The built binary, run as a user would. `pnpm build` runs before `pnpm test` in CI.
describe('dist/bin.js', () => {
    const api = new MockEgosApi();
    let url = '';
    beforeAll(async () => {
        url = await api.start();
        api.addToken('egos_pat_smoke', { orgName: 'Smoke Rooms' });
    });
    afterAll(() => api.stop());

    // An async spawn: a sync one would block the mock server in this same process.
    const egos = (args: string[], env: Record<string, string> = {}) =>
        new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
            const child = spawn(process.execPath, [bin, ...args], { env: { ...process.env, ...env } });
            let stdout = '';
            let stderr = '';
            child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
            child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
            child.on('close', (status) => resolve({ status, stdout, stderr }));
            child.stdin.end();
        });

    it('prints its version', async () => {
        const result = await egos(['--version']);
        expect(result.status).toBe(0);
        expect(result.stdout.trim()).toBe(CLI_VERSION);
    });

    it('calls the API with EGOS_TOKEN', async () => {
        const result = await egos(['whoami', '--json'], { EGOS_TOKEN: 'egos_pat_smoke', EGOS_API_URL: url });
        expect(result.status).toBe(0);
        expect(JSON.parse(result.stdout).org.name).toBe('Smoke Rooms');
    });

    it('exits 4 when not logged in', async () => {
        const result = await egos(['games', 'list'], { EGOS_CONFIG_DIR: fileURLToPath(new URL('../dist/.no-config', import.meta.url)), EGOS_TOKEN: '' });
        expect(result.status).toBe(4);
    });
});

