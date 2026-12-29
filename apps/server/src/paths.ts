import { fileURLToPath } from 'node:url';

/*
  The code runs from src/ during development and as one file from dist/ in production. Both are one step below the
  folder of the server, so this file must stay directly in src/.
*/
const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export const PROJECT_DIR = at('../../../');
export const MIGRATIONS_DIR = at('../migrations/');
export const FONTS_DIR = at('../assets/fonts/');
