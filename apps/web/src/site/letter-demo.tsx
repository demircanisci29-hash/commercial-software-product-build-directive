import { useMemo, useState } from 'react';
import { LETTERS, LETTER_LANGUAGES, addDays, buildLetter, type LetterLanguage } from '@obelus/engine';
import { SAMPLE_COMPANY } from '@obelus/samples';
import { LetterSheet } from '../app/components/letter.tsx';
import { money } from '../app/format.ts';
import { sampleAudit, set, today } from './sample.ts';
import { say } from '@obelus/i18n';

/** The same claim in every language. */
export function LetterDemo() {
  const [language, setLanguage] = useState<LetterLanguage>('de');
  const { lines, total } = useMemo(() => {
    const marks = sampleAudit('mill').checked.flatMap((c) => c.marks).filter((m) => m.weight === 'claim').slice(-3);
    return { lines: marks, total: marks.reduce((n, m) => n + m.impactE4, 0) };
  }, []);
  const letter = buildLetter({
    language,
    reference: 'OB-0003',
    supplierName: set.suppliers.mill.name,
    senderName: 'Mia Lang',
    senderCompany: SAMPLE_COMPANY.name,
    currency: 'EUR',
    deadline: addDays(today, 14),
    message: null,
    sentOn: null,
    lines: lines.map((m) => ({ rule: m.rule, weight: m.weight, invoiceNumber: m.invoice.number, invoiceDate: m.invoice.date, item: m.itemName, itemCode: m.itemCode, impact: (m.impactE4 / 10_000).toFixed(2), facts: m.facts })),
  });
  return (
    <div className="letter-demo">
      <div className="segments" role="group" aria-label={say`Language of the letter`}>
        {LETTER_LANGUAGES.map((code) => (
          <button key={code} type="button" aria-pressed={code === language} onClick={() => setLanguage(code)}>
            {LETTERS[code].languageName}
          </button>
        ))}
      </div>
      <div className="letter-frame">
        <LetterSheet letter={letter} company={SAMPLE_COMPANY.name} supplier={set.suppliers.mill.name} />
      </div>
      <p className="demo-caption">{say`Claim for ${money(total, 'EUR')} from the sample company, written by Obelus.`}</p>
    </div>
  );
}
