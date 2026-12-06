import { defineConfig } from 'vitest/config';
import path from 'node:path';

const root = path.resolve(__dirname);

export default defineConfig({
  root,
  test: {
    name: 'api',
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
  resolve: {
    alias: [
      { find: 'next/server', replacement: path.resolve(root, 'src/lib/next-server.ts') },
      { find: /^@libretv\/shared\/(.*)$/, replacement: path.resolve(root, '../../packages/shared/src/$1') },
      { find: '@libretv/shared', replacement: path.resolve(root, '../../packages/shared/src/index.ts') },
      { find: '@', replacement: path.resolve(root, 'src') },
    ],
  },
});
