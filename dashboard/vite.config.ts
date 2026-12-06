import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const bridgeHttp = process.env['VITE_BRIDGE_HTTP'] ?? 'http://127.0.0.1:8787';
const bridgeWs = process.env['VITE_BRIDGE_WS'] ?? 'ws://127.0.0.1:8787';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/ws': {
        target: bridgeWs,
        ws: true,
        changeOrigin: true,
      },
      '/api': {
        target: bridgeHttp,
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy: {
      '/ws': {
        target: bridgeWs,
        ws: true,
        changeOrigin: true,
      },
      '/api': {
        target: bridgeHttp,
        changeOrigin: true,
      },
    },
  },
});
