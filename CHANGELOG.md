# Changes

## Not released yet

- A two-minute film in Turkish: [`brand/film`](brand/film/README.md).

## 1.1.0, 29 December 2026

**New**

- The app, the website, emails and downloads speak German, French, Dutch and Turkish. See
  [languages](docs/04-features.md#languages).
- [Turkish invoices](docs/04-features.md#turkish-invoices): your own return invoice settles a claim, withheld VAT is shown, and
  the tax number finds invoices that are not for you.
- A picture that comes with its data, such as 123.pdf next to 123.xml, is left out instead of being reported as a problem.
- The company form starts with the country of the browser's language.
- Amounts can be typed the way people write them in their language, such as 1.250,50.
- The website has an address for every language and greets visitors in theirs.
- Tested in Firefox and in the engine of Safari, with the Windows version of Node.js, and with many people at once:
  `npm run load`.

**Fixed**

- Turkish invoices that show a discount before the total, or twice, looked like calculation mistakes of the supplier.
- While many people signed in at once, everyone else waited for files of the website, up to 5 seconds with 100 people.
- In the example on the website, one unreadable file in a ZIP kept the others from being read.
- In spreadsheets, the unit "ml" was read as metres, "dozen" as a box and "boîte" as a can.
- Units in Turkish capital letters, such as KOLİ and TAKIM, were not recognised.
- Surcharges with a Turkish or Polish month in their name were taken for a new one every month.
- A company name with a full stop at its end, such as "Miller Ltd.", led to two of them at the end of a sentence.
- Some sentences did not agree with a single thing, such as "1 mark left as they are".
- The website answers sooner to the first tap on a slow phone.

**Updating:** build, restart, done. The database gets a new column for the language of each person, and everyone who already
has an account stays with English until they choose something else.

## 1.0.0, 28 December 2026

The first version. What it does is described in [features](docs/04-features.md).
