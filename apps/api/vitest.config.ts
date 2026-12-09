import { defineConfig } from 'vitest/config';
import path from 'node:path';

const root = path.resolve(__dirname);

export default defineConfig({
  root,
  test: {
    name: 'api',
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // 带真实 SSRF/DNS 校验的巡检类用例（classify / monitor / live probe）单条可达 20s+，
    // Windows CI 上默认 5s 会间歇性超时；放宽到 60s 只影响超时用例，不拖慢正常用例
    testTimeout: 60_000,
    // 这些用例各自做真实 DNS 预检；文件级并行会瞬间打满本机 DNS 解析器并造成
    // 「偶发解析失败 → 源被 SSRF 拦截」的伪失败。顺序执行在本机实测耗时相同
    fileParallelism: false,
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
