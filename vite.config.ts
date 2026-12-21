import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built bundle works from GitHub Pages project
  // subpaths as well as from the filesystem.
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
  },
});
