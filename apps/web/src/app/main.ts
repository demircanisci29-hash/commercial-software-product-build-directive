import { chosenLanguage, speak } from '../language.ts';

async function start(): Promise<void> {
  // If a dictionary cannot be loaded, the program is still usable in English.
  await speak(chosenLanguage()).catch(() => speak('en'));
  await import('./start.tsx');
}
void start();
