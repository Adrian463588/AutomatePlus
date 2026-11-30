import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../frontend/sidecar/src/workbench.ts', import.meta.url));
const output = fileURLToPath(new URL('../frontend/sidecar/dist/workbench.cjs', import.meta.url));

await build({
  entryPoints: [source],
  outfile: output,
  bundle: true,
  platform: 'node',
  target: 'node22',
  external: ['playwright', '@playwright/test'],
});
