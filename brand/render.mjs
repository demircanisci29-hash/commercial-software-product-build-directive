/**
 * Draws the app icons and the picture that is shown when someone shares a link to the website.
 * Run "npm run dev" first, then: node brand/render.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const target = at('../apps/web/public');
const mark = readFileSync(at('mark.svg'), 'utf8');
const browser = await chromium.launch();

const page = await browser.newPage();
const icon = async (name, size, { full = false, scale = 1 } = {}) => {
  await page.setViewportSize({ width: size, height: size });
  const svg = full ? mark.replace('rx="7"', 'rx="0"') : mark;
  await page.setContent(`<style>*{margin:0}body{width:100vw;height:100vh;display:grid;place-items:center;background:${full ? '#f3da50' : 'transparent'}}svg{width:${scale * 100}vw}</style>${svg}`);
  await page.screenshot({ path: `${target}/${name}`, omitBackground: !full });
};
await icon('icon-192.png', 192);
await icon('icon-512.png', 512);
await icon('icon-maskable-512.png', 512, { full: true, scale: 0.8 });
await icon('apple-touch-icon.png', 180, { full: true });

// The picture uses the live example of the landing page, so it always looks like the product.
const og = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await og.goto(process.env.SITE ?? 'http://localhost:4610/');
await og.waitForSelector('.demo .paper');
await og.waitForTimeout(1500);
await og.evaluate((logo) => {
  const paper = document.querySelector('.demo .paper');
  const stage = document.createElement('div');
  stage.innerHTML = `<div style="position:fixed;inset:0;z-index:999;background:var(--ground);display:grid;grid-template:100% / 500px 560px;gap:44px;padding:64px 0 0 64px;overflow:hidden">
    <div style="display:flex;flex-direction:column;justify-content:space-between;box-sizing:border-box;padding-bottom:64px">
      <div style="width:200px">${logo}</div>
      <p style="font-family:var(--display);font-size:62px;font-weight:540;letter-spacing:-0.032em;line-height:1.06">Every supplier invoice, checked line by line.</p>
    </div>
    <div style="width:540px;transform:rotate(-2deg) translateY(8px);transform-origin:top left;container-type:inline-size" id="paper-stage"></div>
  </div>`;
  document.body.append(stage);
  document.getElementById('paper-stage').append(paper);
}, readFileSync(at('logo-on-dark.svg'), 'utf8'));
await og.waitForTimeout(300);
await og.screenshot({ path: `${target}/og.png` });
await browser.close();
console.log('Drew the icons and og.png');
