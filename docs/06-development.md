# Development

Read the [architecture](03-architecture.md) first. It explains the parts and why they are the way they are.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Server and web app with automatic reload |
| `npm run check` | Types, style and all unit and server tests. Takes about 20 seconds. Run it before every commit |
| `npm run build` | Production build of courier, web app and server |
| `npm run test:e2e` | Browser tests against the production build. Takes two to three minutes. Build first |
| `npm run corpus` | Downloads the official e-invoice test suites and reads every file in them |
| `npm run measure` | Speed with 4,000 invoices |
| `npm run load` | Many people at once against the built server. `USERS=300 npm run load` for more |
| `npm run texts` | Brings the dictionaries in line with the program. See [languages](#languages) |
| `npm run samples` | Writes the sample invoices as files |
| `npm run migrate` | Brings the database up to date without starting the server |
| `npm run secret`, `npm run backup -- <folder>`, `npm run stripe:setup` | See [deployment](08-deployment.md) |

For the browser tests, install the test browser once: `npx playwright install chromium`. The same tests run in the other two
browser families after `npx playwright install firefox webkit`, with `E2E_BROWSER=firefox` or `E2E_BROWSER=webkit` (the engine of
Safari) set as an environment variable.

## Source tree

```
packages/engine/src     formats/   readers: UBL, CII, FatturaPA, PDF
                        tables/    Excel and CSV, price lists
                        letters/   claim letters in eight languages
                        audit.ts   the checks
                        marks.ts   the list of checks and their kinds
                        explain.ts every mark in words
packages/i18n/src       index.ts   languages, plurals, numbers
                        dictionaries/  German, French, Dutch, Turkish
packages/i18n/tools     finds every text in the source, translates the landing page
packages/shared/src     API types, plans, countries
packages/samples/src    made-up invoices
apps/server/src         auth/ workspaces/ invoices/ suppliers/ marks/ claims/ billing/ mail/ routes/ db/ lib/
apps/server/migrations  the database, step by step
apps/web/src/app        the app: pages/ components/ shell/ charts/
apps/web/src/site       live examples of the website
apps/web/src/styles     tokens.css base.css components.css app.css site.css
apps/courier/src        the folder watcher
e2e                     browser tests, and a stand-in for Stripe
brand                   logos
deploy                  Caddy
```

## Rules of the house

- **Money is never a floating-point number.** Use `dec()` in the engine and `toE4()` for the database. Numbers in the
  browser are for display and charts only.
- **The engine stays pure.** No `Date.now()`, no `fetch`, no files. What depends on the day gets the day as an argument.
- **Every error message says what happened and what to do**, in words for the person who sees it. Use `AppError` in the
  server and `InvoiceReadError` in the engine. Everything else is logged and answered with a general message.
- **Company data is only reached through `inWorkspace`**, which checks membership and role. Every query also names the
  company.
- **Every text for people goes through say`...`**, as one whole sentence. See [languages](#languages).
- **A migration that was released is never edited.** Add the next number instead.
- **No inline scripts or styles in HTML files.** The security policy blocks them. React's `style` attribute is fine.
- **TypeScript without a compiler:** no `enum`, no parameter properties, and imports end in `.ts`.

## How to add a check

1. Add it to `RULES` in `packages/engine/src/marks.ts` with its kind and name. TypeScript now lists every place that
   needs an answer.
2. Write it in `audit.ts`. Call `this.#mark(...)` with the amount and with every number the explanation needs in `facts`.
   Leave a tolerance for rounding.
3. Put it into words in `explain.ts`, and for claims also in `letters/strings.ts` in all eight languages.
4. Say what the red pen writes in `apps/web/src/app/components/paper.tsx`, and describe the check in `settings.tsx`.
5. Test three things in `packages/engine/test/audit.test.ts`: it is found, rounding does not trigger it, and it does not
   fire when the data is missing.
6. Run `npm run corpus`. A new check that suddenly finds many errors in official sample files is probably wrong itself.
7. Update [features](04-features.md#the-checks).

## How to add a format

Write a reader in `packages/engine/src/formats` that turns the document into the `Invoice` of `model.ts`, and register it
in `read.ts`. Use the helpers in `formats/shared.ts` for dates, numbers and accounts. Put official samples with a clear
licence into `packages/engine/test/fixtures`.

## Languages

The program is written in English, and the English text is the key of its translation:

```ts
say`Invoice ${number} of ${date}`            // looks for "Invoice {0} of {1}" in the dictionary
say`${counted(n, 'mark')} are open.`         // "3 Markierungen sind offen.", with the noun from "#mark"
rich`New here? ${<Link href="/signup">...}`  // the same for sentences with links or emphasis, in React
later`Surcharge allowed`                     // for lists and stored texts, shown with sayLater(text)
```

- Write whole sentences. "Delete " + name + " first" cannot be translated, because other languages order words differently.
- Two versions of a translation, for one and for several, stand on both sides of `||`: `{0} ajoutée||{0} ajoutées`.
- A noun can have more forms: `'#price': 'Preis|Preise;dat:Preis|Preisen'`, used as `{0:dat}`.
- When one English text needs two translations, add a remark that nobody sees: say`Name##of a product`.
- Show numbers, money and dates with `f` from `format.ts`, and let people type numbers into `DecimalInput`. In German,
  1.234 is a thousand and more.
- On the server, `say` answers in the language of the request. Never use it outside of a function there: it would be
  translated once, when the server starts. A test finds such places.

After changing a text, run `npm run texts`. It adds new texts to all dictionaries, removes unused ones and lists what has no
translation yet. The tests fail until every text has one.

**To add a language to the app:** add it to `LANGUAGES` in `packages/i18n/src/index.ts`, create its dictionary, and follow the
errors of TypeScript. The names of units are in `packages/engine/src/units.ts`. The landing page gets its own address by itself.

**To add a language for letters:** add it to `packages/engine/src/letters/strings.ts`. The type makes sure that no sentence is
missing.

Have a native speaker read a new language before it goes to customers.

## Tests

| Where | What | How many |
| --- | --- | --- |
| `packages/engine/test` | Readers against official files, Turkish invoices, every check, tables, units, letters | 258 |
| `packages/i18n/test` | Every text has a translation with the same placeholders, plurals, numbers | 45 |
| `apps/server/test` | The API against a real database in memory: accounts, roles, imports, claims, billing, website, languages, backups | 135 |
| `apps/courier/test` | The folder watcher against a real server | 15 |
| `e2e` | Everything a person can do, in a real browser against the production build. 20 of them walk through the app in the other languages | 68 |

The browser tests write down every button, link and field they see and use. After a complete run, the list of unused ones
is in `node_modules/.cache/obelus-e2e/4850/controls.txt`.

A single file: `npx vitest run apps/server/test/claims.test.ts` or `npm run test:e2e -- account`. Two browser runs can go
side by side with different values of `E2E_PORT`.

**Stripe:** the tests talk to a stand-in that behaves like Stripe's API, through the real Stripe library. To try the real
test mode on your computer, follow [deployment, payments](08-deployment.md#payments).

## Looking inside

- The database is `data/obelus.db`. Any SQLite viewer opens it, for example the VS Code extension "SQLite Viewer". Do not
  write to it while the server runs.
- To stop at breakpoints, open a "JavaScript Debug Terminal" in VS Code and run `npm run dev` there.
- `LOG_LEVEL=debug` shows more in the log.
