import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const gameServer = process.env.GAMES_DEV_SERVER ?? 'http://localhost:8090';

export default defineConfig({
  base: '/games/',
  plugins: [react()],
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
  },
});
