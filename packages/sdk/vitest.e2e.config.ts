import { defineConfig } from 'vitest/config';

// The SDK against a live EGOS API (test/e2e/live.e2e.test.ts). Skipped
// without EGOS_E2E_TOKEN.
export default defineConfig({
    test: {
        include: ['test/e2e/**/*.e2e.test.ts'],
        testTimeout: 30_000,
    },
});
