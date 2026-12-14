import { defineConfig } from 'tsdown';

export const tsdown = defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: false,
  clean: true,
  shims: false,
  minify: false,
  sourcemap: false,
});
