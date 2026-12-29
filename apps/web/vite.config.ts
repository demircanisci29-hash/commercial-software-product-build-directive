import react from '@vitejs/plugin-react';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';
import { LANGUAGES, LANGUAGE_CODES, languageOfArrival, type Dictionary, type Language } from '@obelus/i18n';
import { collect } from '@obelus/i18n/tools/collect';
import { translatePage } from '@obelus/i18n/tools/page';

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

const TRANSLATED = LANGUAGE_CODES.filter((code) => code !== 'en');
const SCRIPT = '<script type="module" src="/src/site/main.tsx"></script>';

async function translated(html: string, code: Language): Promise<string> {
  const dictionaries = (await import(`@obelus/i18n/${code}`)) as Record<string, Dictionary>;
  return translatePage(html, { code, locale: LANGUAGES[code].locale, dictionary: dictionaries[code] ?? {} });
}

/** The dictionaries also hold the texts of the server and of the landing page. The browser gets only what it can show. */
const smallDictionaries: Plugin = {
  name: 'small-dictionaries',
  apply: 'build',
  transform: {
    filter: { id: /[\\/]dictionaries[\\/](?:de|fr|nl|tr)\.ts$/ },
    async handler(_source, id) {
      const code = /(\w\w)\.ts$/.exec(id)?.[1] as Exclude<Language, 'en'>;
      const all = ((await import(`@obelus/i18n/${code}`)) as Record<string, Dictionary>)[code] ?? {};
      const shown = [...collect().texts.values()].filter((text) => text.places.some((place) => /^(apps\/web\/src|packages)\//.test(place)));
      // Better no build than an app that quietly speaks English everywhere.
      if (shown.length < 500) throw new Error(`Only ${shown.length} texts for the browser were found.`);
      return `export const ${code} = ${JSON.stringify(Object.fromEntries(shown.map(({ key }) => [key, all[key]])))};`;
    },
  },
};

/** During development, every address shows what the server shows in production. */
const addresses: Plugin = {
  name: 'addresses',
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const [path = '', query] = (request.url ?? '').split('?');
      const own = path === '/' ? languageOfArrival(request.headers) : 'en';
      if (own !== 'en') {
        response.writeHead(302, { Location: `/${own}/${query ? `?${query}` : ''}` }).end();
        return;
      }
      const language = TRANSLATED.find((code) => path === `/${code}` || path === `/${code}/`);
      if (language) {
        translated(readFileSync(page('index.html'), 'utf8').replace(SCRIPT, SCRIPT.replace('main.tsx', 'translated.ts')), language)
          .then((html) => server.transformIndexHtml(path, html))
          .then((html) => response.setHeader('Content-Type', 'text/html; charset=utf-8').end(html), next);
        return;
      }
      if (path === '/app' || path.startsWith('/app/')) request.url = '/app.html';
      else if (['/privacy', '/terms', '/imprint'].includes(path)) request.url = `${path}.html`;
      next();
    });
  },
};

/** Makes a copy of the finished landing page in every other language, so nothing has to be translated in the browser. */
const landingPages: Plugin = {
  name: 'landing-pages',
  apply: 'build',
  enforce: 'post',
  async generateBundle(_options, bundle) {
    const english = bundle['index.html'];
    const chunkWith = (module: string) => {
      const found = Object.values(bundle).find((file) => file.type === 'chunk' && file.moduleIds.some((id) => id.endsWith(module)));
      if (found?.type !== 'chunk') throw new Error(`${module} was not found in the build.`);
      return found;
    };
    if (english?.type !== 'asset') throw new Error('The landing page was not found in the build.');
    const start = chunkWith('/src/site/translated.ts');
    const main = chunkWith('/src/site/main.tsx');
    for (const code of TRANSLATED) {
      // The page loads its dictionary first and the examples after that. The browser may fetch all of it at once.
      const early = new Set([chunkWith(`/dictionaries/${code}.ts`).fileName, main.fileName, ...start.imports, ...main.imports]);
      const scripts = [`<script type="module" crossorigin src="/${start.fileName}"></script>`, ...[...early].map((file) => `<link rel="modulepreload" crossorigin href="/${file}">`)];
      const html = (await translated(String(english.source), code))
        .replace(/\s*<script type="module"[^>]*><\/script>|\s*<link rel="modulepreload"[^>]*>/g, '')
        .replace('</head>', `${scripts.map((tag) => `  ${tag}\n  `).join('')}</head>`);
      this.emitFile({ type: 'asset', fileName: `${code}/index.html`, source: html });
    }
  },
};

/**
 * The app chooses its language before it loads the rest. This lets the browser fetch the rest at the same time, so nobody
 * waits for one after the other.
 */
const earlyStart: Plugin = {
  name: 'early-start',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html, { bundle, filename }) {
      if (!bundle || !filename.endsWith('app.html')) return html;
      const chunks = Object.values(bundle).filter((file) => file.type === 'chunk');
      const start = chunks.find((chunk) => chunk.facadeModuleId?.endsWith('/src/app/start.tsx'));
      if (!start) throw new Error('The program of the app was not found in the build.');
      const files = [start.fileName, ...start.imports].filter((file) => !html.includes(file));
      return { html, tags: files.map((file) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: `/${file}` }, injectTo: 'head' as const })) };
    },
  },
};

/** Leaves a compressed copy next to every text file, so the server never has to compress while someone waits. */
const compressed: Plugin = {
  name: 'compressed-copies',
  apply: 'build',
  closeBundle() {
    const dist = page('dist');
    for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(js|css|html|svg|webmanifest|txt)$/.test(entry.name)) continue;
      const path = join(entry.parentPath, entry.name);
      const content = readFileSync(path);
      writeFileSync(`${path}.br`, brotliCompressSync(content));
      writeFileSync(`${path}.gz`, gzipSync(content, { level: 9 }));
    }
  },
};

const server = process.env['OBELUS_API'] ?? 'http://localhost:4600';

export default defineConfig({
  root: page('.'),
  plugins: [react(), smallDictionaries, addresses, earlyStart, landingPages, compressed],
  server: {
    port: Number(process.env['WEB_PORT'] ?? 4610),
    strictPort: true,
    proxy: { '/api': { target: server, changeOrigin: false } },
  },
  build: {
    target: ['chrome111', 'edge111', 'firefox121', 'safari16.4'],
    // Inline files would need an exception in the content security policy.
    assetsInlineLimit: 0,
    rolldownOptions: {
      input: { index: page('index.html'), translated: page('src/site/translated.ts'), app: page('app.html'), privacy: page('privacy.html'), terms: page('terms.html'), imprint: page('imprint.html'), 404: page('404.html') },
    },
  },
});
