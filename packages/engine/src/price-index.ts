import type { ItemHistory, PricePoint } from './audit.ts';
import { ZERO, dec, round, sum, type Dec } from './decimal.ts';
import { conversionFactor } from './units.ts';

export interface IndexPoint {
  date: string;
  /** 100 at the start. */
  value: string;
}

/**
 * How much more the same basket costs over time.
 *
 * Every product starts at 100 when it is first bought. The index is the average of all products, weighted by how much
 * was spent on each over the whole period. Between purchases the last known price is carried forward. When a pack gets
 * smaller at the same price, the index rises, because the same amount of goods costs more.
 */
export function priceIndex(items: ItemHistory[], currency: string): IndexPoint[] {
  const tracks: { first: Dec; latest: Dec; spend: Dec; events: { date: string; price: Dec }[] }[] = [];
  for (const item of items) {
    const points = item.points.filter((p) => p.currency === currency);
    const first = points[0];
    if (!first) continue;
    const events = points.flatMap((p) => {
      const price = comparable(p, first.unit);
      return price ? [{ date: p.date, price }] : [];
    });
    const start = events[0];
    if (!start) continue;
    tracks.push({ first: start.price, latest: start.price, spend: sum(points.map((p) => p.net)), events });
  }
  const total = sum(tracks.map((t) => t.spend));
  if (tracks.length === 0 || total.lte(0)) return [];

  const dates = [...new Set(tracks.flatMap((t) => t.events.map((e) => e.date)))].sort();
  const cursor = tracks.map(() => 0);
  return dates.map((date) => {
    let value = ZERO;
    tracks.forEach((track, i) => {
      let next = track.events[cursor[i] as number];
      while (next && next.date <= date) {
        track.latest = next.price;
        cursor[i] = (cursor[i] as number) + 1;
        next = track.events[cursor[i] as number];
      }
      value = value.plus(track.spend.times(track.latest).div(track.first));
    });
    return { date, value: round(value.times(100).div(total), 2).toFixed(2) };
  });
}

function comparable(point: PricePoint, unit: string): Dec | null {
  const factor = conversionFactor(point.unit, unit);
  return factor ? dec(point.comparable).div(factor) : null;
}
