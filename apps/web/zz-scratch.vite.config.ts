// Local preview only: a second web app on 5183 (dev) / 5184 (demo), beside the main checkout.
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  server: { port: mode === 'demo' ? 5184 : 5183, strictPort: true, proxy: { '/api': mode === 'demo' ? 'http://localhost:3012' : 'http://localhost:3011' } },
}));
