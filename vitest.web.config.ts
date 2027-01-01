import { defineConfig } from 'vitest/config';

// Needs a finished `npm run web:build`. Pick browsers with BROWSERS=chromium,firefox,webkit.
export default defineConfig({ test: { include: ['tests/web/**/*.test.ts'], testTimeout: 90_000, hookTimeout: 60_000, expect: { poll: { timeout: 20_000 } } } });
