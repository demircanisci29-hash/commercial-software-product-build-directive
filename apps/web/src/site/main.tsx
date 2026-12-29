import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { say } from '@obelus/i18n';
import { PaperDemo } from './paper-demo.tsx';
import { prepareSample } from './sample.ts';

const mount = (place: HTMLElement, content: ReactNode): void => createRoot(place).render(<StrictMode>{content}</StrictMode>);

const paper = document.getElementById('paper-demo');
if (paper) void prepareSample('mill').then(() => mount(paper, <PaperDemo />));

/** Examples further down are loaded when someone gets near them, so the start of the page stays quick on slow phones. */
function whenNear(id: string, load: () => Promise<ReactNode>): void {
  const place = document.getElementById(id);
  if (!place) return;
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      load().then(
        (content) => mount(place, content),
        () => (place.textContent = say`This example could not be loaded. Reload the page to see it.`),
      );
    },
    { rootMargin: '900px 0px' },
  );
  observer.observe(place);
}
whenNear('creep-demo', async () => {
  const { CreepDemo } = await import('./creep-demo.tsx');
  return <CreepDemo />;
});
whenNear('letter-demo', async () => {
  const { LetterDemo } = await import('./letter-demo.tsx');
  return <LetterDemo />;
});

// Monthly or yearly prices. Both are in the page, so it also works without JavaScript.
const prices = document.querySelector('.site-plans');
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-interval]')) {
  button.addEventListener('click', () => {
    prices?.setAttribute('data-show', button.dataset['interval'] ?? 'year');
    for (const other of document.querySelectorAll('[data-interval]')) other.setAttribute('aria-pressed', String(other === button));
  });
}
