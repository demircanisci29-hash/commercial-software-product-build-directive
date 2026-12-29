import { explain, fromE4 } from '@obelus/engine';
import type { MarkRow } from '@obelus/shared';
import { Lightbulb } from '@phosphor-icons/react/dist/csr/Lightbulb';
import { f } from '../format.ts';

/** The words and the sum for a mark. Written by the same code that found it. */
export const explanationOf = (mark: Pick<MarkRow, 'rule' | 'weight' | 'facts' | 'impactE4' | 'currency'>) =>
  explain({ rule: mark.rule, weight: mark.weight, facts: mark.facts, currency: mark.currency, impact: fromE4(mark.impactE4).toFixed(2) }, f);

export function Working({ mark }: { mark: MarkRow }) {
  const { working, advice } = explanationOf(mark);
  return (
    <>
      <dl className="facts">
        {working.map((row) => (
          <div key={row.label} className={row.role ?? ''}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
            {row.note ? <dd className="note">{row.note}</dd> : null}
          </div>
        ))}
      </dl>
      {advice ? (
        <p className="advice">
          <Lightbulb size={17} />
          <span>{advice}</span>
        </p>
      ) : null}
    </>
  );
}
