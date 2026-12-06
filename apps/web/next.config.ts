import path from 'node:path';
import type { NextConfig } from 'next';

const apiTarget = process.env.API_INTERNAL_URL || 'http://127.0.0.1:8081';

const nextConfig: NextConfig = {
  output: process.env.DOCKER_BUILD === '1' ? 'standalone' : undefined,
  outputFileTracingRoot: path.join(__dirname, '../..'),
  reactStrictMode: true,
  env: { APP_VERSION: process.env.APP_VERSION || '4.0.0' },
  images: { unoptimized: true },
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${apiTarget}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
