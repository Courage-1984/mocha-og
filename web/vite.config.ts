import { createReadStream, existsSync, readdirSync } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createInstrumenter } from 'istanbul-lib-instrument';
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
  async writeBundle({ dir }) {
    const to = join(dir!, 'emoji');
    await mkdir(to, { recursive: true });
    const names = readdirSync(emojiDir).filter((name) => /^[0-9a-f-]+\.svg$/.test(name));
    await Promise.all(names.map((name) => copyFile(join(emojiDir, name), join(to, name))));
  },
});

/** Set by scripts/cover-studio.mjs. That build counts which code the tests run, and is never published. */
const counting = Boolean(process.env.COVERAGE);
const counters = (): Plugin => ({
  name: 'coverage',
  enforce: 'pre',
  transform(code, id) {
    const file = id.split('?')[0]!;
    if (!/[\\/]web[\\/]src[\\/].*\.tsx?$/.test(file)) return;
    // The page's security policy does not allow the usual way to find the global object.
    const tool = createInstrumenter({ esModules: true, parserPlugins: ['typescript', 'jsx'], coverageGlobalScope: 'globalThis', coverageGlobalScopeFunc: false });
    return { code: tool.instrumentSync(code, file), map: null };
  },
});

export default defineConfig({
  root: here,
  base: '/mocha-og/',
  plugins: [emoji(), counting && counters()],
  worker: { format: 'es', plugins: () => (counting ? [counters()] : []) },
  build: { ...(counting && { outDir: '.cover' }), target: 'es2022', chunkSizeWarningLimit: 4000, assetsInlineLimit: 0 },
  server: { fs: { allow: ['..'] } },
});
