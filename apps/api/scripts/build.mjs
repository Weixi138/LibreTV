import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '..');
const sharedRoot = path.resolve(root, '../../packages/shared/src');

const sharedSubpaths = {
  name: 'shared-subpaths',
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /^@libretv\/shared\/(.*)$/ }, (args) => ({
      path: path.join(sharedRoot, `${args.path.split('/').pop()}.ts`),
    }));
  },
};

await build({
  entryPoints: [path.join(root, 'src/index.ts')],
  outfile: path.join(root, 'dist/index.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  plugins: [sharedSubpaths],
  alias: {
    '@': path.join(root, 'src'),
    '@libretv/shared': path.join(sharedRoot, 'index.ts'),
    'next/server': path.join(root, 'src/lib/next-server.ts'),
  },
  logLevel: 'info',
});
