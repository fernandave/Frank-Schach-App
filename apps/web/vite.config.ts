import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Der Vite-Dev-Server leitet alle Anfragen an /api an das Backend weiter.
 * So spricht das Frontend nie direkt mit Chess.com/Lichess, und das
 * Lichess-Token bleibt im Backend.
 */
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: '127.0.0.1',
    proxy: {
      '/api': 'http://127.0.0.1:3001',
    },
  },
});
