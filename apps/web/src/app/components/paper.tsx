import { UNNAMED_CHARGE, dec, formatAccount, fromE4, type Invoice, type InvoiceLine } from '@obelus/engine';
import type { MarkRow } from '@obelus/shared';
import type { ReactNode } from 'react';
import { f } from '../format.ts';
import { Sign } from './sign.tsx';
import { explanationOf } from './marks.tsx';
import { say } from '@obelus/i18n';

type Spot = 'price' | 'net' | 'name' | 'number' | 'due' | 'account' | 'total' | 'buyer';
interface Correction {
  spot: Spot;
  /** Cross out what is printed and write this next to it. */
  strike: boolean;
  text: string;
}

const perBase = (line: InvoiceLine): string => (dec(line.priceBase).eq(1) ? '' : ` / ${f.number(line.priceBase)}`);

/** What a careful bookkeeper would write on the paper with a red pen. */
function corrections(mark: MarkRow, line: InvoiceLine | null): Correction[] {
  const { facts, currency } = mark;
  const price = (key: string) => f.price(facts[key] ?? '0', currency);
  const money = (key: string) => f.money(facts[key] ?? '0', currency);
  const lineShouldBe = () => (line ? f.money(dec(line.net).minus(fromE4(mark.impactE4)).toFixed(2), currency) : '');
  /** The agreed price in the way the supplier prints it: per 100, per 1,000 and so on. */
  const asPrinted = (value: string | undefined) => `${f.price(dec(value ?? '0').times(line?.priceBase ?? '1').round(6).toFixed(), currency)}${line ? perBase(line) : ''}`;

  switch (mark.rule) {
    case 'above_agreed':
    case 'tier_missed':
      return [
        { spot: 'price', strike: true, text: asPrinted(facts['agreed']) },
        { spot: 'net', strike: true, text: lineShouldBe() },
      ];
    case 'price_increase':
      return [{ spot: 'price', strike: false, text: say`was ${asPrinted(facts['fair'] ?? facts['before'])}` }];
    case 'pack_shrink':
      return [{ spot: 'name', strike: false, text: say`was ${facts['contentBefore']}, same price` }];
    case 'line_math':
      return [{ spot: 'net', strike: true, text: money('computed') }];
    case 'repeated_line':
      return [{ spot: 'name', strike: false, text: say`same as line ${facts['otherLine']}` }];
    case 'new_charge':
      return [{ spot: 'name', strike: false, text: facts['basis'] === 'raised' ? say`was ${money('earlier')}` : facts['basis'] === 'limit' ? say`agreed at most ${money('limit')}` : say`new, not agreed` }];
    case 'duplicate_invoice':
      return [{ spot: 'number', strike: false, text: facts['why'] === 'number' ? say`number used before` : say`same as ${facts['otherNumber']}` }];
    case 'short_terms':
      return [{ spot: 'due', strike: true, text: f.shortDate(facts['shouldBe'] ?? '') }];
    case 'bank_changed':
      return [{ spot: 'account', strike: false, text: say`new account` }];
    case 'bank_invalid':
      return [{ spot: 'account', strike: false, text: say`not a valid IBAN` }];
    case 'wrong_buyer':
      return [{ spot: 'buyer', strike: false, text: say`not our VAT number (${facts['ourVat']})` }];
    case 'discount_missing':
      return [{ spot: 'total', strike: false, text: say`${f.percent(facts['percent'] ?? '0')} discount missing: ${f.money(fromE4(mark.impactE4).toFixed(2), currency)}` }];
    case 'total_math':
      return [{ spot: 'total', strike: true, text: price('computed') }];
  }
}

/** The part of the totals a mark belongs to. */
const TOTAL_ROW: Record<string, string> = { net: 'net', vat: 'tax', payable: 'payable' };

export function Paper({ invoice, marks, active, onSelect, note }: { invoice: Invoice; marks: MarkRow[]; active?: string | null; onSelect?: (id: string) => void; note?: ReactNode }) {
  // Marks that were settled in the supplier's favour are not written on the paper.
  const visible = marks.filter((m) => m.status !== 'stands');
  const money = (value: string) => f.money(value, invoice.currency);
  const byLine = new Map<number, MarkRow[]>();
  const whole: MarkRow[] = [];
  for (const mark of visible) {
    if (mark.line === null) whole.push(mark);
    else byLine.set(mark.line, [...(byLine.get(mark.line) ?? []), mark]);
  }
  const at = (spot: Spot, filter: (mark: MarkRow) => boolean = () => true) =>
    whole.filter(filter).flatMap((mark) => corrections(mark, null).filter((c) => c.spot === spot).map((c) => ({ ...c, mark })));

  const head = (label: string, value: string, spot: Spot, filter?: (mark: MarkRow) => boolean) => {
    const found = at(spot, filter);
    return (
      <div>
        <dt>{label}</dt>
        <dd>
          <Corrected value={value} corrections={found} active={active ?? null} onSelect={onSelect} />
        </dd>
      </div>
    );
  };

  const charges = invoice.adjustments;
  return (
    <article className="paper" aria-label={say`Invoice ${invoice.number}`}>
      <header>
        <div>
          <p className="paper-name">{invoice.seller.name || say`Unnamed supplier`}</p>
          <p className="soft">{[invoice.seller.address, invoice.seller.country].filter(Boolean).join(', ')}</p>
          <p className="soft">{invoice.seller.vatId ?? invoice.seller.taxId}</p>
        </div>
        <p className="paper-kind">{invoice.kind === 'credit_note' ? say`Credit note` : say`Invoice`}</p>
      </header>

      <dl className="paper-facts">
        {head(say`Number`, invoice.number, 'number')}
        {head(say`Date`, f.shortDate(invoice.issueDate), 'buyer', () => false)}
        {invoice.dueDate ? head(say`Due`, f.shortDate(invoice.dueDate), 'due') : null}
        {invoice.orderRef && /\d/.test(invoice.orderRef) ? head(say`Order`, invoice.orderRef, 'buyer', () => false) : null}
        {head(say`To`, [invoice.buyer.name, invoice.buyer.vatId].filter(Boolean).join(', ') || say`Not stated`, 'buyer')}
      </dl>

      {invoice.lines.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th>
                <span className="sr-only">{say`Mark`}</span>
              </th>
              <th>{say`Item`}</th>
              <th className="right">{say`Quantity`}</th>
              <th className="right">{say`Price`}</th>
              <th className="right">{say`Total`}</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line, index) => {
              const own = byLine.get(index) ?? [];
              const strongest = own.find((m) => m.weight === 'claim') ?? own[0];
              const written = own.flatMap((mark) => corrections(mark, line).map((c) => ({ ...c, mark })));
              const spot = (name: Spot) => written.filter((c) => c.spot === name);
              const isActive = own.some((m) => m.id === active);
              return (
                <tr
                  // Suppliers number their lines as they like, so the position is the only safe key.
                  // oxlint-disable-next-line react/no-array-index-key
                  key={index}
                  id={`line-${index}`}
                  className={strongest ? `marked marked-${strongest.weight} ${isActive ? 'active' : ''}` : ''}
                  onClick={strongest && onSelect ? () => onSelect(strongest.id) : undefined}
                >
                  <td className="margin">{strongest ? <Sign weight={strongest.weight} title={explanationOf(strongest).title} /> : null}</td>
                  <td className="item">
                    <span className="item-name">{line.name}</span>
                    {line.sellerCode ? <span className="soft code"> {line.sellerCode}</span> : null}
                    <Written list={spot('name')} />
                    {line.adjustments.map((a, i) => (
                      // oxlint-disable-next-line react/no-array-index-key
                      <span key={i} className="soft adjustment">
                        {a.reason ?? (a.kind === 'charge' ? say`Charge` : say`Discount`)} {a.kind === 'charge' ? '+' : '−'}
                        {money(a.amount)}
                      </span>
                    ))}
                  </td>
                  <td className="right" data-label={say`Quantity`}>
                    {f.number(line.quantity)} <span className="soft">{f.unit(line.unit)}</span>
                  </td>
                  <td className="right" data-label={say`Price`}>
                    <span className={spot('price').some((c) => c.strike) ? 'struck' : ''}>
                      {f.price(line.price, invoice.currency)}
                      {perBase(line)}
                    </span>
                    <Written list={spot('price')} />
                  </td>
                  <td className="right" data-label={say`Total`}>
                    <span className={spot('net').some((c) => c.strike) ? 'struck' : ''}>{money(line.net)}</span>
                    <Written list={spot('net')} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="paper-note">{say`This file carries totals only, without lines.`}</p>
      )}

      <dl className="paper-totals">
        {charges.map((charge, i) => {
          const marksHere = whole.filter((m) => m.rule === 'new_charge' && m.facts['label'] === (charge.reason ?? UNNAMED_CHARGE));
          return (
            // oxlint-disable-next-line react/no-array-index-key
            <TotalRow key={i} label={charge.reason ?? (charge.kind === 'charge' ? say`Charge` : say`Discount`)} value={`${charge.kind === 'charge' ? '' : '−'}${money(charge.amount)}`} marks={marksHere} active={active ?? null} onSelect={onSelect} />
          );
        })}
        <TotalRow
          label={say`Total without VAT`}
          value={money(invoice.totals.net)}
          marks={whole.filter((m) => m.rule === 'discount_missing' || (m.rule === 'total_math' && TOTAL_ROW[m.facts['step'] ?? ''] === 'net'))}
          active={active ?? null}
          onSelect={onSelect}
        />
        <TotalRow label={say`VAT`} value={money(invoice.totals.tax)} marks={whole.filter((m) => m.rule === 'total_math' && TOTAL_ROW[m.facts['step'] ?? ''] === 'tax')} active={active ?? null} onSelect={onSelect} />
        {invoice.totals.withheld ? <TotalRow label={say`VAT that you withhold`} value={`−${money(invoice.totals.withheld)}`} marks={[]} active={null} /> : null}
        {invoice.totals.prepaid && !dec(invoice.totals.prepaid).eq(0) ? <TotalRow label={say`Already paid`} value={`−${money(invoice.totals.prepaid)}`} marks={[]} active={null} /> : null}
        <TotalRow strong label={invoice.kind === 'credit_note' ? say`Credited` : say`To pay`} value={money(invoice.totals.payable)} marks={whole.filter((m) => m.rule === 'total_math' && TOTAL_ROW[m.facts['step'] ?? ''] === 'payable')} active={active ?? null} onSelect={onSelect} />
      </dl>

      {invoice.accounts.length > 0 ? (
        <dl className="paper-facts paper-account">
          {invoice.accounts.map((account) => (
            <div key={account.id}>
              <dt>{say`Account`}</dt>
              <dd>
                <Corrected value={formatAccount(account.id)} corrections={at('account', (m) => m.facts['account'] === account.id)} active={active ?? null} onSelect={onSelect} />
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {invoice.notes.length > 0 ? <p className="paper-note">{invoice.notes.join(' ')}</p> : null}
      {note}
    </article>
  );
}

function Written({ list }: { list: (Correction & { mark: MarkRow })[] }) {
  return list.map((c) => (
    <span key={`${c.mark.id}-${c.spot}`} className="written">
      {c.text}
    </span>
  ));
}

function Corrected({ value, corrections: list, active, onSelect }: { value: string; corrections: (Correction & { mark: MarkRow })[]; active: string | null; onSelect?: ((id: string) => void) | undefined }) {
  const first = list[0];
  if (!first) return value;
  return (
    <button type="button" className={`spot spot-${first.mark.weight} ${list.some((c) => c.mark.id === active) ? 'active' : ''}`} onClick={() => onSelect?.(first.mark.id)}>
      <Sign weight={first.mark.weight} />
      <span className={list.some((c) => c.strike) ? 'struck' : ''}>{value}</span>
      <Written list={list} />
    </button>
  );
}

function TotalRow({ label, value, marks, active, onSelect, strong = false }: { label: string; value: string; marks: MarkRow[]; active: string | null; onSelect?: ((id: string) => void) | undefined; strong?: boolean }) {
  const list = marks.flatMap((mark) => corrections(mark, null).map((c) => ({ ...c, mark })));
  return (
    <div className={strong ? 'strong' : ''}>
      <dt>{label}</dt>
      <dd>
        <Corrected value={value} corrections={list} active={active} onSelect={onSelect} />
      </dd>
    </div>
  );
}
