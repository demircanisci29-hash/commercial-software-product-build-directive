import { describe, expect, it } from 'vitest';
import { LANGUAGES, type Dictionary } from '../src/index.ts';
import { de } from '../src/dictionaries/de.ts';
import { en } from '../src/dictionaries/en.ts';
import { fr } from '../src/dictionaries/fr.ts';
import { nl } from '../src/dictionaries/nl.ts';
import { tr } from '../src/dictionaries/tr.ts';
import { collect } from '../tools/collect.ts';

const { texts, tooEarly } = collect();
const DICTIONARIES: Record<string, Dictionary> = { de, fr, nl, tr };

/** The changing parts of a text: "{0}", or "{0:dat}" when it asks for a form of the noun. */
const partsOf = (text: string) => [...text.matchAll(/\{(\d+)(?::(\w+))?\}/g)].map(([, index = '', form]) => ({ index: Number(index), form }));
const indexes = (text: string) => [...new Set(partsOf(text).map((p) => p.index))].sort();
const formsOf = (entry: string) => entry.split(';').slice(1).map((part) => part.split(':')[0]);

it('has a dictionary for every language', () => {
  expect(Object.keys(LANGUAGES).sort()).toEqual(['en', ...Object.keys(DICTIONARIES)].sort());
});

it('translates nothing before the server knows who is asking', () => {
  expect(tooEarly).toEqual([]);
});

describe.each(Object.entries(DICTIONARIES))('%s', (_, dictionary) => {
  it('translates every text of the program and the website', () => {
    expect([...texts.values()].filter((t) => !dictionary[t.key]?.trim()).map((t) => `${t.key}   (${t.places[0]})`)).toEqual([]);
  });

  it('holds nothing that is no longer used', () => {
    expect(Object.keys(dictionary).filter((key) => !texts.has(key))).toEqual([]);
  });

  it('keeps every changing part', () => {
    const wrong = [...texts.keys()].filter((key) => (dictionary[key] ?? '').split('||').some((version) => indexes(version).join() !== indexes(key).join()));
    expect(wrong).toEqual([]);
  });

  it('asks only for forms that the noun has', () => {
    const wrong: string[] = [];
    for (const { key, nouns } of texts.values()) {
      for (const { index, form } of partsOf(dictionary[key] ?? '')) {
        if (!form) continue;
        const noun = nouns[index];
        if (!noun || !formsOf(dictionary[`#${noun}`] ?? '').includes(form)) wrong.push(`${key}: {${index}:${form}}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('ends sentences the way the English text does', () => {
    const end = (text: string) => /[.?!:]$/.exec(text.replace(/##.*$/, ''))?.[0] ?? '';
    const wrong = [...texts.keys()].filter((key) => !key.startsWith('#') && (dictionary[key] ?? '').split('||').some((version) => end(version) !== end(key) && !/(MwSt|IdNr|Stk|st)\.$/.test(version)));
    expect(wrong.map((key) => `${key} -> ${dictionary[key]}`)).toEqual([]);
  });

  it('has two versions only where a number decides between them', () => {
    const wrong = Object.entries(dictionary).filter(([key, text]) => !key.startsWith('#') && text.includes('||') && (text.split('||').length !== 2 || indexes(key).length === 0));
    expect(wrong).toEqual([]);
  });
});

it('corrects English only where the text exists', () => {
  expect(Object.keys(en).filter((key) => !texts.has(key))).toEqual([]);
});
