import BigFactory from 'big.js';

/**
 * Exact decimal arithmetic. Invoice amounts are never handled as floating point numbers.
 * A private constructor keeps our precision settings away from any other user of big.js.
 */
const Big = BigFactory();
Big.DP = 20;
Big.RM = 1; // round half up
Big.NE = -30;
Big.PE = 40;

export type Dec = InstanceType<typeof Big>;
export type DecInput = string | number | Dec;

const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

export function dec(value: DecInput): Dec {
  return new Big(value);
}

/** Reads a decimal from file content. Returns null when the text is not a number. */
export function readDec(value: string | null | undefined): Dec | null {
  if (value === null || value === undefined) return null;
  const text = value.trim();
  if (!PLAIN_NUMBER.test(text) || text.length > 60) return null;
  return new Big(text.startsWith('+') ? text.slice(1) : text);
}

export const ZERO: Dec = new Big(0);
export const ONE: Dec = new Big(1);
export const HUNDRED: Dec = new Big(100);

export function sum(values: Iterable<DecInput>): Dec {
  let total: Dec = new Big(0);
  for (const value of values) total = total.plus(value);
  return total;
}

export function maxDec(a: Dec, b: Dec): Dec {
  return a.gt(b) ? a : b;
}

export function round(value: Dec, places: number): Dec {
  return value.round(places, 1);
}

/** Number of digits after the decimal point, as written ("0.350" has 3). */
export function decimalPlaces(text: string): number {
  const plain = text.trim();
  const dot = plain.indexOf('.');
  if (dot === -1 || /[eE]/.test(plain)) return 0;
  return plain.length - dot - 1;
}

const E4 = 10_000;

/**
 * Money is stored as an integer number of ten-thousandths, which is exact in SQLite and safe in JavaScript
 * up to about 900 billion.
 */
export function toE4(value: DecInput): number {
  const scaled = new Big(value).times(E4).round(0, 1);
  const result = Number(scaled.toFixed(0));
  if (!Number.isSafeInteger(result)) throw new RangeError('Amount is too large to store exactly.');
  return result === 0 ? 0 : result;
}

export function fromE4(value: number): Dec {
  return new Big(value).div(E4);
}

/** Percentage change from one value to another. Null when the starting value is zero. */
export function percentChange(from: Dec, to: Dec): Dec | null {
  if (from.eq(0)) return null;
  return to.minus(from).div(from).times(100);
}
