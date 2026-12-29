import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  root: resolve(__dirname),
  base: './',
  publicDir: 'public',
  build: { outDir: '../own-pwa-dist', emptyOutDir: true },
});
