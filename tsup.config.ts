import { defineConfig } from 'tsup';

// ESM + CJS with declarations for both, no runtime dependencies. Node >= 22, Deno, Bun, browsers and
// edge runtimes load the ESM build; the CJS build serves `require()`.
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  target: 'es2022',
  platform: 'neutral',
  sourcemap: true,
  clean: true,
});
