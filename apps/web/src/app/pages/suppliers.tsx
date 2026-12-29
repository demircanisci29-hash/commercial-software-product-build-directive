import { CaretLeft } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { DotsThree } from '@phosphor-icons/react/dist/csr/DotsThree';
import { GitMerge } from '@phosphor-icons/react/dist/csr/GitMerge';
import { MagnifyingGlass } from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import { Plus } from '@phosphor-icons/react/dist/csr/Plus';
import { SealCheck } from '@phosphor-icons/react/dist/csr/SealCheck';
import { Trash } from '@phosphor-icons/react/dist/csr/Trash';
import { UploadSimple } from '@phosphor-icons/react/dist/csr/UploadSimple';
import { X } from '@phosphor-icons/react/dist/csr/X';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { LETTERS, LETTER_LANGUAGES, dec, formatAccount, normaliseName } from '@obelus/engine';
import { countryName, type AgreedPriceRow, type ClaimRow, type ItemRow, type SupplierDetail, type SupplierRow } from '@obelus/shared';
import { api } from '../api.ts';
import { Button, ButtonLink, DecimalInput, Dialog, Empty, Field, FormProblem, InputWith, LoadProblem, Loading, Menu, Notice, PageHead, useFailToast, useToast } from '../components/ui.tsx';
import { LineChart, Sparkline } from '../charts/line-chart.tsx';
import { change, count, f, localToday, money, plural, roundMoney } from '../format.ts';
import { asFailure, useChange, useCompanyData } from '../queries.ts';
import { useCompany } from '../shell/shell.tsx';
import { ClaimTable } from './claims.tsx';
import { PriceListImport } from './price-list-import.tsx';
import { InvoiceTable } from './invoices.tsx';
import { counted, locale, say } from '@obelus/i18n';
import { rich } from '../components/rich.tsx';

export function SuppliersPage() {
  const { ws, to } = useCompany();
  const [, go] = useLocation();
  const { data, error, refetch } = useCompanyData<SupplierRow[]>(ws, '/suppliers');
  const [search, setSearch] = useState('');
  if (error) return <LoadProblem error={error} retry={() => void refetch()} />;
  if (!data) return <Loading />;
  const rows = data.filter((s) => normaliseName(s.name).includes(normaliseName(search))).sort((a, b) => (b.spend?.amountE4 ?? 0) - (a.spend?.amountE4 ?? 0));
  return (
    <>
      <PageHead title={say`Suppliers`} />
      {data.length === 0 ? (
        <Empty art="waiting" title={say`No suppliers yet`} actions={<ButtonLink to={to('/import')}>{say`Import invoices`}</ButtonLink>}>
          {say`Suppliers appear by themselves when you import their invoices.`}
        </Empty>
      ) : (
        <>
          {data.length > 8 ? (
            <div className="toolbar">
              <div className="grow">
                <InputWith icon={MagnifyingGlass} type="search" placeholder={say`Find a supplier`} aria-label={say`Find a supplier`} value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
            </div>
          ) : null}
          <div className="table-wrap">
            <table className="table table-stack">
              <thead>
                <tr>
                  <th>{say`Supplier`}</th>
                  <th className="right">{say`Invoices`}</th>
                  <th className="right">{say`Bought`}</th>
                  <th className="right">{say`Prices since start`}</th>
                  <th className="right">{say`Agreed prices`}</th>
                  <th className="right">{say`Open marks`}</th>
                  <th className="right">{say`Recovered`}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} className="go" onClick={() => go(to(`/suppliers/${s.id}`))}>
                    <td className="strong">
                      <Link href={to(`/suppliers/${s.id}`)} className="row-link" onClick={(e) => e.stopPropagation()}>
                        {s.name}
                      </Link>
                    </td>
                    <td className="right soft wide-only">{count(s.invoiceCount)}</td>
                    <td className="right">{s.spend ? roundMoney(s.spend.amountE4, s.spend.currency) : ''}</td>
                    <td className="right wide-only">{s.priceChange === null ? <span className="soft">{say`Too early`}</span> : change(s.priceChange)}</td>
                    <td className="right wide-only">{s.agreedPrices > 0 ? count(s.agreedPrices) : <span className="soft">{say`None`}</span>}</td>
                    <td className="right full" data-label={say`Open marks`}>{s.openMarks > 0 ? (s.openE4 > 0 && s.spend ? money(s.openE4, s.spend.currency) : plural(s.openMarks, 'mark')) : <span className="soft">{say`None`}</span>}</td>
                    <td className="right wide-only">{s.recoveredE4 > 0 && s.spend ? money(s.recoveredE4, s.spend.currency) : <span className="soft">{say`None`}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length === 0 ? <p className="soft">{say`No supplier matches “${search}”.`}</p> : null}
        </>
      )}
    </>
  );
}

type Tab = '' | 'agreement' | 'invoices' | 'claims';

export function SupplierPage({ id, tab }: { id: string; tab: Tab }) {
  const { ws, to, may } = useCompany();
  const { data: s, error, refetch } = useCompanyData<SupplierDetail>(ws, `/suppliers/${id}`);
  const [dialog, setDialog] = useState<'merge' | 'delete' | null>(null);
  if (error) return <LoadProblem error={error} retry={() => void refetch()} />;
  if (!s) return <Loading />;
  const base = to(`/suppliers/${id}`);
  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: '', label: say`Products`, count: s.items.length },
    { key: 'agreement', label: say`Agreement` },
    { key: 'invoices', label: say`Invoices`, count: s.invoiceCount },
    { key: 'claims', label: say`Claims` },
  ];
  return (
    <>
      <Link href={to('/suppliers')} className="crumb">
        <CaretLeft size={14} /> {say`Suppliers`}
      </Link>
      <PageHead
        compact
        title={s.name}
        actions={
          may('manage') ? (
            <Menu label={say`More actions`} button={<button type="button" className="btn btn-icon" aria-label={say`More actions`}><DotsThree size={22} weight="bold" /></button>}>
              {(close) => (
                <>
                  <button type="button" role="menuitem" onClick={() => { close(); setDialog('merge'); }}>
                    <GitMerge size={18} />
                    {say`Same as another supplier`}
                  </button>
                  <button type="button" role="menuitem" onClick={() => { close(); setDialog('delete'); }}>
                    <Trash size={18} />
                    {say`Delete`}
                  </button>
                </>
              )}
            </Menu>
          ) : null
        }
      >
        {[countryName(s.country), s.vatId].filter(Boolean).join(', ')}
      </PageHead>

      <div className="lead" style={{ alignItems: 'start', paddingTop: 0 }}>
        <div>
          <div className="section-head" style={{ marginBottom: '1.25rem' }}>
            <h2>{say`What the same basket costs`}</h2>
            <p>{say`100 at the first invoice`}</p>
          </div>
          {s.index.length > 1 ? (
            <LineChart points={s.index} label={say`Price index of ${s.name}`} format={(v) => v.toLocaleString(locale(), { maximumFractionDigits: 1 })} />
          ) : (
            <p className="soft">{say`Prices can be compared once there is more than one invoice.`}</p>
          )}
        </div>
        <dl className="facts">
          <div>
            <dt>{s.firstInvoice ? say`Bought since ${f.shortDate(s.firstInvoice)}` : say`Bought`}</dt>
            <dd>{money(s.spendE4, s.currency)}</dd>
          </div>
          <div>
            <dt>
              {s.openMarks > 0 ? (
                <Link href={`${to('/marks')}?supplier=${id}`}>{say`Open marks`}</Link>
              ) : (
                say`Open marks`
              )}
            </dt>
            <dd>{s.openMarks > 0 ? `${count(s.openMarks)}, ${money(s.openE4, s.currency)}` : say`None`}</dd>
          </div>
          <div>
            <dt>{say`In claims`}</dt>
            <dd>{money(s.claimedE4, s.currency)}</dd>
          </div>
          <div>
            <dt>{say`Recovered`}</dt>
            <dd>{money(s.recoveredE4, s.currency)}</dd>
          </div>
        </dl>
      </div>

      <nav className="tabs" aria-label={say`Supplier`}>
        {tabs.map((t) => (
          <Link key={t.key} href={t.key ? `${base}/${t.key}` : base} aria-current={t.key === tab ? 'page' : undefined}>
            {t.label}
            {t.count === undefined ? null : <span className="count">{count(t.count)}</span>}
          </Link>
        ))}
      </nav>
      <div style={{ paddingTop: '1.5rem' }}>
        {tab === '' ? <Products supplier={s} /> : tab === 'agreement' ? <Agreement supplier={s} /> : tab === 'invoices' ? <InvoiceTable show="all" q="" supplierId={id} /> : <SupplierClaims id={id} />}
      </div>
      {dialog === 'merge' ? <Merge supplier={s} onClose={() => setDialog(null)} /> : null}
      {dialog === 'delete' ? <DeleteSupplier supplier={s} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

function SupplierClaims({ id }: { id: string }) {
  const { ws } = useCompany();
  const { data, error } = useCompanyData<ClaimRow[]>(ws, `/claims?supplierId=${id}`);
  if (error) return <LoadProblem error={error} />;
  if (!data) return <Loading rows={3} />;
  return data.length > 0 ? <ClaimTable claims={data} withSupplier={false} /> : <Empty title={say`No claims`}>{say`There is nothing you have asked back from this supplier.`}</Empty>;
}

// --- Products --------------------------------------------------------------------------------------------------------

function Products({ supplier }: { supplier: SupplierDetail }) {
  const [open, setOpen] = useState<string | null>(null);
  const item = supplier.items.find((i) => i.key === open);
  if (supplier.items.length === 0) return <Empty title={say`No products`}>{say`Products appear here once an invoice with lines was imported.`}</Empty>;
  return (
    <>
      <div className="table-wrap">
        <table className="table table-stack">
          <thead>
            <tr>
              <th>{say`Product`}</th>
              <th>{say`Price history`}</th>
              <th className="right">{say`Now`}</th>
              <th className="right">{say`Change`}</th>
              <th className="right">{say`Agreed`}</th>
              <th className="right">{say`Spent`}</th>
            </tr>
          </thead>
          <tbody>
            {supplier.items.map((i) => (
              <tr key={i.key} className="go" onClick={() => setOpen(i.key)}>
                <td>
                  <button type="button" className="link" style={{ textDecoration: 'none', textAlign: 'left', fontWeight: 540 }}>
                    {i.name}
                  </button>{' '}
                  {i.code ? <span className="soft">{i.code}</span> : null}
                  {i.floating ? <span className="tag" style={{ marginLeft: '0.5rem' }}>{say`Market price`}</span> : null}
                </td>
                <td className="wide-only">
                  <Sparkline points={i.points} />
                </td>
                <td className="right">
                  {f.price(i.lastPrice, i.currency)} <span className="soft">/ {f.unit(i.unit)}</span>
                </td>
                <td className="right wide-only">{i.points.length > 1 ? change(i.change) : <span className="soft">{say`New`}</span>}</td>
                <td className="right wide-only">{i.agreed ? <AgreedCell item={i} /> : <span className="soft">{say`None`}</span>}</td>
                <td className="right">{roundMoney(i.spendE4, i.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {item ? <ProductDialog supplier={supplier} item={item} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

const agreedText = (agreed: { price: string; per: string; unit: string }, currency: string): string =>
  `${f.price(agreed.price, currency)} / ${dec(agreed.per).eq(1) ? '' : `${f.number(agreed.per)} `}${f.unit(agreed.unit)}`;

const AgreedCell = ({ item }: { item: ItemRow }) => <span>{item.agreed ? agreedText(item.agreed, item.currency) : ''}</span>;

function ProductDialog({ supplier, item, onClose }: { supplier: SupplierDetail; item: ItemRow; onClose: () => void }) {
  const { ws, may } = useCompany();
  const toast = useToast();
  const fail = useFailToast();
  const [adding, setAdding] = useState(false);
  const float = useChange(ws, (on: boolean) => api.post(`/w/${ws}/suppliers/${supplier.id}/floating`, { itemKey: item.key, on }), {
    done: (_, on) => toast(on ? say`Increases of this product are no longer marked.` : say`This product is watched again.`),
  });
  const comparable = item.agreed && item.agreed.unit === item.unit ? Number(dec(item.agreed.price).div(item.agreed.per).round(6).toFixed()) : null;
  if (adding) return <PriceForm supplier={supplier} item={item} onClose={onClose} />;
  return (
    <Dialog title={item.name} onClose={onClose} wide>
      <p>
        {[item.code ? say`Product code ${item.code}.` : '', say`Bought on ${counted(item.invoiceCount, 'invoice')} between ${f.date(item.firstDate)} and ${f.date(item.lastDate)} for ${money(item.spendE4, item.currency)}.`].join(' ')}
      </p>
      {item.pack ? (
        <Notice tone="canary">
          {say`The pack went from ${item.pack.first} to ${item.pack.now}. The chart shows what ${item.pack.first} would cost.`}
        </Notice>
      ) : null}
      <LineChart
        points={item.points}
        label={say`Price of ${item.name} per ${f.unit(item.unit)}`}
        format={(v) => f.price(String(Number(v.toFixed(4))), item.currency)}
        height={230}
        reference={comparable === null || item.pack ? null : { value: comparable, label: say`Agreed: ${f.price(String(comparable), item.currency)}` }}
      />
      {may('review') ? (
        <div className="form-actions">
          <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>
            {item.agreed ? say`Agree on a new price` : say`Enter the agreed price`}
          </Button>
          <Button busy={float.isPending} onClick={() => float.mutate(!item.floating, { onError: fail })}>
            {item.floating ? say`Watch this product again` : say`Market price, do not watch`}
          </Button>
        </div>
      ) : null}
    </Dialog>
  );
}

function PriceForm({ supplier, item, onClose }: { supplier: SupplierDetail; item?: ItemRow; onClose: () => void }) {
  const { ws } = useCompany();
  const toast = useToast();
  const [form, setForm] = useState({
    code: item?.code ?? '',
    name: item?.name ?? '',
    price: item ? item.lastPrice : '',
    per: '1',
    unit: f.unit(item?.unit ?? 'C62'),
    minQuantity: '',
    validFrom: localToday(),
  });
  const put = (key: keyof typeof form) => (value: string) => setForm((old) => ({ ...old, [key]: value }));
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => put(key)(e.target.value);
  const add = useChange(ws, () => api.post(`/w/${ws}/suppliers/${supplier.id}/prices`, { ...form, unit: item && form.unit === f.unit(item.unit) ? item.unit : form.unit, currency: item?.currency ?? supplier.currency }), {
    done: () => {
      toast(say`Agreed price saved. All invoices since then were checked again.`);
      onClose();
    },
  });
  const problems = add.error ? asFailure(add.error).fields : {};
  return (
    <Dialog title={say`Agreed price`} onClose={onClose}>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          add.mutate();
        }}
      >
        <FormProblem failure={add.error} />
        <div className="form-row">
          <Field label={say`Product`} problem={problems['name']}>
            <input className="input" autoFocus={!item} value={form.name} onChange={set('name')} />
          </Field>
          <Field label={say`Supplier’s code`} optional problem={problems['code']}>
            <input className="input" value={form.code} onChange={set('code')} />
          </Field>
        </div>
        <div className="form-row">
          <Field label={say`Price without VAT`} problem={problems['price']}>
            <DecimalInput autoFocus={Boolean(item)} suffix={item?.currency ?? supplier.currency} value={form.price} onValue={put('price')} />
          </Field>
          <Field label={say`For how many`} problem={problems['per']}>
            <DecimalInput value={form.per} onValue={put('per')} />
          </Field>
          <Field label={say`Unit`} hint={say`pc, kg, l, m, box`} problem={problems['unit']}>
            <input className="input" value={form.unit} onChange={set('unit')} />
          </Field>
        </div>
        <div className="form-row">
          <Field label={say`Valid from`} problem={problems['validFrom']}>
            <input className="input" type="date" value={form.validFrom} onChange={set('validFrom')} />
          </Field>
          <Field label={say`From quantity`} optional hint={say`Only for a quantity price`} problem={problems['minQuantity']}>
            <DecimalInput value={form.minQuantity} onValue={put('minQuantity')} />
          </Field>
        </div>
        <div className="form-actions">
          <Button type="submit" look="primary" busy={add.isPending}>
            {say`Save`}
          </Button>
          <Button look="quiet" onClick={onClose}>
            {say`Cancel`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

// --- Agreement -------------------------------------------------------------------------------------------------------

function Agreement({ supplier }: { supplier: SupplierDetail }) {
  const { ws, may } = useCompany();
  const fail = useFailToast();
  const toast = useToast();
  const [dialog, setDialog] = useState<'import' | 'price' | 'charge' | null>(null);
  const prices = useCompanyData<AgreedPriceRow[]>(ws, `/suppliers/${supplier.id}/prices`);
  const removeList = useChange(ws, (list: string) => api.delete(`/w/${ws}/suppliers/${supplier.id}/price-lists/${list}`), { done: () => toast(say`Price list deleted. Its invoices were checked again.`) });
  const removePrice = useChange(ws, (price: string) => api.delete(`/w/${ws}/suppliers/${supplier.id}/prices/${price}`));
  const removeCharge = useChange(ws, (charge: string) => api.delete(`/w/${ws}/suppliers/${supplier.id}/charges/${charge}`));
  const today = localToday();
  const active = prices.data?.filter((p) => p.validTo === null || p.validTo >= today) ?? [];

  return (
    <div style={{ display: 'grid', gap: '2.5rem' }}>
      <section style={{ display: 'grid', gap: '1rem' }}>
        <div className="section-head">
          <h2>{say`Prices`}</h2>
          {may('review') ? (
            <div className="form-actions">
              <Button size="small" icon={Plus} onClick={() => setDialog('price')}>
                {say`Enter a price`}
              </Button>
              <Button size="small" look="primary" icon={UploadSimple} onClick={() => setDialog('import')}>
                {say`Import price list`}
              </Button>
            </div>
          ) : null}
        </div>
        {supplier.priceLists.length === 0 ? (
          <Notice>
            {rich`${<strong>{say`No agreed prices yet.`}</strong>} Until there are, increases are found by comparing with earlier invoices. With a price list, every overcharge is certain. You can also open an invoice you are happy with and choose “Agree to these prices”.`}
          </Notice>
        ) : (
          <>
            <ul className="timeline" style={{ fontSize: 'inherit' }}>
              {supplier.priceLists.map((l) => (
                <li key={l.id} style={{ gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'center' }}>
                  <span>
                    {l.name}
                    <small style={{ display: 'block' }}>
                      {l.activeCount === l.priceCount
                        ? say`${counted(l.priceCount, 'price')} from ${f.date(l.validFrom)}`
                        : l.activeCount === 0
                          ? say`${counted(l.priceCount, 'price')} from ${f.date(l.validFrom)}, no longer valid`
                          : say`${counted(l.priceCount, 'price')} from ${f.date(l.validFrom)}, ${l.activeCount} still valid`}
                    </small>
                  </span>
                  {may('review') ? <Button look="quiet" size="small" icon={Trash} aria-label={say`Delete ${l.name}`} onClick={() => removeList.mutate(l.id, { onError: fail })} /> : null}
                </li>
              ))}
            </ul>
            {prices.data ? (
              <div className="table-wrap">
                <table className="table table-stack">
                  <thead>
                    <tr>
                      <th>{say`Product`}</th>
                      <th className="right">{say`Price`}</th>
                      <th className="right">{say`From quantity`}</th>
                      <th>{say`Valid`}</th>
                      {may('review') ? <th>
                <span className="sr-only">{say`Delete`}</span>
              </th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {active.slice(0, 500).map((p) => (
                      <tr key={p.id}>
                        <td>
                          {p.name} {p.code && p.code !== p.name ? <span className="soft">{p.code}</span> : null}
                        </td>
                        <td className="right">{agreedText(p, p.currency)}</td>
                        <td className="right wide-only">{Number(p.minQuantity) > 0 ? f.quantity(p.minQuantity, p.unit) : ''}</td>
                        <td className="soft wide-only">
                          {p.validTo ? say`from ${f.shortDate(p.validFrom)} to ${f.shortDate(p.validTo)}` : say`from ${f.shortDate(p.validFrom)}`}
                        </td>
                        {may('review') ? (
                          <td className="right">
                            <button type="button" className="link" aria-label={say`Delete the price of ${p.name}`} onClick={() => removePrice.mutate(p.id, { onError: fail })}>
                              <X size={16} />
                            </button>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {active.length > 500 ? <p className="soft">{say`The first 500 of ${active.length} prices are shown. All of them are used.`}</p> : null}
              </div>
            ) : (
              <Loading rows={4} />
            )}
          </>
        )}
      </section>

      <Terms key={`${supplier.name}${supplier.paymentDays}${supplier.discountPercent}${supplier.email}`} supplier={supplier} />

      <section style={{ display: 'grid', gap: '1rem' }}>
        <div className="section-head">
          <h2>{say`Surcharges you agreed to`}</h2>
          {may('review') ? (
            <Button size="small" icon={Plus} onClick={() => setDialog('charge')}>
              {say`Allow a surcharge`}
            </Button>
          ) : null}
        </div>
        {supplier.charges.length > 0 ? (
          <dl className="facts">
            {supplier.charges.map((c) => (
              <div key={c.id}>
                <dt>{c.label}</dt>
                <dd>
                  {c.maxAmount && c.maxPercent
                        ? say`at most ${f.money(c.maxAmount, supplier.currency)} or ${f.percent(c.maxPercent)}`
                        : c.maxAmount || c.maxPercent
                          ? say`at most ${c.maxAmount ? f.money(c.maxAmount, supplier.currency) : f.percent(c.maxPercent ?? '0')}`
                          : say`any amount`}
                  {may('review') ? (
                    <button type="button" className="link" style={{ marginLeft: '0.6rem', verticalAlign: '-3px' }} aria-label={say`Remove ${c.label}`} onClick={() => removeCharge.mutate(c.id, { onError: fail })}>
                      <X size={15} />
                    </button>
                  ) : null}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="soft">{say`None. A fee that was not there before is marked.`}</p>
        )}
      </section>

      <section style={{ display: 'grid', gap: '1rem' }}>
        <h2>{say`Bank accounts on their invoices`}</h2>
        {supplier.accounts.length > 0 ? (
          <dl className="facts">
            {supplier.accounts.map((a) => (
              <div key={a.account}>
                <dt className="num" style={{ color: 'var(--text)' }}>
                  {formatAccount(a.account)}
                </dt>
                <dd>
                  {a.confirmed ? (
                    <span className="tag tag-mint">
                      <SealCheck size={14} /> {say`Confirmed`}
                    </span>
                  ) : a.first ? (
                    <span className="tag">{say`First account`}</span>
                  ) : (
                    <span className="tag tag-rose">{say`Not confirmed`}</span>
                  )}
                </dd>
                <dd className="note">
                  {[say`${f.date(a.firstSeen)} to ${f.date(a.lastSeen)}.`, a.confirmed && a.confirmedAt ? say`Confirmed by ${a.confirmedBy ?? say`a former colleague`} on ${f.date(a.confirmedAt)}.` : ''].join(' ')}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="soft">{say`Their invoices carry no bank account.`}</p>
        )}
      </section>

      {dialog === 'import' ? <PriceListImport supplier={supplier} onClose={() => setDialog(null)} /> : null}
      {dialog === 'price' ? <PriceForm supplier={supplier} onClose={() => setDialog(null)} /> : null}
      {dialog === 'charge' ? <ChargeForm supplier={supplier} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

function Terms({ supplier }: { supplier: SupplierDetail }) {
  const { ws, may } = useCompany();
  const toast = useToast();
  const [form, setForm] = useState({
    name: supplier.name,
    email: supplier.email ?? '',
    language: supplier.language,
    paymentDays: supplier.paymentDays === null ? '' : String(supplier.paymentDays),
    discountPercent: supplier.discountPercent ?? '',
    notes: supplier.notes,
  });
  const put = (key: keyof typeof form) => (value: string) => setForm((old) => ({ ...old, [key]: value }));
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => put(key)(e.target.value);
  const save = useChange(ws, () => api.patch(`/w/${ws}/suppliers/${supplier.id}`, form), { done: () => toast(say`Saved.`) });
  const problems = save.error ? asFailure(save.error).fields : {};
  return (
    <section style={{ display: 'grid', gap: '1rem' }}>
      <h2>{say`Terms and contact`}</h2>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <fieldset disabled={!may('review')} style={{ display: 'contents' }}>
          <FormProblem failure={save.error} />
          <div className="form-row">
            <Field label={say`Days to pay`} optional hint={say`Shorter due dates are marked.`} problem={problems['paymentDays']}>
              <InputWith inputMode="numeric" suffix={say`days`} value={form.paymentDays} onChange={set('paymentDays')} />
            </Field>
            <Field label={say`Discount on every invoice`} optional hint={say`Marked when it is missing.`} problem={problems['discountPercent']}>
              <DecimalInput suffix="%" value={form.discountPercent} onValue={put('discountPercent')} />
            </Field>
          </div>
          <div className="form-row">
            <Field label={say`Name`} problem={problems['name']}>
              <input className="input" value={form.name} onChange={set('name')} />
            </Field>
            <Field label={say`Email for claims`} optional problem={problems['email']}>
              <input className="input" type="email" value={form.email} onChange={set('email')} />
            </Field>
            <Field label={say`Language of letters`}>
              <select className="input" value={form.language} onChange={set('language')}>
                {LETTER_LANGUAGES.map((code) => (
                  <option key={code} value={code}>
                    {LETTERS[code].languageName}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label={say`Notes`} optional>
            <textarea className="input" maxLength={4000} value={form.notes} onChange={set('notes')} />
          </Field>
          {may('review') ? (
            <div className="form-actions">
              <Button type="submit" busy={save.isPending}>
                {say`Save terms`}
              </Button>
            </div>
          ) : null}
        </fieldset>
      </form>
    </section>
  );
}

function ChargeForm({ supplier, onClose }: { supplier: SupplierDetail; onClose: () => void }) {
  const { ws } = useCompany();
  const [form, setForm] = useState({ label: '', maxAmount: '', maxPercent: '' });
  const add = useChange(ws, () => api.post(`/w/${ws}/suppliers/${supplier.id}/charges`, form), { done: onClose });
  const problems = add.error ? asFailure(add.error).fields : {};
  return (
    <Dialog title={say`Allow a surcharge`} onClose={onClose}>
      <form
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          add.mutate();
        }}
      >
        <FormProblem failure={add.error} />
        <Field label={say`Name`} hint={say`As it appears on their invoices, such as “Energy surcharge”.`} problem={problems['label']}>
          <input className="input" autoFocus value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
        </Field>
        <div className="form-row">
          <Field label={say`At most per invoice`} optional problem={problems['maxAmount']}>
            <DecimalInput suffix={supplier.currency} value={form.maxAmount} onValue={(maxAmount) => setForm({ ...form, maxAmount })} />
          </Field>
          <Field label={say`Or share of the goods`} optional problem={problems['maxPercent']}>
            <DecimalInput suffix="%" value={form.maxPercent} onValue={(maxPercent) => setForm({ ...form, maxPercent })} />
          </Field>
        </div>
        <div className="form-actions">
          <Button type="submit" look="primary" busy={add.isPending}>
            {say`Allow`}
          </Button>
          <Button look="quiet" onClick={onClose}>
            {say`Cancel`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function Merge({ supplier, onClose }: { supplier: SupplierDetail; onClose: () => void }) {
  const { ws, to } = useCompany();
  const [, go] = useLocation();
  const toast = useToast();
  const others = useCompanyData<SupplierRow[]>(ws, '/suppliers').data?.filter((s) => s.id !== supplier.id) ?? [];
  const [into, setInto] = useState('');
  const merge = useChange(ws, () => api.post(`/w/${ws}/suppliers/${supplier.id}/merge`, { into }), {
    done: () => {
      toast(say`The two suppliers are one now.`);
      go(to(`/suppliers/${into}`));
    },
  });
  return (
    <Dialog title={say`Same as another supplier`} onClose={onClose}>
      <p>{say`All invoices, prices and claims of ${supplier.name} move to the supplier you choose, and future invoices go there too. This cannot be undone.`}</p>
      {merge.error ? <Notice tone="rose">{merge.error.message}</Notice> : null}
      <Field label={say`Move everything to`}>
        <select className="input" value={into} onChange={(e) => setInto(e.target.value)}>
          <option value="" disabled>
            {say`Choose a supplier`}
          </option>
          {others.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="form-actions">
        <Button look="primary" disabled={!into} busy={merge.isPending} onClick={() => merge.mutate()}>
          {say`Join them`}
        </Button>
        <Button look="quiet" onClick={onClose}>
          {say`Cancel`}
        </Button>
      </div>
    </Dialog>
  );
}

function DeleteSupplier({ supplier, onClose }: { supplier: SupplierDetail; onClose: () => void }) {
  const { ws, to } = useCompany();
  const [, go] = useLocation();
  const toast = useToast();
  const remove = useChange(ws, () => api.delete(`/w/${ws}/suppliers/${supplier.id}`), {
    done: () => {
      toast(say`${supplier.name} was deleted.`);
      go(to('/suppliers'));
    },
  });
  return (
    <Dialog title={say`Delete ${supplier.name}?`} onClose={onClose}>
      <p>
        {say`${counted(supplier.invoiceCount, 'invoice')}, all agreed prices, marks and claims of this supplier are removed. This cannot be undone.`}
      </p>
      {remove.error ? <Notice tone="rose">{remove.error.message}</Notice> : null}
      <div className="form-actions">
        <Button look="danger" icon={Trash} busy={remove.isPending} onClick={() => remove.mutate()}>
          {say`Delete supplier`}
        </Button>
        <Button look="quiet" onClick={onClose}>
          {say`Cancel`}
        </Button>
      </div>
    </Dialog>
  );
}
