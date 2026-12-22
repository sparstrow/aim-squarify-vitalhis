import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts', 'src/cli/migrate.ts', 'src/cli/create-user.ts', 'src/cli/api-key.ts', 'src/cli/clockify-sync.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // The shared package ships as TypeScript source, so bundle it in.
  noExternal: ['@vitalhis/shared'],
});
