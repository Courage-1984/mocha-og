import { cpSync, createReadStream, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const emojiDir = dirname(createRequire(import.meta.url).resolve('@twemoji/svg/package.json'));

/** Serve the emoji pictures as separate files, so a visitor only loads the ones they use. */
const emoji = (): Plugin => ({
  name: 'emoji',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const name = /\/emoji\/([0-9a-f-]+\.svg)$/.exec(req.url ?? '')?.[1];
      if (!name || !existsSync(join(emojiDir, name))) return next();
      res.setHeader('Content-Type', 'image/svg+xml');
      createReadStream(join(emojiDir, name)).pipe(res);
    });
  },
  writeBundle({ dir }) {
    for (const name of readdirSync(emojiDir)) if (/^[0-9a-f-]+\.svg$/.test(name)) cpSync(join(emojiDir, name), join(dir!, 'emoji', name));
  },
});

export default defineConfig({
  root: here,
  base: '/mocha-og/',
  plugins: [emoji()],
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000, assetsInlineLimit: 0 },
  server: { fs: { allow: ['..'] } },
});
