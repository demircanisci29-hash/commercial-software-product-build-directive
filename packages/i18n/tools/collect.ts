/** Finds every text in the source that needs a translation. Used by the tests and by `npm run texts`. */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'vite';
import { textsOfPage } from './page.ts';

export const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const SOURCES = ['packages/engine/src', 'packages/shared/src', 'packages/i18n/src', 'apps/server/src', 'apps/web/src'];
export const PAGE = 'apps/web/index.html';

export interface Found {
  key: string;
  /** "apps/web/src/app/App.tsx:154" for each place that uses it. */
  places: string[];
  /** For "#invoice": how English writes one and several. */
  english?: string;
  /** Which nouns stand at the changing parts, for texts that contain counted things. */
  nouns: (string | null)[];
}

export interface Collection {
  texts: Map<string, Found>;
  /** Texts that would be translated only once, when the server starts, instead of for each person. */
  tooEarly: string[];
}

interface Node {
  type: string;
  start: number;
  end: number;
  [field: string]: unknown;
}
const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && typeof (value as Node).type === 'string';
const childrenOf = (node: Node): Node[] => Object.values(node).flatMap((value) => (Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : []));
const nameOf = (node: unknown): string | null => (isNode(node) && node.type === 'Identifier' ? String(node['name']) : null);
const textOf = (node: unknown): string | null => (isNode(node) && node.type === 'Literal' && typeof node['value'] === 'string' ? node['value'] : null);

export function collect(): Collection {
  const texts = new Map<string, Found>();
  const tooEarly: string[] = [];
  const add = (key: string, place: string, more: Partial<Found> = {}) => {
    const known = texts.get(key);
    if (known) {
      known.places.push(place);
      more.nouns?.forEach((noun, i) => (known.nouns[i] ??= noun));
    } else texts.set(key, { key, places: [place], nouns: [], ...more });
  };

  for (const folder of SOURCES) {
    for (const entry of readdirSync(join(ROOT, folder), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.tsx?$/.test(entry.name) || entry.parentPath.endsWith('dictionaries')) continue;
      const path = join(entry.parentPath, entry.name);
      // Windows writes paths with backslashes. Everyone who reads places expects slashes.
      const file = relative(ROOT, path).replaceAll('\\', '/');
      const source = readFileSync(path, 'utf8');
      const { program, errors } = parseSync(path, source);
      if (errors.length > 0) throw new Error(`${path}: ${errors[0]?.message}`);
      const placeOf = (node: Node) => `${file}:${source.slice(0, node.start).split('\n').length}`;
      const inBrowser = file.startsWith('apps/web/');

      const walk = (node: Node, inside: boolean): void => {
        const tag = node.type === 'TaggedTemplateExpression' ? nameOf(node['tag']) : null;
        if (tag === 'say' || tag === 'rich' || tag === 'later') {
          const { quasis, expressions } = node['quasi'] as { quasis: { value: { cooked: string } }[]; expressions: Node[] };
          const key = quasis.map((q, i) => (i > 0 ? `{${i - 1}}` : '') + q.value.cooked).join('');
          add(key, placeOf(node), { nouns: expressions.map((e) => (e.type === 'CallExpression' && nameOf(e['callee']) === 'counted' ? textOf((e['arguments'] as Node[])[1]) : null)) });
          // The app loads its language before anything else. The server starts long before it knows who asks.
          if (tag === 'say' && !inside && !inBrowser) tooEarly.push(placeOf(node));
          if (tag === 'later' && expressions.length > 0) throw new Error(`${placeOf(node)}: later cannot hold changing parts.`);
        }
        if (node.type === 'CallExpression' && ['plural', 'counted'].includes(nameOf(node['callee']) ?? '')) {
          const [, one, many] = (node['arguments'] as Node[]).map(textOf);
          if (one) add(`#${one}`, placeOf(node), { english: `${one}|${many ?? `${one}s`}` });
        }
        const isFunction = /Function/.test(node.type) || node.type === 'MethodDefinition';
        for (const child of childrenOf(node)) walk(child, inside || isFunction);
      };
      walk(program as unknown as Node, false);
    }
  }
  for (const text of textsOfPage(readFileSync(join(ROOT, PAGE), 'utf8'))) add(text, PAGE);
  return { texts, tooEarly };
}
