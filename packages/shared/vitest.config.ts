import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: __dirname,
  test: {
    name: 'shared',
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
