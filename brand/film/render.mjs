/**
 * Draws the film and joins picture and sound.
 *
 *   node brand/film/render.mjs               all 3,600 frames, then out/obelus-reklam.mp4
 *   node brand/film/render.mjs join          only the last step, when just the sound has changed
 *   node brand/film/render.mjs 12.5 33 107   only these seconds, as pictures in out/stills
 *
 * Needs ffmpeg, and for the whole film the sound that "python3 brand/film/sound.py" makes.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { availableParallelism } from 'node:os';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { LENGTH } from './cues.js';

const FPS = 30;
const LOUDNESS = -14; // LUFS, what the large video sites play at
const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.woff2': 'font/woff2' };

/** The page and its pictures lie next to this file, the fonts come from the installed packages. */
function fileFor(url) {
  const font = /^\/fonts\/((besley|instrument-sans)-[\w-]+\.woff2)$/.exec(url);
  if (font) return at(`../../node_modules/@fontsource-variable/${font[2]}/files/${font[1]}`);
  return /^\/(?:[\w-]+\.(?:js|css|html)|img\/[\w-]+\.png)$/.test(url) ? at(`.${url}`) : null;
}

const server = createServer((request, response) => {
  const file = fileFor(request.url === '/' ? '/index.html' : request.url);
  if (!file || !existsSync(file)) return void response.writeHead(404).end();
  response.writeHead(200, { 'content-type': TYPES[extname(file)] }).end(readFileSync(file));
}).listen(0);

async function openFilm() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', (error) => {
    throw error;
  });
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.evaluate(() => window.ready);
  return { browser, page };
}
const show = (page, seconds) =>
  page.evaluate(
    (t) =>
      new Promise((done) => {
        window.seek(t);
        requestAnimationFrame(() => done());
      }),
    seconds,
  );

async function stills(times) {
  mkdirSync(at('out/stills'), { recursive: true });
  const { browser, page } = await openFilm();
  for (const t of times) {
    await show(page, t);
    await page.screenshot({ path: at(`out/stills/${t}.jpg`), type: 'jpeg', quality: 92 });
  }
  await browser.close();
}

/** Several browsers share the work second by second, because some scenes take much longer than others. */
async function frames() {
  rmSync(at('out/frames'), { recursive: true, force: true });
  mkdirSync(at('out/frames'), { recursive: true });
  let next = 0;
  const work = async () => {
    const { browser, page } = await openFilm();
    const devtools = await page.context().newCDPSession(page);
    while (next < LENGTH) {
      const second = next++;
      for (let frame = second * FPS; frame < (second + 1) * FPS; frame++) {
        await show(page, frame / FPS);
        const { data } = await devtools.send('Page.captureScreenshot', { format: 'jpeg', quality: 95, optimizeForSpeed: true });
        writeFileSync(at(`out/frames/${String(frame).padStart(5, '0')}.jpg`), Buffer.from(data, 'base64'));
      }
    }
    await browser.close();
  };
  await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, work));
}

function loudness(file) {
  const report = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  return Number(/Integrated loudness:\s+I:\s+(-?[\d.]+) LUFS/.exec(report)[1]);
}

function join() {
  const sound = at('out/mix.wav');
  const gain = LOUDNESS - loudness(sound);
  const colours = 'scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p';
  const tags = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv'];
  const picture = ['-vf', colours, '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', ...tags];
  const audio = ['-af', `volume=${gain.toFixed(2)}dB`, '-c:a', 'aac', '-b:a', '256k', '-ar', '48000'];
  const about = ['-metadata', 'title=Obelus: Ödemeden önce, her satırı kontrol edin', '-metadata', 'language=tur'];
  const inputs = ['-framerate', String(FPS), '-i', `${at('out/frames')}/%05d.jpg`, '-i', sound];
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, ...picture, ...audio, ...about, '-t', String(LENGTH), '-movflags', '+faststart', at('out/obelus-reklam.mp4')]);
}

const [wish, ...more] = process.argv.slice(2);
if (wish && wish !== 'join') await stills([wish, ...more]);
else {
  if (!existsSync(at('out/mix.wav'))) throw new Error('Make the sound first: python3 brand/film/sound.py');
  if (!wish) await frames();
  join();
}
server.close();
