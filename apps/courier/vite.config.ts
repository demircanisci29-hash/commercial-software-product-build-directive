import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/** Builds one file without dependencies, so people can download it and run it with Node.js. */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  ssr: { noExternal: true },
  build: {
    ssr: 'src/main.ts',
    target: 'node22',
    minify: false,
    rolldownOptions: {
      output: {
        entryFileNames: 'obelus-courier.mjs',
        banner: '#!/usr/bin/env node\n// The Obelus folder watcher: sends new invoices from a folder to Obelus. Run it with --help to see how.',
      },
    },
  },
});
