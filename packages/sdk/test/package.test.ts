import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadSpec, operationsOf } from '../../../test/mock-server.js';
import { SDK_VERSION } from '../src/index.js';

describe('package', () => {
    it('sends the version package.json has', () => {
        const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
        expect(SDK_VERSION).toBe(pkg.version);
    });

    it('has generated types for every operation in the spec', () => {
        const generated = readFileSync(new URL('../src/generated/schema.ts', import.meta.url), 'utf8');
        const operations = operationsOf(loadSpec());
        expect(operations.length).toBeGreaterThan(0);
        for (const op of operations) {
            expect(generated).toContain(`"${op.operationId}": {`);
            expect(generated).toContain(`"${op.path}": {`);
        }
    });

    it('carries no URL but the public API in the spec', () => {
        const spec = readFileSync(new URL('../../../spec/openapi.json', import.meta.url), 'utf8');
        const hosts = new Set([...spec.matchAll(/https?:\/\/([^/"'\s)]+)/g)].map((m) => m[1]));
        expect([...hosts]).toEqual(['studio.egos.games']);
    });
});
