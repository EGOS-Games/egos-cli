import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CredentialStore } from '../src/credentials.js';
import { fakeKeyring } from './helpers.js';

const dirs: string[] = [];
function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'egos-cred-test-'));
    dirs.push(dir);
    return dir;
}
afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('CredentialStore', () => {
    it('uses the keychain when it works, and leaves no file', async () => {
        const dir = tempDir();
        const keyring = fakeKeyring();
        const store = new CredentialStore(dir, keyring.factory);
        expect(await store.set('org:a', 'egos_pat_1')).toBe('keychain');
        expect(await store.get('org:a', 'keychain')).toBe('egos_pat_1');
        expect(keyring.secrets.get('egos-cli/org:a')).toBe('egos_pat_1');
        expect(existsSync(store.filePath)).toBe(false);
    });

    it('falls back to a 0600 file when the keychain throws', async () => {
        const dir = tempDir();
        const store = new CredentialStore(dir, fakeKeyring({ broken: true }).factory);
        expect(await store.set('org:a', 'egos_pat_1')).toBe('file');
        expect(await store.get('org:a', 'file')).toBe('egos_pat_1');
        if (process.platform !== 'win32') {
            expect(statSync(store.filePath).mode & 0o777).toBe(0o600);
            expect(statSync(dir).mode & 0o777).toBe(0o700);
        }
    });

    it('falls back to the file when there is no keychain at all', async () => {
        const store = new CredentialStore(tempDir(), null);
        expect(await store.set('org:a', 'egos_pat_1')).toBe('file');
    });

    it('keeps several orgs in the file, and delete removes only one', async () => {
        const store = new CredentialStore(tempDir(), null);
        await store.set('org:a', 'egos_pat_a');
        await store.set('org:b', 'egos_pat_b');
        await store.delete('org:a');
        expect(await store.get('org:a', 'file')).toBeNull();
        expect(await store.get('org:b', 'file')).toBe('egos_pat_b');
        expect(JSON.parse(readFileSync(store.filePath, 'utf8'))).toEqual({ tokens: { 'org:b': 'egos_pat_b' } });
    });

    it('moving a login to the keychain clears its old file copy', async () => {
        const dir = tempDir();
        const keyring = fakeKeyring();
        await new CredentialStore(dir, null).set('org:a', 'egos_pat_old');
        await new CredentialStore(dir, keyring.factory).set('org:a', 'egos_pat_new');
        expect(JSON.parse(readFileSync(join(dir, 'credentials.json'), 'utf8'))).toEqual({ tokens: {} });
    });

    it.skipIf(process.platform === 'win32')('tightens an existing, looser file to 0600 before writing a token', async () => {
        const dir = tempDir();
        const store = new CredentialStore(dir, null);
        writeFileSync(store.filePath, '{"tokens":{}}', { mode: 0o644 });
        expect(statSync(store.filePath).mode & 0o777).toBe(0o644);
        await store.set('org:a', 'egos_pat_1');
        expect(statSync(store.filePath).mode & 0o777).toBe(0o600);
    });

    it('honours a preference for the file', async () => {
        const keyring = fakeKeyring();
        const store = new CredentialStore(tempDir(), keyring.factory, true);
        expect(await store.set('org:a', 'egos_pat_1')).toBe('file');
        expect(keyring.secrets.size).toBe(0);
    });
});
