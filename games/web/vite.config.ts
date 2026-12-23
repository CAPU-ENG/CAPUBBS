import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const gameServer = process.env.GAMES_DEV_SERVER ?? 'http://localhost:8090';

// Release builds load the hashed files from the CDN, e.g.
// https://asset.chexiecdn.top/assets/games/; everything else stays on the site.
const cdnBase = process.env.GAMES_CDN_BASE?.replace(/\/?$/, '/');

/** Files name each other by full URL, so the base has to be part of their hash. */
function cdn(base: string): Plugin {
  return {
    name: 'games-cdn',
    augmentChunkHash: () => base,
    // Pictures use a connection apart from the one the scripts open.
    transformIndexHtml: () => [{ tag: 'link', attrs: { rel: 'preconnect', href: new URL(base).origin }, injectTo: 'head-prepend' }],
  };
}

export default defineConfig({
  base: '/games/',
  plugins: [react(), ...(cdnBase ? [cdn(cdnBase)] : [])],
  experimental: cdnBase
    ? { renderBuiltUrl: (file, { type }) => (type === 'asset' ? cdnBase + file.replace(/^assets\//, '') : undefined) }
    : undefined,
  server: {
    port: 5180,
    proxy: {
      '/games/api': gameServer,
      '/games/ws': { target: gameServer, ws: true },
    },
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    // React changes far less often than the games, so returning players keep it.
    rollupOptions: { output: { manualChunks: { react: ['react', 'react-dom', 'react-dom/client'] } } },
  },
});
