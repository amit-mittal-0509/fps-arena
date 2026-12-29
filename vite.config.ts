import { loadEnv, type Connect, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { createAuth, readConfig } from './server/auth.ts';

/** Serves /api/auth/* from the dev and preview servers. Secrets stay here: Vite only exposes VITE_ variables to the page. */
function googleAuth(): Plugin {
  const mount = (app: Connect.Server, mode: string, warn: (m: string) => void) => {
    const { config, missing } = readConfig(loadEnv(mode, import.meta.dirname, ''));
    if (missing.length) warn(`[auth] Google sign-in is off. Set in .env: ${missing.join(', ')}`);
    const handle = createAuth(config, fetch, warn);
    app.use((req, res, next) => { handle(req, res).then(done => { if (!done) next(); }, next); });
  };
  return {
    name: 'google-auth',
    configureServer: s => { if (!process.env.VITEST) mount(s.middlewares, s.config.mode, m => s.config.logger.warn(m)); },
    configurePreviewServer: s => mount(s.middlewares, s.config.mode, m => s.config.logger.warn(m)),
  };
}

export default defineConfig({
  base: './',
  // Fonts are inlined and the script is a classic deferred file, so dist/index.html also opens straight from disk.
  build: { target: 'es2022', assetsInlineLimit: 100_000, modulePreload: false, cssCodeSplit: false, chunkSizeWarningLimit: 900, rollupOptions: { output: { format: 'iife' } } },
  // Google only redirects back to the registered address, so stop with an error rather than drift to another port.
  server: { port: 5173, strictPort: true }, preview: { port: 5173, strictPort: true },
  plugins: [googleAuth(), { name: 'classic-script', apply: 'build', transformIndexHtml: { order: 'post', handler: html => html.replace(/<script type="module" crossorigin/g, '<script defer').replace(/<link rel="stylesheet" crossorigin/g, '<link rel="stylesheet"') } }],
  test: { include: ['tests/unit/**/*.test.ts'], testTimeout: 60_000 },
});
