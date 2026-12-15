import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { fileParallelism: false, include: ['tests/**/*.test.ts'], globalSetup: ['tests/global.ts'], env: { DB_NAME: 'tableloop_test' }, testTimeout: 20000, hookTimeout: 60000 } });
