import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { f } from '../format.ts';
import { locale, say } from '@obelus/i18n';

export type Point = [date: string, value: number];

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
const MONTH = new Intl.DateTimeFormat(locale(), { month: 'short', timeZone: 'UTC' });

/** Round numbers for the axis, two to five of them. */
function ticks(min: number, max: number): number[] {
  const span = max - min || Math.abs(max) || 1;
  const raw = span / 3;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => span / s <= 4) ?? raw;
  const list: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) list.push(Number(v.toFixed(10)));
  return list;
}

/** The first days of months, thinned out until their names fit. */
function monthTicks(from: number, to: number, width: number): number[] {
  const list: number[] = [];
  const date = new Date(from * 86_400_000);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 1);
  while (date.getTime() / 86_400_000 <= to) {
    list.push(date.getTime() / 86_400_000);
    date.setUTCMonth(date.getUTCMonth() + 1);
  }
  const keep = Math.max(1, Math.ceil(list.length / Math.max(1, Math.floor(width / 58))));
  return list.filter((_, i) => i % keep === 0);
}

/**
 * One value over time. Prices stay the same until the next invoice, so the line moves in steps instead of slopes that
 * were never charged. Follows the pointer, works with the arrow keys and offers its numbers as a table.
 */
export function LineChart({ points, format, label, height = 200, reference }: { points: Point[]; format: (value: number) => string; label: string; height?: number; reference?: { value: number; label: string } | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry?.contentRect.width ?? 0)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const plot = useMemo(() => {
    const values = [...points.map((p) => p[1]), ...(reference ? [reference.value] : [])];
    let min = Math.min(...values);
    let max = Math.max(...values);
    // A flat line belongs in the middle, and tiny movements must not look like cliffs.
    const least = Math.abs(max) * 0.02 || 1;
    if (max - min < least) {
      const middle = (max + min) / 2;
      min = middle - least / 2;
      max = middle + least / 2;
    }
    const pad = (max - min) * 0.14;
    min -= pad;
    max += pad;
    const left = 4;
    const right = Math.max(left + 40, width - 62);
    const top = 12;
    const bottom = height - 26;
    const first = day(points[0]?.[0] ?? '2026-01-01');
    const last = Math.max(first + 1, day(points[points.length - 1]?.[0] ?? '2026-01-02'));
    const x = (d: number) => left + ((d - first) / (last - first)) * (right - left);
    const y = (v: number) => bottom - ((v - min) / (max - min)) * (bottom - top);
    const path = points.map(([d, v], i) => (i === 0 ? `M${x(day(d))} ${y(v)}` : `H${x(day(d))} V${y(v)}`)).join(' ');
    return { x, y, path, left, right, top, bottom, first, last, yTicks: ticks(min, max), xTicks: monthTicks(first, last, right - left) };
  }, [points, reference, width, height]);

  if (points.length === 0) return null;
  const last = points[points.length - 1] as Point;
  const current = at === null ? null : (points[at] ?? null);

  const follow = (event: PointerEvent<SVGSVGElement>) => {
    const left = event.currentTarget.getBoundingClientRect().left;
    const target = plot.first + ((event.clientX - left - plot.left) / (plot.right - plot.left)) * (plot.last - plot.first);
    let best = 0;
    points.forEach(([d], i) => {
      if (Math.abs(day(d) - target) < Math.abs(day((points[best] as Point)[0]) - target)) best = i;
    });
    setAt(best);
  };
  const step = (event: KeyboardEvent) => {
    const moves: Record<string, (i: number) => number> = { ArrowLeft: (i) => i - 1, ArrowRight: (i) => i + 1, Home: () => 0, End: () => points.length - 1 };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    setAt((i) => Math.min(points.length - 1, Math.max(0, move(i ?? points.length - 1))));
  };

  return (
    <figure className="chart">
      <div ref={box} className="chart-plot" style={{ height }}>
        {width > 0 ? (
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the pointer shows a value that the table below also has
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={say`${label}. ${format((points[0] as Point)[1])} on ${f.shortDate((points[0] as Point)[0])}, ${format(last[1])} on ${f.shortDate(last[0])}.`}
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the arrow keys move through the values
            tabIndex={0}
            onPointerMove={follow}
            onPointerLeave={() => setAt(null)}
            onKeyDown={step}
            onFocus={() => setAt((i) => i ?? points.length - 1)}
            onBlur={() => setAt(null)}
          >
            {plot.yTicks.map((v) => (
              <g key={v}>
                <line x1={plot.left} x2={plot.right} y1={plot.y(v)} y2={plot.y(v)} className="grid" />
                <text x={plot.right + 8} y={plot.y(v)} dy="0.32em" className="tick">
                  {format(v)}
                </text>
              </g>
            ))}
            {plot.xTicks.map((d) => (
              <text key={d} x={plot.x(d)} y={height - 6} textAnchor="middle" className="tick">
                {MONTH.format(new Date(d * 86_400_000))}
              </text>
            ))}
            {reference ? (
              <g>
                <line x1={plot.left} x2={plot.right} y1={plot.y(reference.value)} y2={plot.y(reference.value)} className="reference" />
                <text x={plot.left} y={plot.y(reference.value) - 6} className="tick">
                  {reference.label}
                </text>
              </g>
            ) : null}
            <path d={plot.path} className="series" />
            {current ? <line x1={plot.x(day(current[0]))} x2={plot.x(day(current[0]))} y1={plot.top} y2={plot.bottom} className="crosshair" /> : null}
            <circle cx={plot.x(day((current ?? last)[0]))} cy={plot.y((current ?? last)[1])} r="4.5" className="dot" />
          </svg>
        ) : null}
        {current ? (
          <div className="chart-tip" style={{ left: Math.min(Math.max(plot.x(day(current[0])), 58), Math.max(58, width - 70)) }}>
            <strong>{format(current[1])}</strong>
            <span>{f.shortDate(current[0])}</span>
          </div>
        ) : null}
      </div>
      <details className="chart-table">
        <summary>{say`Show as table`}</summary>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{say`Date`}</th>
                <th className="right">{say`Value`}</th>
              </tr>
            </thead>
            <tbody>
              {points.map(([d, v], i) => (
                // oxlint-disable-next-line react/no-array-index-key -- two invoices can share a date
                <tr key={i}>
                  <td>{f.shortDate(d)}</td>
                  <td className="right">{format(v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

/** A tiny version without axes, for lists. The number next to it carries the meaning. */
export function Sparkline({ points, width = 108, height = 30, shared }: { points: Point[]; width?: number; height?: number; shared?: [min: number, max: number] }) {
  if (points.length < 2) return <span className="soft">{say`No history`}</span>;
  const values = points.map((p) => p[1]);
  let [min, max] = shared ?? [Math.min(...values), Math.max(...values)];
  const least = Math.abs(max) * 0.03 || 1;
  if (max - min < least) {
    const middle = (max + min) / 2;
    min = middle - least / 2;
    max = middle + least / 2;
  }
  const first = day((points[0] as Point)[0]);
  const span = Math.max(1, day((points[points.length - 1] as Point)[0]) - first);
  const x = (d: string) => 2 + ((day(d) - first) / span) * (width - 8);
  const y = (v: number) => height - 5 - ((v - min) / (max - min)) * (height - 10);
  const path = points.map(([d, v], i) => (i === 0 ? `M${x(d)} ${y(v)}` : `H${x(d)} V${y(v)}`)).join(' ');
  const last = points[points.length - 1] as Point;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="spark" aria-hidden="true">
      <path d={path} className="series" />
      <circle cx={x(last[0])} cy={y(last[1])} r="3" className="dot" />
    </svg>
  );
}
