import { GlobeSimple } from '@phosphor-icons/react/dist/csr/GlobeSimple';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, type SelectHTMLAttributes } from 'react';
import { LANGUAGES, LANGUAGE_CODES, language, say, type Language } from '@obelus/i18n';
import type { Me } from '@obelus/shared';
import { choiceIsSaved, choseOnPurpose, switchLanguage } from '../../language.ts';
import { api } from '../api.ts';
import { useFailToast } from './ui.tsx';

/** Changes the language of the app. Someone who is signed in keeps it with their account, so emails follow as well. */
export function useLanguageChoice() {
  const client = useQueryClient();
  const fail = useFailToast();
  return useMutation({
    mutationFn: async (wanted: Language) => {
      if (client.getQueryData<Me>(['me'])) await api.patch('/auth/profile', { language: wanted });
      return wanted;
    },
    onSuccess: switchLanguage,
    onError: fail,
  });
}

/**
 * Brings the app and the account together after signing in. Normally the account decides. But someone who has just chosen
 * another language on the way in means it, so then the account follows. False while the app has to start again.
 */
export function useAccountLanguage(me: Me | undefined): boolean {
  const client = useQueryClient();
  const saved = me?.user.language;
  const right = saved === undefined || saved === language();
  useEffect(() => {
    if (saved === undefined) return;
    if (right) choiceIsSaved();
    else if (!choseOnPurpose()) switchLanguage(saved);
    else api.patch<Me>('/auth/profile', { language: language() }).then((next) => client.setQueryData(['me'], next), () => undefined);
  }, [client, right, saved]);
  return right || choseOnPurpose();
}

/** Each language is written in itself, so that people find theirs. */
export function LanguageSelect(props: SelectHTMLAttributes<HTMLSelectElement>) {
  const choose = useLanguageChoice();
  return (
    <select className="input" {...props} disabled={choose.isPending} value={choose.isPending ? choose.variables : language()} onChange={(event) => choose.mutate(event.target.value as Language)}>
      {LANGUAGE_CODES.map((code) => (
        <option key={code} value={code} lang={code}>
          {LANGUAGES[code].name}
        </option>
      ))}
    </select>
  );
}

/** The small choice below the pages for signing in. */
export function LanguagePicker() {
  return (
    <div className="language">
      <GlobeSimple size={18} aria-hidden="true" />
      <LanguageSelect aria-label={say`Language`} />
    </div>
  );
}
