import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { exclude: ['tests/web/**', '**/node_modules/**'], testTimeout: 30_000 } });
