import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * Bundles the server and the packages of this repository into one file. Packages from npm stay in node_modules, because
 * better-sqlite3 and pdfkit load files of their own.
 */
export default defineConfig({
  root: at('.'),
  ssr: { noExternal: [/^@obelus\//] },
  build: {
    ssr: at('src/main.ts'),
    target: 'node22',
    minify: false,
    sourcemap: true,
    rolldownOptions: { output: { entryFileNames: 'main.js' } },
  },
});
