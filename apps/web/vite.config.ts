import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// `--mode demo`: the demo copy (made-up data, for Knowledge center screenshots) on its own host,
// demo.localhost:5174, so its sign-in cookie stays apart from the dev app's. See docs/knowledge-center.
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  server: {
    port: mode === 'demo' ? 5174 : 5173,
    strictPort: true,
    // Same-origin API in development, so the SameSite=Strict cookie just works.
    proxy: { '/api': mode === 'demo' ? 'http://localhost:3002' : 'http://localhost:3001' },
  },
}));
