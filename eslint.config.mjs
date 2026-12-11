import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { FlatCompat } from '@eslint/eslintrc';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    ignores: ['.next/**', 'node_modules/**', 'next-env.d.ts'],
  },
  {
    rules: {
      // 播放器与 ArtPlayer/hls.js 交互处存在少量受控的 any（第三方类型未覆盖），
      // 保留告警即可，不阻塞构建
      '@typescript-eslint/no-explicit-any': 'warn',
      // 本仓为纯 App Router Monorepo（apps/web/src/app），无 pages 目录，
      // 显式指向 App Router 目录，避免 lint 脚本探测 Pages directory 产生告警
      '@next/next/no-html-link-for-pages': ['error', 'apps/web/src/app'],
    },
  },
];

export default eslintConfig;
