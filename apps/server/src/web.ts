import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { LANGUAGE_CODES, languageOfArrival } from '@obelus/i18n';
import type { Config } from './config.ts';

/** Pages that name the company behind the installation. */
const LEGAL = ['privacy', 'terms', 'imprint'];
/** Languages of the landing page with an address of their own, such as /de/. English is at the top. */
const TRANSLATED = LANGUAGE_CODES.filter((code) => code !== 'en');

/** In production the server also delivers the website and the app. During development Vite does that. */
export async function serveWeb(server: FastifyInstance, config: Config): Promise<void> {
  if (!existsSync(join(config.webDir, 'app.html'))) {
    server.setNotFoundHandler((_request, reply) =>
      reply.status(404).type('text/plain').send('The web app has not been built. Run "npm run dev" and open the address it prints, or run "npm run build" first.'),
    );
    return;
  }
  await server.register(fastifyStatic, {
    root: config.webDir,
    index: false,
    // One route per file. A catch-all would also swallow unknown addresses under /api.
    wildcard: false,
    globIgnore: [...LEGAL.map((name) => `${name}.html*`), 'index.html*', ...TRANSLATED.map((code) => `${code}/index.html*`)],
    // The build leaves a compressed copy next to every file.
    preCompressed: true,
    cacheControl: false,
    setHeaders: (reply, path) => {
      // Files under /assets have a hash in their name and never change.
      reply.header('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
  const app = (_request: FastifyRequest, reply: FastifyReply) => reply.sendFile('app.html');
  server.get('/app', app);
  server.get('/app/*', app);
  for (const name of LEGAL) {
    const page = finishedPage(withOperator(readFileSync(join(config.webDir, `${name}.html`), 'utf8'), config));
    server.get(`/${name}`, page);
    server.get(`/${name}.html`, page);
  }

  const landing = (path: string) => finishedPage(readFileSync(join(config.webDir, path), 'utf8').replaceAll('%PUBLIC_URL%', config.publicUrl));
  const english = landing('index.html');
  server.get('/', (request, reply) => {
    const wanted = languageOfArrival(request.headers);
    if (wanted === 'en') return english(request, reply);
    return reply.header('Vary', 'Accept-Language, Sec-Fetch-Site').header('Cache-Control', 'no-cache').redirect(`/${wanted}/${/\?.*$/.exec(request.url)?.[0] ?? ''}`);
  });
  for (const code of TRANSLATED) {
    if (!existsSync(join(config.webDir, code, 'index.html'))) continue;
    server.get(`/${code}/`, landing(`${code}/index.html`));
    server.get(`/${code}`, (_request, reply) => reply.redirect(`/${code}/`, 301));
  }
  server.setNotFoundHandler((_request, reply) => reply.status(404).sendFile('404.html'));
}

/** A page that is completed when the server starts, and kept in memory with compressed copies. */
function finishedPage(html: string): (request: FastifyRequest, reply: FastifyReply) => FastifyReply {
  const plain = Buffer.from(html);
  const compressed = { br: brotliCompressSync(plain, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }), gzip: gzipSync(plain, { level: 9 }) };
  const version = `"${createHash('sha256').update(plain).digest('base64url').slice(0, 22)}"`;
  return (request, reply) => {
    reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-cache').header('Vary', 'Accept-Encoding').header('ETag', version);
    if (request.headers['if-none-match']?.includes(version)) return reply.status(304).send();
    const encoding = (['br', 'gzip'] as const).find((name) => new RegExp(`\\b${name}\\b`).test(String(request.headers['accept-encoding'] ?? '')));
    return encoding ? reply.header('Content-Encoding', encoding).send(compressed[encoding]) : reply.send(plain);
  };
}

const escape = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Puts the company behind this installation on the legal pages. */
export function withOperator(html: string, { operator, supportEmail }: Pick<Config, 'operator' | 'supportEmail'>): string {
  if (!operator) return html;
  const lines = [operator.name, ...operator.address.split(/\s*\|\s*/), ...(operator.details?.split(/\s*\|\s*/) ?? [])].filter(Boolean).map(escape);
  const mail = supportEmail ? `<p><a href="mailto:${escape(supportEmail)}">${escape(supportEmail)}</a></p>` : '';
  return html.replace(/(<section class="operator">\s*<h2>[^<]*<\/h2>)[\s\S]*?(<\/section>)/, (_all, head: string, end: string) => `${head}<p>${lines.join('<br />')}</p>${mail}${end}`);
}
