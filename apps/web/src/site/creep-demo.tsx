import { useMemo } from 'react';
import { LineChart } from '../app/charts/line-chart.tsx';
import { f } from '../app/format.ts';
import { sampleAudit } from './sample.ts';
import { counted, say } from '@obelus/i18n';

/** The milk price of the sample dairy: ten small steps that nobody would notice. */
export function CreepDemo() {
  const { item, found } = useMemo(() => {
    const { output, checked } = sampleAudit('dairy');
    const milk = output.items.find((i) => i.code === 'MLK-10');
    return { item: milk, found: checked.flatMap((c) => c.marks).filter((m) => m.rule === 'price_increase') };
  }, []);
  if (!item) return null;
  const first = item.points[0];
  const last = item.points[item.points.length - 1];
  const paid = item.points.reduce((n, p) => n + (Number(p.price) - Number(first?.price ?? 0)) * Number(p.quantity), 0);
  return (
    <div className="creep">
      <LineChart points={item.points.map((p) => [p.date, Number(p.price)])} label={say`Price of ${item.name}`} format={(v) => f.price(v.toFixed(2), 'EUR')} height={260} />
      <p>
        {say`${f.price(first?.price ?? '0', 'EUR')} to ${f.price(last?.price ?? '0', 'EUR')} for the same milk. No single step is above ${f.percent('1')}. Obelus marked it ${counted(found.length, 'time')}, whenever the steps added up to ${f.percent('2')}. Extra paid over the year: ${f.money(paid.toFixed(2), 'EUR')}.`}
      </p>
    </div>
  );
}
