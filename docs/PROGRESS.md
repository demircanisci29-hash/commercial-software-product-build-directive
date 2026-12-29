# Development progress

A running log of what was built, what was decided and what was checked. Newest entries are at the bottom.

## 28 December 2026

**Discovery.** Researched 17 opportunities and chose supplier e-invoice auditing. See
[market research](01-market-research.md) and [product definition](02-product-definition.md).

**Engine.** Wrote `packages/engine`: readers for UBL, CII, FatturaPA, hybrid PDFs, Excel and CSV; 14 checks; the
explanations; claim letters in eight languages.

Checked against the four public test suites (`npm run corpus`): 422 invoices with 27,977 lines read, no crashes.
Problems those files exposed, all fixed:

- Some converters write a price basis that their own line total ignores. Reported as supplier errors at first.
- Products with one catch-all code were compared with each other.
- Fuel-like products appear many times per invoice at different prices. Prices are now judged per product per invoice.
- The 2026 revision of EN 16931 adds amounts collected for third parties to the amount due.
- Insurance lines include a tax that has no field of its own.

**Server.** Accounts with two-factor sign-in, companies with four roles, imports, audits in the background, claims with
PDF letters, price lists, team, export, billing through Stripe, mail, and an API with access keys.

**App.** The design system (ledger green, paper, highlighter, red pen) and all pages: sign-up, welcome, overview, marks,
invoices, claims, suppliers, import, settings, account. After the first look at all pages on a computer and a phone:

- The same problem on several invoices is decided once.
- Prices of a product with a changed pack size are compared per amount of content.

**Website.** One page that checks invoices live in the visitor's browser with the real engine, plus privacy, terms, legal
notice and an error page. The company behind an installation is filled in from the settings.

**Folder watcher.** A single file without dependencies that people download from the app.

**Production build.** One bundled server file with commands to serve, migrate, back up, restore, create a secret and set up
Stripe. Files are compressed when they are built, not when someone waits for them.

**Quality.** 372 unit and server tests, 42 browser tests, accessibility, speed, a container that runs without root rights,
and a restored backup. What was found and fixed is in the [test results](12-test-results.md#bugs-the-tests-brought-to-light).

Added because testing showed that it was missing:

- Changing the email address and deleting the account. The privacy page had promised the second one.
- An explanation for old Excel files, OpenDocument tables and workbooks with a password.
- A list of products without a price when a price list is imported.
- A search that finds "Käse" when someone types "kase", in a second migration.
- Limits for large uploads, and turns for other users during long imports.
- Restoring a backup with one command, after the first version of the guide contained a dangerous line.

**Documents.** Guides for features, installation, development, security, deployment, pricing, release and brand.

## 29 December 2026, version 1.1.0

**Languages.** The biggest gap of version 1.0 was that the app only spoke English. Now the app, the website, emails, error
messages and downloads come in five languages, with 1,280 texts each. Three things decided how:

- The English text is the key. A program cannot ask for a text that does not exist, and a test finds every text without a
  translation.
- Whole sentences, never pieces. Forms for one and several, and for cases, are part of the dictionary.
- A robot walks through every page, presses every button in every language, and reads the page: anything in English, any
  leftover placeholder and anything too wide for a phone is a failure. It found no leftover English, but several places where longer words did
  not fit: the notice above the sample company, long buttons, the switch between plans and the invoice on narrow phones.

**Turkish invoices.** Speaking Turkish raised the question whether the invoices of Turkish companies are really read as well as
the European ones. They were not. The reader now knows the different places for discounts, taxes per piece, withheld VAT, the
Turkish code for a piece, and that the buyer writes the invoice for a return.

**Other browsers.** All browser tests also run in Firefox and WebKit, the engine of Safari. The app had no mistakes there.
What failed at first were the tests themselves, for example because Firefox asks which program should open a mail link.

**Windows.** Without a Windows computer, the Windows version of Node.js in Wine was the closest thing. It confirmed two mistakes
that reading the code had shown, both about paths with backslashes, and it found one in the tests.

**Many people at once.** The new load test found one real problem: password checks used all threads, so files of the website had
to queue behind them. Now one thread stays free.

**Film.** A two-minute advertisement in Turkish with voice, music and effects, drawn and calculated by code: see
[`brand/film`](../brand/film/README.md). The invoice in it was checked by the real app. It announces 100 TL a month and no
free version; the app and the website do not say so yet.

**Picture in the Turkish guide.** Shows an obviously invented company now. The name before sounded like a real one.

## Decisions worth remembering

| Decision | Reason |
| --- | --- |
| No text recognition, no artificial intelligence | One wrong digit in a letter to a supplier costs more trust than ten errors found |
| An increase is measured from the last *accepted* price | Only then do many small steps add up |
| A new surcharge is marked after two invoices without it | One invoice says nothing about what is usual |
| Letters are sent by the customer | The relationship with the supplier belongs to them |
| Changing nothing unless the sums prove it | Where programs disagree about a format, a guess would turn into a wrong accusation |
| Plans differ in volume only | Charging extra for a check would mean hiding a found error |

## What could come next

In the order in which customers will probably ask:

1. Import from a mailbox, for example by forwarding invoices to an address.
2. Connections to bookkeeping programs, starting with the ones the first customers use.
3. Handing a company over to another owner.
4. The app in Italian, Spanish and Polish. The letters already speak them.
5. Audits in a worker thread, when one supplier has thousands of invoices.
