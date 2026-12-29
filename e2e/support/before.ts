import { rmSync } from 'node:fs';
import { NOTES } from './notes.ts';

export default function before(): void {
  rmSync(NOTES, { recursive: true, force: true });
}
