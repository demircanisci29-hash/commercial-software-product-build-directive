/**
 * Wording of the claim letter in each language. Placeholders in braces are filled in by letter.ts, and a test checks
 * that every language has the same ones.
 */
export interface LetterStrings {
  locale: string;
  /** Name of the language, in that language. */
  languageName: string;
  subject: string;
  reminderSubject: string;
  greeting: string;
  opening: string;
  reminderOpening: string;
  creditHeading: string;
  explainHeading: string;
  explainText: string;
  columns: { invoice: string; item: string; reason: string; billed: string; difference: string };
  invoiceOf: string;
  wholeInvoice: string;
  total: string;
  withoutVat: string;
  request: string;
  requestExplainOnly: string;
  disagree: string;
  closing: string;
  reference: string;
  /** Short word for pieces, used after a number. */
  pieces: string;
  reasons: {
    above_agreed: string;
    tier_missed: string;
    discount_missing: string;
    line_math: string;
    total_math: string;
    duplicate_invoice: string;
    repeated_line: string;
    price_increase: string;
    pack_shrink: string;
    charge_new: string;
    charge_raised: string;
    charge_limit: string;
  };
}

export const LETTERS = {
  en: {
    locale: 'en-GB',
    languageName: 'English',
    subject: 'Request for a credit note, our reference {ref}',
    reminderSubject: 'Reminder: credit note outstanding, our reference {ref}',
    greeting: 'Dear {supplier} team,',
    opening: 'We checked your recent invoices against our agreements and found the differences listed below.',
    reminderOpening: 'On {sent} we wrote to you about the differences listed below. We have not received a credit note yet.',
    creditHeading: 'Please credit',
    explainHeading: 'Please explain or credit',
    explainText: 'We were not told about the following changes.',
    columns: { invoice: 'Invoice', item: 'Item', reason: 'Reason', billed: 'Billed', difference: 'Difference' },
    invoiceOf: '{number} of {date}',
    wholeInvoice: 'Whole invoice',
    total: 'Total',
    withoutVat: 'All amounts are without VAT.',
    request: 'Please send us a credit note for {total} plus VAT by {deadline}, and mention our reference {ref}.',
    requestExplainOnly: 'Please send us your price notice or a credit note by {deadline}, and mention our reference {ref}.',
    disagree: 'If you see any of these points differently, please tell us which agreement you are relying on.',
    closing: 'Kind regards,',
    reference: 'Our reference',
    pieces: 'pcs',
    reasons: {
      above_agreed: 'Agreed price {agreed} ({source}, from {date})',
      tier_missed: 'Price of {agreed} applies from {min}',
      discount_missing: 'Agreed discount of {percent} not given in full',
      line_math: '{quantity} × {price} = {computed}',
      total_math: 'Correct amount: {computed}',
      duplicate_invoice: 'Already billed with invoice {other} of {date}',
      repeated_line: 'Same as line {other} of the invoice',
      price_increase: 'Previous price {before} (invoice {other} of {date})',
      pack_shrink: 'Contents {now} instead of {before}, comparable price {fair}',
      charge_new: 'Surcharge was not agreed',
      charge_raised: 'Surcharge was {earlier} before',
      charge_limit: 'Agreed maximum: {limit}',
    },
  },
  de: {
    locale: 'de-DE',
    languageName: 'Deutsch',
    subject: 'Bitte um Gutschrift, unser Zeichen {ref}',
    reminderSubject: 'Erinnerung: ausstehende Gutschrift, unser Zeichen {ref}',
    greeting: 'Sehr geehrte Damen und Herren der Firma {supplier},',
    opening: 'wir haben Ihre letzten Rechnungen mit unseren Vereinbarungen abgeglichen und dabei die folgenden Abweichungen festgestellt.',
    reminderOpening: 'am {sent} haben wir Sie auf die folgenden Abweichungen hingewiesen. Eine Gutschrift haben wir bisher nicht erhalten.',
    creditHeading: 'Bitte gutschreiben',
    explainHeading: 'Bitte erläutern oder gutschreiben',
    explainText: 'Über die folgenden Änderungen wurden wir nicht informiert.',
    columns: { invoice: 'Rechnung', item: 'Artikel', reason: 'Begründung', billed: 'Berechnet', difference: 'Differenz' },
    invoiceOf: '{number} vom {date}',
    wholeInvoice: 'Gesamte Rechnung',
    total: 'Summe',
    withoutVat: 'Alle Beträge verstehen sich ohne Umsatzsteuer.',
    request: 'Bitte senden Sie uns bis zum {deadline} eine Gutschrift über {total} zuzüglich Umsatzsteuer und geben Sie dabei unser Zeichen {ref} an.',
    requestExplainOnly: 'Bitte senden Sie uns bis zum {deadline} Ihre Preismitteilung oder eine Gutschrift und geben Sie dabei unser Zeichen {ref} an.',
    disagree: 'Sollten Sie einen der Punkte anders sehen, teilen Sie uns bitte mit, auf welche Vereinbarung Sie sich beziehen.',
    closing: 'Mit freundlichen Grüßen',
    reference: 'Unser Zeichen',
    pieces: 'Stk.',
    reasons: {
      above_agreed: 'Vereinbarter Preis {agreed} ({source}, gültig ab {date})',
      tier_missed: 'Ab {min} gilt der Preis {agreed}',
      discount_missing: 'Vereinbarter Rabatt von {percent} nicht vollständig gewährt',
      line_math: '{quantity} × {price} = {computed}',
      total_math: 'Richtiger Betrag: {computed}',
      duplicate_invoice: 'Bereits berechnet mit Rechnung {other} vom {date}',
      repeated_line: 'Identisch mit Position {other} der Rechnung',
      price_increase: 'Bisheriger Preis {before} (Rechnung {other} vom {date})',
      pack_shrink: 'Inhalt {now} statt {before}, vergleichbarer Preis {fair}',
      charge_new: 'Zuschlag wurde nicht vereinbart',
      charge_raised: 'Zuschlag betrug bisher {earlier}',
      charge_limit: 'Vereinbarter Höchstbetrag: {limit}',
    },
  },
  fr: {
    locale: 'fr-FR',
    languageName: 'Français',
    subject: 'Demande d’avoir, notre référence {ref}',
    reminderSubject: 'Rappel : avoir en attente, notre référence {ref}',
    greeting: 'Madame, Monsieur, à l’attention de {supplier},',
    opening: 'Nous avons comparé vos dernières factures avec nos accords et relevé les écarts suivants.',
    reminderOpening: 'Le {sent}, nous vous avons signalé les écarts ci-dessous. Nous n’avons pas encore reçu d’avoir.',
    creditHeading: 'À créditer',
    explainHeading: 'À justifier ou à créditer',
    explainText: 'Nous n’avons pas été informés des changements suivants.',
    columns: { invoice: 'Facture', item: 'Article', reason: 'Motif', billed: 'Facturé', difference: 'Écart' },
    invoiceOf: '{number} du {date}',
    wholeInvoice: 'Facture entière',
    total: 'Total',
    withoutVat: 'Tous les montants sont hors TVA.',
    request: 'Merci de nous adresser un avoir de {total} hors TVA avant le {deadline}, en rappelant notre référence {ref}.',
    requestExplainOnly: 'Merci de nous adresser votre avis de changement de prix ou un avoir avant le {deadline}, en rappelant notre référence {ref}.',
    disagree: 'Si vous contestez l’un de ces points, merci de nous indiquer sur quel accord vous vous appuyez.',
    closing: 'Cordialement,',
    reference: 'Notre référence',
    pieces: 'pièces',
    reasons: {
      above_agreed: 'Prix convenu {agreed} ({source}, à partir du {date})',
      tier_missed: 'Le prix de {agreed} s’applique à partir de {min}',
      discount_missing: 'Remise convenue de {percent} non appliquée en totalité',
      line_math: '{quantity} × {price} = {computed}',
      total_math: 'Montant exact : {computed}',
      duplicate_invoice: 'Déjà facturé avec la facture {other} du {date}',
      repeated_line: 'Identique à la ligne {other} de la facture',
      price_increase: 'Prix précédent {before} (facture {other} du {date})',
      pack_shrink: 'Contenance de {now} au lieu de {before}, prix comparable {fair}',
      charge_new: 'Supplément non convenu',
      charge_raised: 'Supplément précédent : {earlier}',
      charge_limit: 'Maximum convenu : {limit}',
    },
  },
  nl: {
    locale: 'nl-NL',
    languageName: 'Nederlands',
    subject: 'Verzoek om een creditnota, onze referentie {ref}',
    reminderSubject: 'Herinnering: creditnota nog niet ontvangen, onze referentie {ref}',
    greeting: 'Beste collega’s van {supplier},',
    opening: 'Wij hebben uw recente facturen vergeleken met onze afspraken en vonden de onderstaande verschillen.',
    reminderOpening: 'Op {sent} schreven wij u over de onderstaande verschillen. Wij hebben nog geen creditnota ontvangen.',
    creditHeading: 'Graag crediteren',
    explainHeading: 'Graag toelichten of crediteren',
    explainText: 'Over de volgende wijzigingen zijn wij niet geïnformeerd.',
    columns: { invoice: 'Factuur', item: 'Artikel', reason: 'Reden', billed: 'Gefactureerd', difference: 'Verschil' },
    invoiceOf: '{number} van {date}',
    wholeInvoice: 'Hele factuur',
    total: 'Totaal',
    withoutVat: 'Alle bedragen zijn exclusief btw.',
    request: 'Stuurt u ons vóór {deadline} een creditnota van {total} exclusief btw, met vermelding van onze referentie {ref}.',
    requestExplainOnly: 'Stuurt u ons vóór {deadline} uw prijsaankondiging of een creditnota, met vermelding van onze referentie {ref}.',
    disagree: 'Ziet u een van deze punten anders, laat ons dan weten op welke afspraak u zich baseert.',
    closing: 'Met vriendelijke groet,',
    reference: 'Onze referentie',
    pieces: 'stuks',
    reasons: {
      above_agreed: 'Afgesproken prijs {agreed} ({source}, vanaf {date})',
      tier_missed: 'Vanaf {min} geldt de prijs {agreed}',
      discount_missing: 'Afgesproken korting van {percent} niet volledig toegepast',
      line_math: '{quantity} × {price} = {computed}',
      total_math: 'Juist bedrag: {computed}',
      duplicate_invoice: 'Al gefactureerd met factuur {other} van {date}',
      repeated_line: 'Gelijk aan regel {other} van de factuur',
      price_increase: 'Vorige prijs {before} (factuur {other} van {date})',
      pack_shrink: 'Inhoud {now} in plaats van {before}, vergelijkbare prijs {fair}',
      charge_new: 'Toeslag is niet afgesproken',
      charge_raised: 'Toeslag was eerder {earlier}',
      charge_limit: 'Afgesproken maximum: {limit}',
    },
  },
  it: {
    locale: 'it-IT',
    languageName: 'Italiano',
    subject: 'Richiesta di nota di credito, nostro riferimento {ref}',
    reminderSubject: 'Sollecito: nota di credito in sospeso, nostro riferimento {ref}',
    greeting: 'Spettabile {supplier},',
    opening: 'abbiamo confrontato le vostre ultime fatture con i nostri accordi e abbiamo rilevato le differenze indicate di seguito.',
    reminderOpening: 'il {sent} vi abbiamo segnalato le differenze indicate di seguito. Non abbiamo ancora ricevuto una nota di credito.',
    creditHeading: 'Da accreditare',
    explainHeading: 'Da chiarire o accreditare',
    explainText: 'Non siamo stati informati delle seguenti variazioni.',
    columns: { invoice: 'Fattura', item: 'Articolo', reason: 'Motivo', billed: 'Fatturato', difference: 'Differenza' },
    invoiceOf: '{number} del {date}',
    wholeInvoice: 'Intera fattura',
    total: 'Totale',
    withoutVat: 'Tutti gli importi sono al netto dell’IVA.',
    request: 'Vi chiediamo di inviarci entro il {deadline} una nota di credito di {total} più IVA, indicando il nostro riferimento {ref}.',
    requestExplainOnly: 'Vi chiediamo di inviarci entro il {deadline} la comunicazione di variazione dei prezzi o una nota di credito, indicando il nostro riferimento {ref}.',
    disagree: 'Se non concordate su uno di questi punti, vi preghiamo di indicarci a quale accordo fate riferimento.',
    closing: 'Cordiali saluti,',
    reference: 'Nostro riferimento',
    pieces: 'pz',
    reasons: {
      above_agreed: 'Prezzo concordato {agreed} ({source}, dal {date})',
      tier_missed: 'Il prezzo di {agreed} si applica a partire da {min}',
      discount_missing: 'Sconto concordato del {percent} non applicato per intero',
      line_math: '{quantity} × {price} = {computed}',
      total_math: 'Importo corretto: {computed}',
      duplicate_invoice: 'Già fatturato con la fattura {other} del {date}',
      repeated_line: 'Identica alla riga {other} della fattura',
      price_increase: 'Prezzo precedente {before} (fattura {other} del {date})',
      pack_shrink: 'Contenuto {now} invece di {before}, prezzo comparabile {fair}',
      charge_new: 'Supplemento non concordato',
      charge_raised: 'Supplemento precedente: {earlier}',
      charge_limit: 'Massimo concordato: {limit}',
    },
  },
  es: {
    locale: 'es-ES',
    languageName: 'Español',
    subject: 'Solicitud de abono, nuestra referencia {ref}',
    reminderSubject: 'Recordatorio: abono pendiente, nuestra referencia {ref}',
    greeting: 'Estimado equipo de {supplier}:',
    opening: 'Hemos comparado sus últimas facturas con nuestros acuerdos y hemos encontrado las diferencias que se indican a continuación.',
    reminderOpening: 'El {sent} les escribimos sobre las diferencias que se indican a continuación. Todavía no hemos recibido el abono.',
    creditHeading: 'Pendiente de abono',
    explainHeading: 'Pendiente de aclaración o abono',
    explainText: 'No se nos ha informado de los siguientes cambios.',
    columns: { invoice: 'Factura', item: 'Artículo', reason: 'Motivo', billed: 'Facturado', difference: 'Diferencia' },
    invoiceOf: '{number} del {date}',
    wholeInvoice: 'Factura completa',
    total: 'Total',
    withoutVat: 'Todos los importes son sin IVA.',
    request: 'Les rogamos que nos envíen antes del {deadline} una factura rectificativa de {total} más IVA, indicando nuestra referencia {ref}.',
    requestExplainOnly: 'Les rogamos que nos envíen antes del {deadline} su aviso de cambio de precios o una factura rectificativa, indicando nuestra referencia {ref}.',
    disagree: 'Si no están de acuerdo con alguno de estos puntos, indíquennos en qué acuerdo se basan.',
    closing: 'Un saludo cordial,',
    reference: 'Nuestra referencia',
    pieces: 'uds.',
    reasons: {
      above_agreed: 'Precio acordado {agreed} ({source}, desde el {date})',
      tier_missed: 'El precio de {agreed} se aplica a partir de {min}',
      discount_missing: 'Descuento acordado del {percent} no aplicado por completo',
      line_math: '{quantity} × {price} = {computed}',
      total_math: 'Importe correcto: {computed}',
      duplicate_invoice: 'Ya facturado con la factura {other} del {date}',
      repeated_line: 'Igual que la línea {other} de la factura',
      price_increase: 'Precio anterior {before} (factura {other} del {date})',
      pack_shrink: 'Contenido {now} en lugar de {before}, precio comparable {fair}',
      charge_new: 'Recargo no acordado',
      charge_raised: 'Recargo anterior: {earlier}',
      charge_limit: 'Máximo acordado: {limit}',
    },
  },
  pl: {
    locale: 'pl-PL',
    languageName: 'Polski',
    subject: 'Prośba o fakturę korygującą, nasz numer sprawy {ref}',
    reminderSubject: 'Przypomnienie: brak faktury korygującej, nasz numer sprawy {ref}',
    greeting: 'Szanowni Państwo z firmy {supplier},',
    opening: 'porównaliśmy Państwa ostatnie faktury z naszymi ustaleniami i znaleźliśmy poniższe różnice.',
    reminderOpening: 'dnia {sent} pisaliśmy do Państwa w sprawie poniższych różnic. Nie otrzymaliśmy jeszcze faktury korygującej.',
    creditHeading: 'Prosimy o korektę',
    explainHeading: 'Prosimy o wyjaśnienie lub korektę',
    explainText: 'Nie poinformowano nas o następujących zmianach.',
    columns: { invoice: 'Faktura', item: 'Towar', reason: 'Uzasadnienie', billed: 'Zafakturowano', difference: 'Różnica' },
    invoiceOf: '{number} z dnia {date}',
    wholeInvoice: 'Cała faktura',
    total: 'Razem',
    withoutVat: 'Wszystkie kwoty są kwotami netto.',
    request: 'Prosimy o przesłanie do {deadline} faktury korygującej na kwotę {total} netto z podaniem naszego numeru sprawy {ref}.',
    requestExplainOnly: 'Prosimy o przesłanie do {deadline} informacji o zmianie cen lub faktury korygującej z podaniem naszego numeru sprawy {ref}.',
    disagree: 'Jeśli nie zgadzają się Państwo z którymś z punktów, prosimy o wskazanie ustaleń, na które się Państwo powołują.',
    closing: 'Z poważaniem',
    reference: 'Nasz numer sprawy',
    pieces: 'szt.',
    reasons: {
      above_agreed: 'Uzgodniona cena {agreed} ({source}, od {date})',
      tier_missed: 'Cena {agreed} obowiązuje od {min}',
      discount_missing: 'Uzgodniony rabat {percent} nie został w pełni uwzględniony',
      line_math: '{quantity} × {price} = {computed}',
      total_math: 'Prawidłowa kwota: {computed}',
      duplicate_invoice: 'Już zafakturowano na fakturze {other} z dnia {date}',
      repeated_line: 'Identyczna z pozycją {other} faktury',
      price_increase: 'Poprzednia cena {before} (faktura {other} z dnia {date})',
      pack_shrink: 'Zawartość {now} zamiast {before}, porównywalna cena {fair}',
      charge_new: 'Dopłata nie była uzgodniona',
      charge_raised: 'Poprzednia dopłata: {earlier}',
      charge_limit: 'Uzgodnione maksimum: {limit}',
    },
  },
  tr: {
    locale: 'tr-TR',
    languageName: 'Türkçe',
    subject: 'Fiyat farkı düzeltme talebi, referansımız {ref}',
    reminderSubject: 'Hatırlatma: bekleyen fiyat farkı düzeltmesi, referansımız {ref}',
    greeting: 'Sayın {supplier} yetkilileri,',
    opening: 'Son faturalarınızı anlaşmalarımızla karşılaştırdık ve aşağıdaki farkları tespit ettik.',
    reminderOpening: '{sent} tarihinde aşağıdaki farklar hakkında size yazmıştık. Henüz bir düzeltme faturası almadık.',
    creditHeading: 'Düzeltilmesini rica ederiz',
    explainHeading: 'Açıklanmasını veya düzeltilmesini rica ederiz',
    explainText: 'Aşağıdaki değişiklikler hakkında bilgilendirilmedik.',
    columns: { invoice: 'Fatura', item: 'Ürün', reason: 'Gerekçe', billed: 'Faturalanan', difference: 'Fark' },
    invoiceOf: '{number}, {date}',
    wholeInvoice: 'Faturanın tamamı',
    total: 'Toplam',
    withoutVat: 'Tüm tutarlar KDV hariçtir.',
    request: 'KDV hariç {total} tutarındaki farkın en geç {deadline} tarihine kadar {ref} referansıyla düzeltilmesini rica ederiz.',
    requestExplainOnly: 'En geç {deadline} tarihine kadar {ref} referansıyla fiyat değişikliği bildiriminizi iletmenizi veya farkı düzeltmenizi rica ederiz.',
    disagree: 'Herhangi bir konuda farklı düşünüyorsanız, hangi anlaşmaya dayandığınızı bize bildirmenizi rica ederiz.',
    closing: 'Saygılarımızla,',
    reference: 'Referansımız',
    pieces: 'adet',
    reasons: {
      above_agreed: 'Anlaşılan fiyat {agreed} ({source}, geçerlilik: {date})',
      tier_missed: '{min} ve üzeri için {agreed} fiyatı geçerlidir',
      discount_missing: 'Anlaşılan {percent} iskonto tam uygulanmadı',
      line_math: '{quantity} × {price} = {computed}',
      total_math: 'Doğru tutar: {computed}',
      duplicate_invoice: '{date} tarihli {other} numaralı fatura ile zaten faturalandı',
      repeated_line: 'Faturanın {other}. satırı ile aynı',
      price_increase: 'Önceki fiyat {before} ({date} tarihli {other} numaralı fatura)',
      pack_shrink: 'İçerik {before} yerine {now}, karşılaştırılabilir fiyat {fair}',
      charge_new: 'Ek ücret konusunda anlaşma yok',
      charge_raised: 'Önceki ek ücret: {earlier}',
      charge_limit: 'Anlaşılan üst sınır: {limit}',
    },
  },
} as const satisfies Record<string, LetterStrings>;

export type LetterLanguage = keyof typeof LETTERS;
export const LETTER_LANGUAGES = Object.keys(LETTERS) as LetterLanguage[];

const BY_COUNTRY: Record<string, LetterLanguage> = {
  DE: 'de', AT: 'de', CH: 'de', LI: 'de', LU: 'fr', FR: 'fr', MC: 'fr', BE: 'nl', NL: 'nl', IT: 'it', SM: 'it', ES: 'es', PL: 'pl', TR: 'tr',
};

export function languageForCountry(country: string | null): LetterLanguage {
  return (country && BY_COUNTRY[country]) || 'en';
}
