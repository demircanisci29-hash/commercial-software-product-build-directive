import { AsyncLocalStorage } from 'node:async_hooks';
import { ENGLISH, languageOfHeader, speakWith, type Language, type Speech } from '@obelus/i18n';
import { de } from '@obelus/i18n/de';
import { fr } from '@obelus/i18n/fr';
import { nl } from '@obelus/i18n/nl';
import { tr } from '@obelus/i18n/tr';

/*
  Many people use the server at once, each in their own language. The current one is kept with the request, so texts can
  be written anywhere without passing a language through every function.
*/
const SPEECHES: Record<Language, Speech> = {
  en: ENGLISH,
  de: { language: 'de', dictionary: de },
  fr: { language: 'fr', dictionary: fr },
  nl: { language: 'nl', dictionary: nl },
  tr: { language: 'tr', dictionary: tr },
};

const current = new AsyncLocalStorage<{ language: Language }>();
speakWith(() => SPEECHES[current.getStore()?.language ?? 'en']);

/** Everything that happens inside `run`, also later, speaks this language. */
export const inLanguage = <T>(language: Language, run: () => T): T => current.run({ language }, run);

/**
 * The language that a request asks for. Reading a body happens outside of the request's own thread of work, so this is
 * called again afterwards and does nothing when the language is already known.
 */
export const inLanguageOf = <T>(request: { headers: { 'accept-language'?: string | undefined } }, run: () => T): T => (current.getStore() ? run() : inLanguage(languageOfHeader(request.headers['accept-language']), run));

/** Changes the language for the rest of the current request, for example once it is known who is asking. */
export function continueIn(language: Language): void {
  const store = current.getStore();
  if (store) store.language = language;
}
