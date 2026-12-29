import { isLanguage } from '@obelus/i18n';
import { speak } from '../language.ts';

/** The examples on a translated page need its language first. The English page starts with main.tsx right away. */
async function start(): Promise<void> {
  const wanted = document.documentElement.lang;
  await speak(isLanguage(wanted) ? wanted : 'en').catch(() => undefined);
  await import('./main.tsx');
}
void start();
