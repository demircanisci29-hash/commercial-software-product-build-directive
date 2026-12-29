const DAY = 86_400_000;

export function toDay(iso: string): number {
  return Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);
}

export function daysBetween(from: string, to: string): number {
  return toDay(to) - toDay(from);
}

export function addDays(iso: string, days: number): string {
  return new Date((toDay(iso) + days) * DAY).toISOString().slice(0, 10);
}
