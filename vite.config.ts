import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built bundle works from GitHub Pages project
  // subpaths as well as from the filesystem.
  base: './',
  build: {
    // The standalone HTML embeds the game bundle, including its unit art.
    assetsInlineLimit: path => path.includes('/src/render/art/') ? true : undefined,
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
  },
});
