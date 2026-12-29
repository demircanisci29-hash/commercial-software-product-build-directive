/**
 * A small QR code encoder: byte mode, error correction level M, versions 1 to 10 (up to 213 bytes). Enough for a
 * two-factor link, and checked against an independent decoder in the end-to-end tests.
 */

/** For each version: error correction bytes per block, then blocks and data bytes per block, for level M. */
const BLOCKS: [ecc: number, groups: [count: number, data: number][]][] = [
  [10, [[1, 16]]],
  [16, [[1, 28]]],
  [26, [[1, 44]]],
  [18, [[2, 32]]],
  [24, [[2, 43]]],
  [16, [[4, 27]]],
  [18, [[4, 31]]],
  [22, [[2, 38], [2, 39]]],
  [22, [[3, 36], [2, 37]]],
  [26, [[4, 43], [1, 44]]],
];
const ALIGNMENT: number[][] = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

// Arithmetic in the field GF(256) that Reed-Solomon codes are built on.
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i += 1) {
  EXP[i] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}
for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255] as number;
const multiply = (a: number, b: number): number => (a && b ? (EXP[(LOG[a] as number) + (LOG[b] as number)] as number) : 0);

function errorCorrection(data: number[], length: number): number[] {
  let generator = [1];
  for (let i = 0; i < length; i += 1) {
    const next = Array.from({ length: generator.length + 1 }, () => 0);
    generator.forEach((g, j) => {
      next[j] = (next[j] as number) ^ g;
      next[j + 1] = (next[j + 1] as number) ^ multiply(g, EXP[i] as number);
    });
    generator = next;
  }
  const rest = [...data, ...Array.from({ length }, () => 0)];
  for (let i = 0; i < data.length; i += 1) {
    const factor = rest[i] as number;
    if (factor) generator.forEach((g, j) => (rest[i + j] = (rest[i + j] as number) ^ multiply(g, factor)));
  }
  return rest.slice(data.length);
}

function codewords(bytes: Uint8Array, version: number): number[] {
  const [ecc, groups] = BLOCKS[version - 1] as (typeof BLOCKS)[number];
  const capacity = groups.reduce((n, [count, data]) => n + count * data, 0);
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i -= 1) bits.push((value >> i) & 1);
  };
  push(4, 4); // byte mode
  push(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((n, b) => n * 2 + b, 0));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);

  const blocks: number[][] = [];
  let offset = 0;
  for (const [count, size] of groups) {
    for (let i = 0; i < count; i += 1) {
      blocks.push(data.slice(offset, offset + size));
      offset += size;
    }
  }
  const corrections = blocks.map((b) => errorCorrection(b, ecc));
  const longest = Math.max(...blocks.map((b) => b.length));
  const result: number[] = [];
  for (let i = 0; i < longest; i += 1) for (const b of blocks) if (i < b.length) result.push(b[i] as number);
  for (let i = 0; i < ecc; i += 1) for (const c of corrections) result.push(c[i] as number);
  return result;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** BCH check bits for the format and version information. */
function check(value: number, generator: number, bits: number): number {
  let rest = value << bits;
  const top = 32 - Math.clz32(generator);
  while (32 - Math.clz32(rest) >= top) rest ^= generator << (32 - Math.clz32(rest) - top);
  return (value << bits) | rest;
}

function draw(version: number, words: number[], mask: number): boolean[][] {
  const size = 17 + version * 4;
  const cells: (boolean | null)[][] = Array.from({ length: size }, () => Array.from({ length: size }, () => null));
  const set = (x: number, y: number, dark: boolean) => {
    if (x >= 0 && y >= 0 && x < size && y < size) (cells[y] as (boolean | null)[])[x] = dark;
  };
  const finder = (cx: number, cy: number) => {
    for (let y = -4; y <= 4; y += 1) for (let x = -4; x <= 4; x += 1) set(cx + x, cy + y, [0, 1, 3].includes(Math.max(Math.abs(x), Math.abs(y))));
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  for (let i = 8; i < size - 8; i += 1) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  const centres = ALIGNMENT[version - 1] as number[];
  for (const cy of centres) {
    for (const cx of centres) {
      const corner = (cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6);
      if (corner) continue;
      for (let y = -2; y <= 2; y += 1) for (let x = -2; x <= 2; x += 1) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    }
  }

  // Format information, twice. Level M is 00.
  const format = check(mask, 0x537, 10) ^ 0x5412;
  const bit = (value: number, i: number) => ((value >> i) & 1) === 1;
  for (let i = 0; i < 15; i += 1) {
    const b = bit(format, i);
    if (i < 6) set(8, i, b);
    else if (i < 8) set(8, i + 1, b);
    else if (i === 8) set(7, 8, b);
    else set(14 - i, 8, b);
    if (i < 8) set(size - 1 - i, 8, b);
    else set(8, size - 15 + i, b);
  }
  set(8, size - 8, true);
  if (version >= 7) {
    const info = check(version, 0x1f25, 12);
    for (let i = 0; i < 18; i += 1) {
      set(size - 11 + (i % 3), Math.floor(i / 3), bit(info, i));
      set(Math.floor(i / 3), size - 11 + (i % 3), bit(info, i));
    }
  }

  // Data runs in two-column strips from the right, alternating up and down, skipping the timing column.
  const flip = MASKS[mask] as (typeof MASKS)[number];
  let index = 0;
  let upwards = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const y = upwards ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        const row = cells[y] as (boolean | null)[];
        if (row[x] !== null) continue;
        const word = words[index >> 3] ?? 0;
        row[x] = (((word >> (7 - (index & 7))) & 1) === 1) !== flip(x, y);
        index += 1;
      }
    }
    upwards = !upwards;
  }
  return cells as boolean[][];
}

/** Lower is easier to scan. Follows the four rules of the standard. */
function penalty(cells: boolean[][]): number {
  const size = cells.length;
  let score = 0;
  let dark = 0;
  const lines = [...cells, ...cells.map((_, x) => cells.map((row) => row[x] as boolean))];
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= size; i += 1) {
      if (i < size && line[i] === line[i - 1]) run += 1;
      else {
        if (run >= 5) score += run - 2;
        run = 1;
      }
    }
    const text = line.map((c) => (c ? '1' : '0')).join('');
    for (const pattern of ['10111010000', '00001011101']) for (let at = text.indexOf(pattern); at !== -1; at = text.indexOf(pattern, at + 1)) score += 40;
  }
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const c = cells[y]?.[x];
      if (c) dark += 1;
      if (y + 1 < size && x + 1 < size && c === cells[y]?.[x + 1] && c === cells[y + 1]?.[x] && c === cells[y + 1]?.[x + 1]) score += 3;
    }
  }
  return score + Math.floor(Math.abs((dark * 20) / (size * size) - 10)) * 10;
}

export function encodeQr(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const version = BLOCKS.findIndex(([, groups], i) => groups.reduce((n, [count, data]) => n + count * data, 0) >= bytes.length + (i < 9 ? 2 : 3)) + 1;
  if (version === 0) throw new RangeError('This text is too long for the QR code.');
  const words = codewords(bytes, version);
  let best: boolean[][] | null = null;
  let lowest = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    const cells = draw(version, words, mask);
    const score = penalty(cells);
    if (score < lowest) {
      best = cells;
      lowest = score;
    }
  }
  return best as boolean[][];
}
