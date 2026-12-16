import { defineConfig } from 'vite';

/**
 * The client is a normal Vite build. In development Vite serves it and forwards `/api` to the
 * Node server on PORT, so the browser still sees one origin exactly as it does in production.
 */
export default defineConfig({
  build: { outDir: 'dist' },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: { '/api': { target: `http://localhost:${process.env.PORT || 3000}`, changeOrigin: false } },
  },
});
