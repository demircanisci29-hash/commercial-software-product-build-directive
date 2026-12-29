import { normaliseName } from '../identity.ts';

/** Column headings in the languages of our users. Compared after removing accents, punctuation and capitals. */
const HEADINGS = {
  code: [
    'code', 'item code', 'item no', 'item number', 'item', 'article', 'article no', 'article number', 'article code', 'sku', 'product code',
    'product no', 'product number', 'part number', 'part no', 'mpn', 'ref', 'reference', 'stock code', 'supplier code', 'supplier sku',
    'artikelnummer', 'artikelnr', 'artikel nr', 'art nr', 'artnr', 'artikel no', 'bestellnummer', 'best nr', 'bestellnr', 'materialnummer',
    'code article', 'code produit', 'reference article', 'ref article', 'artikelcode', 'bestelnummer', 'bestelcode', 'productcode',
    'codice', 'codice articolo', 'cod articolo', 'codice prodotto', 'cod', 'codigo', 'codigo articulo', 'referencia',
    'kod', 'kod produktu', 'kod towaru', 'indeks', 'symbol', 'numer artykulu', 'stok kodu', 'urun kodu', 'malzeme kodu', 'parca no',
  ],
  gtin: ['gtin', 'ean', 'ean13', 'ean code', 'ean 13', 'barcode', 'bar code', 'strichcode', 'code barre', 'code barres', 'gencod', 'codice a barre', 'codice ean', 'codigo de barras', 'barkod', 'kod kreskowy', 'kod ean', 'upc'],
  name: [
    'name', 'description', 'product', 'product name', 'item name', 'item description', 'article name', 'product description',
    'bezeichnung', 'artikelbezeichnung', 'artikel', 'beschreibung', 'produkt', 'produktname', 'artikelname', 'text',
    'designation', 'libelle', 'produit', 'libelle article', 'omschrijving', 'benaming', 'productnaam', 'artikelomschrijving',
    'descrizione', 'prodotto', 'articolo', 'descripcion', 'producto', 'articulo', 'nazwa', 'nazwa produktu', 'nazwa towaru', 'opis', 'towar',
    'ad', 'urun', 'urun adi', 'aciklama', 'malzeme', 'stok adi', 'malzeme adi', 'mal hizmet',
  ],
  price: [
    'net price', 'price', 'unit price', 'your price', 'cost', 'cost price', 'price net', 'price per unit', 'agreed price', 'new price', 'purchase price', 'price eur',
    'nettopreis', 'preis', 'einzelpreis', 'stuckpreis', 'ek', 'ek preis', 'ek netto', 'einkaufspreis', 'ihr preis', 'preis netto', 'e preis', 'ep', 'netto', 'neuer preis', 'preis eur',
    'prix net', 'prix', 'prix unitaire', 'pu', 'pu ht', 'prix ht', 'prix unitaire ht', 'prix achat', 'tarif net', 'tarif', 'votre prix', 'pu net ht',
    'nettoprijs', 'prijs', 'eenheidsprijs', 'inkoopprijs', 'prijs per stuk', 'uw prijs', 'stukprijs',
    'prezzo netto', 'prezzo', 'prezzo unitario', 'prezzo acquisto', 'costo', 'precio neto', 'precio', 'precio unitario', 'coste',
    'cena netto', 'cena', 'cena jednostkowa', 'cena zakupu', 'net fiyat', 'fiyat', 'birim fiyat', 'alis fiyati', 'birim fiyati',
  ],
  currency: ['currency', 'cur', 'curr', 'wahrung', 'waehrung', 'devise', 'valuta', 'munt', 'divisa', 'moneda', 'waluta', 'para birimi', 'doviz', 'doviz cinsi'],
  unit: ['unit', 'uom', 'u m', 'um', 'unit of measure', 'einheit', 'me', 'mengeneinheit', 'unite', 'unite de vente', 'eenheid', 'unita', 'unita di misura', 'unidad', 'jednostka', 'jm', 'j m', 'birim', 'olcu birimi'],
  per: ['per', 'price per', 'price unit', 'price basis', 'per quantity', 'pe', 'preiseinheit', 'preis per', 'preis pro', 'unite de prix', 'par', 'prix par', 'prijs per', 'per aantal', 'prijseenheid', 'quantita prezzo', 'cena za', 'fiyat miktari'],
  minQuantity: ['min qty', 'minimum quantity', 'min quantity', 'from qty', 'from quantity', 'qty from', 'moq', 'ab menge', 'menge ab', 'ab stuck', 'ab', 'staffel', 'staffelmenge', 'mindestmenge', 'a partir de', 'qte min', 'quantite minimum', 'vanaf', 'vanaf aantal', 'staffelhoeveelheid', 'quantita minima', 'da quantita', 'cantidad minima', 'desde', 'od ilosci', 'ilosc od', 'min adet', 'minimum adet'],
  validFrom: ['valid from', 'effective', 'effective date', 'effective from', 'start date', 'gultig ab', 'gueltig ab', 'valable a partir du', 'valable du', 'date debut', 'geldig vanaf', 'ingangsdatum', 'valido dal', 'valido desde', 'wazne od', 'gecerlilik baslangic', 'baslangic tarihi'],
  validTo: ['valid to', 'valid until', 'end date', 'expiry', 'gultig bis', 'gueltig bis', 'valable jusqu au', 'date fin', 'geldig tot', 'valido fino al', 'valido al', 'valido hasta', 'wazne do', 'bitis tarihi', 'gecerlilik bitis'],
  supplier: ['supplier', 'supplier name', 'vendor', 'vendor name', 'lieferant', 'lieferantenname', 'kreditor', 'fournisseur', 'leverancier', 'fornitore', 'proveedor', 'dostawca', 'tedarikci', 'cari', 'cari adi', 'satici'],
  supplierVat: ['supplier vat', 'vat number', 'vat no', 'vat id', 'ust id', 'ustidnr', 'ust idnr', 'tva', 'numero tva', 'btw nummer', 'partita iva', 'p iva', 'nif', 'cif', 'nip', 'vergi no', 'vkn', 'vergi numarasi'],
  number: ['invoice', 'invoice no', 'invoice number', 'invoice nr', 'document no', 'document number', 'rechnung', 'rechnungsnummer', 'rechnungsnr', 'rechnung nr', 'belegnummer', 'belegnr', 'facture', 'numero facture', 'n facture', 'no facture', 'factuur', 'factuurnummer', 'factuurnr', 'fattura', 'numero fattura', 'n fattura', 'factura', 'numero factura', 'faktura', 'numer faktury', 'nr faktury', 'fatura no', 'fatura numarasi', 'fatura', 'belge no'],
  date: ['date', 'invoice date', 'issue date', 'datum', 'rechnungsdatum', 'belegdatum', 'date facture', 'date de facture', 'factuurdatum', 'data', 'data fattura', 'fecha', 'fecha factura', 'data faktury', 'data wystawienia', 'tarih', 'fatura tarihi'],
  dueDate: ['due', 'due date', 'payment due', 'fallig', 'faelligkeit', 'falligkeit', 'fallig am', 'zahlbar bis', 'echeance', 'date echeance', 'vervaldatum', 'scadenza', 'data scadenza', 'vencimiento', 'fecha vencimiento', 'termin platnosci', 'vade', 'vade tarihi'],
  quantity: ['quantity', 'qty', 'amount ordered', 'menge', 'anzahl', 'stuckzahl', 'quantite', 'qte', 'aantal', 'hoeveelheid', 'quantita', 'qta', 'cantidad', 'cant', 'ilosc', 'miktar', 'adet'],
  net: ['net', 'line total', 'net amount', 'line amount', 'total', 'amount', 'net total', 'betrag', 'nettobetrag', 'gesamt', 'gesamtpreis', 'positionsbetrag', 'montant', 'montant ht', 'total ht', 'bedrag', 'nettobedrag', 'totaal', 'importo', 'totale', 'imponibile', 'importe', 'base imponible', 'wartosc', 'wartosc netto', 'tutar', 'net tutar', 'toplam'],
  vatRate: ['vat', 'vat rate', 'vat %', 'tax rate', 'mwst', 'mwst satz', 'ust', 'steuersatz', 'taux tva', 'tva %', 'btw', 'btw %', 'iva', 'aliquota', 'aliquota iva', 'iva %', 'vat stawka', 'stawka vat', 'kdv', 'kdv orani'],
} as const satisfies Record<string, string[]>;

export type ColumnField = keyof typeof HEADINGS;
export type ColumnMap = Partial<Record<ColumnField, number>>;

export const PRICE_LIST_FIELDS: ColumnField[] = ['code', 'gtin', 'name', 'price', 'currency', 'unit', 'per', 'minQuantity', 'validFrom', 'validTo'];
export const INVOICE_FIELDS: ColumnField[] = ['supplier', 'supplierVat', 'number', 'date', 'dueDate', 'code', 'gtin', 'name', 'quantity', 'unit', 'price', 'net', 'currency', 'vatRate'];

/** Prices that are not what the customer pays: list prices, retail prices, prices with VAT. */
const NOT_NET = /(gross|brutto|bruto|brut|lordo|rrp|uvp|listen|list price|catalogue|retail|recommended|conseille|consigliato|ttc|incl|vk |verkauf|old|alt|ancien|oud|vecchio|stara|eski|kdv dahil)/;

export interface TableGuess {
  /** Index of the heading row. -1 when there is none. */
  header: number;
  columns: ColumnMap;
}

/** Finds the heading row and what each column means. */
export function guessColumns(rows: string[][], fields: readonly ColumnField[]): TableGuess {
  let best: TableGuess & { score: number } = { header: -1, columns: {}, score: 0 };
  rows.slice(0, 30).forEach((row, header) => {
    const { columns, score } = matchHeadings(row, fields);
    if (score > best.score) best = { header, columns, score };
  });
  return best.score >= 2 ? { header: best.header, columns: best.columns } : { header: -1, columns: {} };
}

function matchHeadings(row: string[], fields: readonly ColumnField[]): { columns: ColumnMap; score: number } {
  const candidates: { field: ColumnField; column: number; score: number }[] = [];
  row.forEach((cell, column) => {
    // Long cells are data, not headings.
    if (cell === '' || cell.length > 45) return;
    const heading = normaliseName(cell);
    for (const field of fields) {
      const words: readonly string[] = HEADINGS[field];
      let score = 0;
      const exact = words.indexOf(heading);
      if (exact !== -1) score = 3 - exact / 1000;
      else if (words.some((w) => w.length >= 4 && ` ${heading} `.includes(` ${w} `))) score = 1.5;
      if (field === 'price' && NOT_NET.test(heading)) score -= 1.4;
      if (score > 0) candidates.push({ field, column, score });
    }
  });
  candidates.sort((a, b) => b.score - a.score || a.column - b.column);
  const columns: ColumnMap = {};
  const used = new Set<number>();
  let total = 0;
  for (const { field, column, score } of candidates) {
    if (columns[field] !== undefined || used.has(column)) continue;
    columns[field] = column;
    used.add(column);
    total += score >= 2 ? 1 : 0.6;
  }
  return { columns, score: total };
}
