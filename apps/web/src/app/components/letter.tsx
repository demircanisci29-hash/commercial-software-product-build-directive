import type { Letter } from '@obelus/engine';
import { say } from '@obelus/i18n';

/** The claim letter as it will look on paper. The PDF is drawn from the same data. */
export function LetterSheet({ letter, company, supplier }: { letter: Letter; company: string; supplier: string }) {
  return (
    <article className="letter" lang={letter.language} aria-label={say`Letter`}>
      <div className="letter-head">
        <p>
          <strong>{company}</strong>
        </p>
        <p className="soft right">
          {letter.referenceLabel} <span>{letter.reference}</span>
        </p>
      </div>
      <p className="soft">{supplier}</p>
      <h2>{letter.subject}</h2>
      <p>{letter.greeting}</p>
      <p>{letter.opening}</p>
      {letter.sections.map((section) => (
        <section key={section.heading}>
          <h3>{section.heading}</h3>
          {section.text ? <p>{section.text}</p> : null}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{letter.columns.invoice}</th>
                  <th>{letter.columns.item}</th>
                  <th>{letter.columns.reason}</th>
                  <th className="right">{letter.columns.billed}</th>
                  <th className="right">{letter.columns.difference}</th>
                </tr>
              </thead>
              <tbody>
                {section.rows.map((row, i) => (
                  // oxlint-disable-next-line react/no-array-index-key -- rows have no identity of their own
                  <tr key={i}>
                    <td>{row.invoice}</td>
                    <td>{row.item}</td>
                    <td>{row.reason}</td>
                    <td className="right" data-label={letter.columns.billed}>
                      {row.billed}
                    </td>
                    <td className="right">{row.difference}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4}>{letter.totalLabel}</td>
                  <td className="right">{section.subtotal}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      ))}
      {letter.sections.length > 1 ? (
        <p>
          <strong>
            {letter.totalLabel}: {letter.total}
          </strong>
        </p>
      ) : null}
      <p className="soft">{letter.note}</p>
      {letter.message ? <p className="message">{letter.message}</p> : null}
      <p>{letter.request}</p>
      <p>{letter.disagree}</p>
      <p>
        {letter.closing}
        <br />
        {letter.signature.map((s) => (
          <span key={s} className="signature">
            {s}
          </span>
        ))}
      </p>
    </article>
  );
}
