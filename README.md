# ÷ Obelus

**Checks every line of your suppliers' e-invoices against what you agreed, and follows each overcharge until the credit
note arrives.**

![An invoice in Obelus: the overcharged line is highlighted, and the right price is written next to it](docs/images/invoice.png)

E-invoices are becoming law all over Europe. They carry every price, quantity and bank account as data. Obelus reads that
data, compares it with your price lists and your earlier invoices, and marks what is wrong, with the sum that proves it.
Marks become a claim, the claim becomes a letter in the supplier's language, and the claim stays open until the money is
back.

## Start it

You need [Node.js](https://nodejs.org) 22.18 or newer. Nothing else, no database and no settings.

```
npm install
npm run dev
```

Open http://localhost:4610, create an account with any address, and choose "Look around with sample invoices".

Step by step, also for Windows: [Installation](docs/05-installation.md). Türkçe: [Başlangıç](docs/BASLANGIC.md).

## What it does

- **Reads** UBL (Peppol, XRechnung, e-Fatura), CII, ZUGFeRD and Factur-X PDFs, FatturaPA, ZIP files, Excel and CSV
- **Checks** prices, quantity prices, discounts, sums, VAT, duplicates, small steps of increases, shrinking packs, new
  surcharges, payment terms and bank accounts
- **Writes** claims in eight languages, as PDF or text, and reminders
- **Recognises** the credit note when it comes in, and keeps count of what was recovered
- **Imports by itself** with a folder watcher or an API
- **Speaks** English, German, French, Dutch and Turkish, on the website, in the app and in emails
- Teams with roles, several companies, two-factor sign-in, export of everything, plans through Stripe

It never guesses: no text recognition and no artificial intelligence. If a number is not in the file, it says so.

| | |
| --- | --- |
| ![Overview](docs/images/overview.png) | ![Marks](docs/images/marks.png) |
| ![Claim letter](docs/images/claim.png) | ![Prices of a supplier](docs/images/supplier.png) |

## Documents

| | |
| --- | --- |
| [Market research](docs/01-market-research.md) | 17 ideas, the scores and the evidence |
| [Product definition](docs/02-product-definition.md) | Who it is for, what it does and what it leaves out |
| [Architecture](docs/03-architecture.md) | How it is built, why, and how fast it is |
| [Features](docs/04-features.md) | Every function, the exact rules of the checks, the API |
| [Installation](docs/05-installation.md) | On your own computer |
| [Development](docs/06-development.md) | Commands, rules, how to add checks, formats and languages |
| [Security](docs/07-security.md) | What is protected, and what is still open |
| [Deployment](docs/08-deployment.md) | Server, mail, payments, backups, updates |
| [Pricing strategy](docs/09-pricing-strategy.md) | Plans, alternatives, costs |
| [Release checklist](docs/10-release-checklist.md) | What has to happen before the first customer |
| [Brand guide](docs/11-brand.md) | Logo, colours, type, voice |
| [Film](brand/film/README.md) | A two-minute advertisement in Turkish, and how to change it |
| [Test results](docs/12-test-results.md) | What was tested, what was found, what was not tested |
| [Progress](docs/PROGRESS.md) | What was built when, and why |
| [Changes](CHANGELOG.md) | What is new in each version |

## Commands

| | |
| --- | --- |
| `npm run dev` | Work on it |
| `npm run check` | Types, style, 453 tests |
| `npm run build` and `npm start` | The production version on this computer |
| `npm run test:e2e` | 68 tests in a real browser |
| `npm run load` | Many people at once, as a test |
| `docker compose up -d --build` | The production version on a server |

## Rights

All rights reserved. The packages it uses keep their own licences: MIT, BSD, ISC, BlueOak, the Unlicense, and the SIL Open
Font License for the fonts Besley and Instrument Sans.
