import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const port = Number(process.env.VITE_PORT) || 5173;
const apiProxyTarget = process.env.API_PROXY_TARGET || 'http://127.0.0.1:5000';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port,
    strictPort: false,
    proxy: {
      '/api': apiProxyTarget,
    },
  },
  preview: {
    host: '127.0.0.1',
    port,
    strictPort: false,
    proxy: {
      '/api': apiProxyTarget,
    },
  },
});
