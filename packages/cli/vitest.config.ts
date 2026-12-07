import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        // Test against the SDK's source, so the tests don't need it built.
        alias: { '@egos/sdk': fileURLToPath(new URL('../sdk/src/index.ts', import.meta.url)) },
    },
});
