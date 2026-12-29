import { afterEach, describe, expect, it } from 'vitest';
import { ENGLISH, count, counted, editable, languageOfHeader, later, pickLanguage, plural, readNumber, say, sayLater, speakWith, type Dictionary, type Language } from '../src/index.ts';

const speak = (language: Language, dictionary: Dictionary = {}) => speakWith(() => ({ language, dictionary }));
afterEach(() => speakWith(() => ENGLISH));

describe('texts', () => {
  it('are English when there is no translation', () => {
    expect(say`From ${'A'} to ${'B'}`).toBe('From A to B');
    speak('tr');
    expect(say`From ${'A'} to ${'B'}`).toBe('From A to B');
  });

  it('are translated as whole sentences, in the order of the language', () => {
    speak('tr', { 'From {0} to {1}': '{1} için {0}' });
    expect(say`From ${'A'} to ${'B'}`).toBe('B için A');
  });

  it('insert what changes exactly as it is', () => {
    speak('de', { 'Hello {0}': 'Guten Tag {0}' });
    expect(say`Hello ${'{0} || $& <b>'}`).toBe('Guten Tag {0} || $& <b>');
    expect(say`Hello ${undefined}`).toBe('Guten Tag ');
  });

  it('end with one full stop, also after an abbreviation', () => {
    const [short, long] = ['Miller Ltd.', 'Miller'];
    expect([say`Sent to ${short}.`, say`Sent to ${short}. Thank you.`, say`Sent to ${long}.`]).toEqual(['Sent to Miller Ltd.', 'Sent to Miller Ltd. Thank you.', 'Sent to Miller.']);
  });

  it('show a remark for translators to nobody', () => {
    expect(say`Name##of a product`).toBe('Name');
    speak('de', { 'Name##of a product': 'Bezeichnung', Name: 'Name' });
    expect([say`Name##of a product`, say`Name`]).toEqual(['Bezeichnung', 'Name']);
  });

  it('may be stored and translated later, but only ours', () => {
    const stored = later`Surcharge allowed`;
    expect(stored).toBe('Surcharge allowed');
    speak('nl', { 'Surcharge allowed': 'Toeslag toegestaan' });
    expect(sayLater(stored)).toBe('Toeslag toegestaan');
    expect(sayLater('My own words, {0} || {1}##')).toBe('My own words, {0} || {1}##');
  });
});

describe('numbers of things', () => {
  it('agree with their noun', () => {
    expect([plural(1, 'invoice'), plural(1234, 'invoice'), plural(0, 'company', 'companies')]).toEqual(['1 invoice', '1,234 invoices', '0 companies']);
    speak('de', { '#invoice': 'Rechnung|Rechnungen' });
    expect([plural(1, 'invoice'), plural(1234, 'invoice')]).toEqual(['1 Rechnung', '1.234 Rechnungen']);
    speak('tr', { '#invoice': 'fatura' });
    expect([plural(1, 'invoice'), plural(7, 'invoice')]).toEqual(['1 fatura', '7 fatura']);
  });

  it('take the form that the sentence asks for', () => {
    speak('tr', { '#mark': 'işaret;abl:işaretten', 'From {0}': '{0:abl}' });
    expect(say`From ${counted(3, 'mark')}`).toBe('3 işaretten');
    speak('de', { '#price': 'Preis|Preise;dat:Preis|Preisen', 'Agree to {0}': '{0:dat} zustimmen' });
    expect([say`Agree to ${counted(1, 'price')}`, say`Agree to ${counted(3, 'price')}`]).toEqual(['1 Preis zustimmen', '3 Preisen zustimmen']);
  });

  it('choose between two versions of a sentence', () => {
    speak('fr', { '#invoice': 'facture|factures', '{0} added': '{0} ajoutée||{0} ajoutées', 'Now {0} are new': '{0} nouveau||{0} nouveaux' });
    expect([say`${counted(1, 'invoice')} added`, say`${counted(2, 'invoice')} added`]).toEqual(['1 facture ajoutée', '2 factures ajoutées']);
    expect([say`Now ${1} are new`, say`Now ${5} are new`]).toEqual(['1 nouveau', '5 nouveaux']);
  });

  it('are written the way of the language', () => {
    expect(count(1234.5)).toBe('1,234.5');
    speak('de');
    expect(count(1234.5)).toBe('1.234,5');
    expect(say`${4000} invoices`).toBe('4.000 invoices');
  });
});

describe('choosing a language', () => {
  it('takes the first one we speak', () => {
    expect(pickLanguage(['pl-PL', 'tr-TR', 'de'])).toBe('tr');
    expect(pickLanguage(['ja', 'pl'])).toBe('en');
    expect(pickLanguage([])).toBe('en');
  });

  it('reads the header of a browser', () => {
    expect(languageOfHeader('tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7')).toBe('tr');
    expect(languageOfHeader('en;q=0.5, fr;q=0.9')).toBe('fr');
    expect(languageOfHeader('de;q=0, nl')).toBe('nl');
    for (const nothing of [undefined, '', '*', ';;;,,,', 'constructor', '__proto__']) expect(languageOfHeader(nothing)).toBe('en');
  });
});

describe('reading a number that someone typed', () => {
  const read = (language: Language, ...texts: string[]) => {
    speak(language);
    return texts.map(readNumber);
  };

  it('keeps plain numbers', () => {
    for (const language of ['en', 'de', 'fr', 'nl', 'tr'] as const) expect(read(language, '12', '0', '11.5', '11,5', '0.125', '0,125', '1234.50', '1234,50')).toEqual(['12', '0', '11.5', '11.5', '0.125', '0.125', '1234.50', '1234.50']);
  });

  it('follows the language where a point or comma could mean two things', () => {
    expect(read('de', '1.234', '1,234')).toEqual(['1234', '1.234']);
    expect(read('tr', '1.234', '1,234')).toEqual(['1234', '1.234']);
    expect(read('nl', '12.345', '12,345')).toEqual(['12345', '12.345']);
    expect(read('en', '1,234', '1.234')).toEqual(['1234', '1.234']);
    // French separates thousands with a space, so both are decimals.
    expect(read('fr', '1.234', '1,234')).toEqual(['1.234', '1.234']);
  });

  it('understands both marks together in any language', () => {
    for (const language of ['en', 'de', 'fr', 'nl', 'tr'] as const) expect(read(language, '1.234,50', '1,234.50', '1.234.567', '1 234,50', '1’234.50')).toEqual(['1234.50', '1234.50', '1234567', '1234.50', '1234.50']);
  });

  it('accepts a number that is still being typed', () => {
    expect(read('de', '12,', ',5', '0,')).toEqual(['12', '0.5', '0']);
  });

  it('refuses what is not a number', () => {
    expect(read('de', '', 'abc', '1.2.3', '1,2,3', '-5', '12 €', '1.234.56', '1,234,5')).toEqual([null, null, null, null, null, null, null, null]);
  });

  it('shows a stored number so that it is read back the same', () => {
    for (const language of ['en', 'de', 'fr', 'nl', 'tr'] as const) {
      speak(language);
      for (const value of ['1234.5', '1.234', '0.125', '12', '999.999', '1234567.891']) expect(readNumber(editable(value))).toBe(value);
    }
    speak('de');
    expect([editable('1.234'), editable('12'), editable(''), editable('abc')]).toEqual(['1,234', '12', '', 'abc']);
  });
});
