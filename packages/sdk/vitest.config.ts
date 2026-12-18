import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        // The live e2e runs on its own (vitest.e2e.config.ts, pnpm run test:e2e).
        exclude: [...configDefaults.exclude, 'test/e2e/**'],
    },
});
