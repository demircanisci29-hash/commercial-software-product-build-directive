# Architecture

## The short version

One Node.js process with a SQLite database serves the website, the app and the API. The checks live in a separate,
pure library that runs in the server and in the browser. There is nothing else to operate.

```
Browser ──► Caddy (HTTPS) ──► Obelus server ──► SQLite file
                                   │       └──► folder with the original files
Folder watcher ──► /api/v1 ────────┤
Stripe ──► signed messages ────────┤
                                   └──► mail server
```

## The parts

| Folder | What it is | Depends on |
| --- | --- | --- |
| `packages/i18n` | The languages: dictionaries, plurals, numbers as people write them | Nothing |
| `packages/engine` | Reads invoices and price lists, runs the checks, writes explanations and letters. No network, no database, no clock | Languages, three small libraries |
| `packages/shared` | Types of the API, plans, roles, countries | Engine types |
| `packages/samples` | Writes made-up e-invoices for the sample company, the website and the tests | Engine |
| `apps/server` | Accounts, companies, imports, claims, billing, mail, API | Engine, shared, samples |
| `apps/web` | The app (React) and the website (HTML with live examples) | Engine, shared, samples |
| `apps/courier` | The folder watcher, one downloadable file | Types only |
| `e2e` | Browser tests against the production build | All of them |

Dependencies only point upwards in this table. The engine knows nothing about users or databases, which is why the
website can run the real checks on a visitor's own file without sending it anywhere.

## Decisions

| Decision | Why | What we gave up |
| --- | --- | --- |
| **SQLite** instead of PostgreSQL | Runs on an 8 GB laptop with nothing to install. Backups are a file copy. Reads take microseconds because there is no network | One server only. See [Growing](#growing) |
| **One process**, no queue or cache servers | Less to run, less to pay, less to break | A very long check delays others (measured below) |
| **TypeScript everywhere**, run without a build step during development | The browser and the server share the engine and all API types. Node.js runs the files directly | Needs Node.js 22.18 or newer |
| **Checks are a pure function**: all invoices of a supplier in, all marks out | The result does not depend on the order of imports. Changing a price list simply checks everything again | More computing than an incremental design |
| **Exact decimal numbers** in the engine, whole ten-thousandths in the database | 0.1 + 0.2 must be 0.3 when it ends up in a letter | A little speed |
| **No OCR and no AI** | One wrong digit in a claim costs more trust than ten found errors earn | Paper and picture PDFs cannot be read |
| **Letters are sent by the user** | A supplier should hear from their customer. It also keeps us out of spam filters and out of the relationship | One more click |
| **Originals stored as files**, named by their SHA-256 hash | Duplicates are found without reading them. The database stays small | Two things to back up. The backup command takes both |
| **The English text is the key** of its translation, always as a whole sentence | The source can be read, nobody has to invent names for texts, and a test finds every text without a translation | Changing an English text touches four dictionaries |
| **The landing page is translated when it is built**, one address per language | Search engines and people without JavaScript get finished pages | The build takes a second longer |
| **Hand-written CSS** with design tokens | The look belongs to the product, and the app loads 9 KB of CSS | No ready-made components |

## How an invoice travels

1. **Upload.** The browser sends files in groups of up to ten. Archives are unpacked in portions of 32 MB.
2. **Read.** The engine recognises the format by content, not by file name, and turns it into one common model.
   Whatever it cannot read is refused with a sentence that says why.
3. **Match.** The supplier is found by VAT number, register number, tax number or Peppol address, in this order. A name
   only counts when no number contradicts it.
4. **Store.** Invoice, original file and search words are saved in one transaction. The same file or the same invoice is
   not stored twice.
5. **Check.** The supplier gets a time stamp that asks for an audit. When no new invoice came for a third of a second,
   all invoices of this supplier are checked again, oldest first.
6. **Keep decisions.** Every mark has a key made of invoice, rule and line. What people decided stays as it is. Open
   marks are updated, and open marks that no longer apply disappear.
7. **Show.** The app asks for the company every 0.7 seconds while an audit runs, then reloads everything once.

The time stamp lives in the database, so an audit that was interrupted by a restart is picked up again.

## Database

Money is stored as whole ten-thousandths in columns ending in `_e4`. Unit prices and quantities are text, because they
can have more decimals. Dates of documents are ISO days, moments are ISO time stamps in UTC. All tables are `STRICT`.

| Group | Tables |
| --- | --- |
| People | `users`, `sessions`, `email_tokens`, `recovery_codes`, `throttle` |
| Companies | `billing_accounts`, `usage`, `stripe_events`, `workspaces`, `memberships`, `invites`, `api_tokens` |
| Suppliers | `suppliers`, `supplier_identities`, `supplier_accounts`, `price_lists`, `agreed_prices`, `allowed_charges`, `floating_items` |
| Invoices | `imports`, `import_files`, `documents`, `invoices`, `invoice_words`, `items` |
| Results | `marks`, `claims`, `claim_credits`, `activity` |

A company is called `workspace` in the code. Every table with customer data leads back to one, and deleting the company
deletes everything below it.

**Migrations** are numbered SQL files in `apps/server/migrations`. They run by themselves when the server starts, each
in its own transaction. A file that already ran must not be changed: the server compares its checksum and refuses to
start. A database that is newer than the program is refused as well.

## API

All answers are JSON. Errors look like this, and the message can be shown to a person as it is:

```json
{ "error": { "code": "invalid", "message": "Use at most 80 characters.", "fields": { "name": "Use at most 80 characters." } } }
```

| Address | Who | What |
| --- | --- | --- |
| `/api/auth/*` | Browser | Sign-up, sign-in, second step, password, email address, devices, invitations, account deletion |
| `/api/workspaces`, `/api/w/:id/*` | Browser, signed in | Everything about a company. Access and role are checked in one place |
| `/api/v1/*` | Programs with an access key | `GET company`, `POST invoices`, `GET marks`, `GET claims`. See [features](04-features.md#for-other-programs) |
| `/api/webhooks/stripe` | Stripe | Signed messages about subscriptions |
| `/api/info`, `/api/courier`, `/healthz` | Anyone | Public settings, the folder watcher, a sign of life |

## Speed and size

Measured with `npm run measure` on one core of a 2.1 GHz server: 4,000 invoices with 100,000 lines from 40 suppliers,
which is one month of the largest plan.

| What | Result |
| --- | --- |
| Import | 292 invoices per second |
| Check everything again | 4.0 seconds for all 4,000 |
| Overview, marks, suppliers, one supplier | 3 to 12 ms |
| Search in all lines | 14 ms |
| Database | 49 MB |
| Memory of the server | 75 MB idle in Docker |

**Many people at once**, measured with `npm run load` on the same server with 4 cores. Everyone opens a page every two seconds:

| What | 100 people | 300 people |
| --- | --- | --- |
| Requests per second | 95 | 282 |
| Answer: middle, 99 of 100, slowest | 3 ms, 10 ms, 13 ms | 3 ms, 13 ms, 25 ms |
| The same while 5 of them import without a break | 11 ms, 0.5 s, 0.6 s | 14 ms, 45 ms, 56 ms |
| Invoices imported meanwhile | 6,550 in 18 seconds | 3,550 in 13 seconds |
| Refused or failed | none | none |
| Everyone signs in at the same moment | 7.7 seconds until the last one is in | 23 seconds |
| A file of the website during that, at worst | 14 ms | 22 ms |
| Memory of the server, at most | 284 MB | 306 MB |

- The half second in the first column comes from suppliers that had grown to 1,300 invoices, see the limits below. In the second
  one, they had 700.
- A password check takes a fifth of a second of a whole core, which is what makes stolen passwords hard to guess. So a crowd at
  the door has to queue. One thread always stays free, so nobody else waits.

The first page of the app needs 158 KB of JavaScript, 10 KB of CSS and 67 KB of fonts, all compressed. Another language than
English adds 20 KB, and Turkish letters need 29 KB more of fonts. Every further page adds 4 to 12 KB.
The landing page scores 99 to 100 for performance on a simulated slow phone (95 to 98 in Turkish) and 100 on a computer. See [test results](12-test-results.md).

### Known limits

- **One supplier is checked in one go.** That takes about 1 ms per invoice with 25 lines. A supplier with 1,000
  invoices keeps the server busy for about 0.6 seconds after each import, and other users wait that long. The way out is
  to move `auditSupplier` into a worker thread. It is a pure function, so this needs no redesign.
- **One server.** SQLite allows one writer, and the original files are on the local disk.

### Growing

A single small server is enough for hundreds of companies. Beyond that, in this order:

1. A larger server. Nothing changes.
2. Audits in worker threads.
3. PostgreSQL and object storage. All SQL is in the service classes of `apps/server/src`, and the files are behind the
   small interface in `invoices/files.ts`.

## Front end

The app is React with [wouter](https://github.com/molefrog/wouter) for addresses and TanStack Query for data. All data of
a company is refreshed together after a change, which is simple and fast enough. Pages are loaded when they are opened.

The website is plain HTML that works without JavaScript. The three examples are React components that share code with the
app: the invoice, the chart and the letter are the same ones customers see after signing up.

Colours, type and components are described in the [brand guide](11-brand.md).
