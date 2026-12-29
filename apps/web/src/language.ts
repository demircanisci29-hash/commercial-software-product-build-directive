import { isLanguage, language, pickLanguage, speakWith, type Dictionary, type Language } from '@obelus/i18n';

/** English is part of the program. The others are loaded when someone uses them. */
const DICTIONARIES: Record<Exclude<Language, 'en'>, () => Promise<Dictionary>> = {
  de: async () => (await import('@obelus/i18n/de')).de,
  fr: async () => (await import('@obelus/i18n/fr')).fr,
  nl: async () => (await import('@obelus/i18n/nl')).nl,
  tr: async () => (await import('@obelus/i18n/tr')).tr,
};

/** Has to be finished before any other part of the program is loaded, because many texts are looked up right then. */
export async function speak(wanted: Language): Promise<void> {
  document.documentElement.lang = wanted;
  if (wanted === 'en') return;
  const speech = { language: wanted, dictionary: await DICTIONARIES[wanted]() };
  speakWith(() => speech);
}

const KEPT = 'obelus.language';
/** Some browsers forbid keeping anything. Then the language of the browser or the account decides each time. */
function keep(wanted: Language): void {
  try {
    localStorage.setItem(KEPT, wanted);
  } catch {
    // The language still applies to this page.
  }
}
function kept(): string | null {
  try {
    return localStorage.getItem(KEPT);
  } catch {
    return null;
  }
}

/** True until the account of the person knows that this language was chosen, and not just set in their browser. */
let onPurpose = false;
export const choseOnPurpose = (): boolean => onPurpose;
export const choiceIsSaved = (): void => void (onPurpose = false);

/** The language asked for in the address, chosen earlier, or preferred by the browser, in this order. */
export function chosenLanguage(): Language {
  const address = new URL(window.location.href);
  const asked = address.searchParams.get('lang');
  if (asked !== null) {
    address.searchParams.delete('lang');
    window.history.replaceState(window.history.state, '', address);
  }
  if (isLanguage(asked)) {
    onPurpose = true;
    keep(asked);
    return asked;
  }
  const before = kept();
  return isLanguage(before) ? before : pickLanguage(navigator.languages);
}

/** Starts the program again in another language, on the same page. */
export function switchLanguage(wanted: Language): void {
  if (wanted === language()) return;
  const address = new URL(window.location.href);
  address.searchParams.set('lang', wanted);
  window.location.replace(address);
}
