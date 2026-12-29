# Features

What Obelus does, page by page, with the exact rules behind every check.

- [Getting started](#getting-started)
- [Importing invoices](#importing-invoices)
- [The checks](#the-checks)
- [Deciding on marks](#deciding-on-marks)
- [Claims and letters](#claims-and-letters)
- [Suppliers and agreements](#suppliers-and-agreements)
- [Settings](#settings)
- [Languages](#languages)
- [Folder watcher](#folder-watcher)
- [For other programs](#for-other-programs)

## Getting started

1. Create an account. Nothing else is needed, no card and no confirmation before you can start.
2. Choose between your own invoices and the **sample company**: a small bakery with six suppliers and a year of made-up
   invoices. It does not use up free checks, and you can delete it any time.
3. Drop in the e-invoices of the last months. The more history there is, the more Obelus can compare.
4. Open **Marks** and decide. Import a price list for the suppliers where you have one.

## Importing invoices

| Format | Where it comes from | Notes |
| --- | --- | --- |
| UBL 2.1 | Peppol (all of Europe), XRechnung, most bookkeeping exports | Invoices and credit notes |
| UBL-TR | Turkish e-Fatura and e-Arşiv | See [Turkish invoices](#turkish-invoices) |
| CII | XRechnung | |
| ZUGFeRD, Factur-X | PDF invoices from German and French suppliers | The data inside the PDF is read. Versions 1 and 2, all profiles that contain data |
| FatturaPA | Italy, also signed `.p7m` files | One file can hold several invoices |
| ZIP | Exports from bookkeeping programs | Up to 5,000 files |
| Excel, CSV | Anything else | One row per invoice line. You say what each column holds |

- A file can be up to 25 MB.
- The same invoice twice, for example as XML and as PDF, is stored once.
- When a program exports a picture next to the data, such as `123.pdf` next to `123.xml`, the picture is left out and the result
  says so.
- PDF files without data inside, and scans, are refused with an explanation. Obelus never guesses a number.
- Old Excel files (`.xls`), OpenDocument tables and workbooks with a password are refused with a hint how to convert them.
- Credit notes are free. They do not count towards the monthly invoices.

### Turkish invoices

- **Your own return invoice counts as the credit note.** In Turkey, the buyer writes the invoice for a return (iade), not the
  supplier. Import yours, and Obelus offers it to the claim it belongs to. It recognises your company by the tax number in the
  settings, with or without "TR".
- An invoice for a price difference (fiyat farkı) that you write as an ordinary sale looks like any other sale. Enter that refund
  in the claim by hand.
- VAT that you withhold and pay to the state yourself (tevkifat) is shown between the VAT and the amount to pay.
- Programs show discounts in different places: before the total, after it, or twice. All of them are understood, as long as the
  sums prove which one it is.
- Other taxes on goods (ÖTV), in percent or per piece, are not mistaken for an error.
- The number of a person (TCKN) is not shown with the supplier and not printed in letters.

## The checks

Each check produces a **mark** with the sum that proves it. There are three kinds:

- **To claim:** the invoice contradicts an agreement or its own arithmetic. Money can be asked back.
- **To ask:** something changed. Worth a question.
- **Alert:** nothing to do with the price. Stop before you pay.

The limits in the table are the defaults. The first three can be changed under Settings, Checks.

| Check | Kind | Exactly when |
| --- | --- | --- |
| Above agreed price | Claim | The price after line discounts is more than **0.5%** above the price that was valid on the invoice date. Units are converted (100 pieces, tonnes, litres) |
| Quantity price missed | Claim | The quantity reached a lower price step, but the higher step was billed |
| Discount missing | Claim | Less discount than the supplier's terms say. A difference of up to 2% of the discount is rounding |
| Line does not add up | Claim | Quantity times price, less discounts, is below the line total by more than rounding explains |
| Total does not add up | Claim | Lines, charges and VAT are below the amount to pay by more than rounding explains |
| Billed twice | Claim | Same products, quantities and amounts under another number, and the same delivery, the same order within 10 days, or issued within a day |
| Billed twice, less certain | Ask | The same, within 10 days, without a common delivery or order. Or one number used for two different invoices in one year |
| Repeated line | Ask | The same product, quantity, amount and delivery on one invoice twice. Not on phone bills and long lists, where many lines repeat |
| Price increase | Ask | Without an agreed price: **2%** or more above the last price you *accepted*. Small steps add up until they reach the limit |
| Smaller pack | Ask | The name shows less content (5 l, now 4.5 l) and the price did not fall with it |
| New surcharge | Ask | A fee that was not on at least two earlier invoices, or one that grew. A **claim** when it is above the limit you agreed to |
| Shorter payment term | Ask | Fewer days than agreed. Without an agreement: at least 3 days fewer than on three of the last five invoices |
| Bank account changed | Alert | An account that this supplier has not used on earlier invoices |
| Invalid IBAN | Alert | The check digits are wrong |
| Addressed to someone else | Alert | The invoice names another VAT number than yours |

Marks about money that are worth less than **€1** are ignored.

What keeps false alarms away: prices that are rounded on the invoice, daily and weekly deliveries that look the same,
products with one catch-all code, fuel that appears several times at different prices, taxes without a field of their own,
and suppliers that print a price basis their own totals ignore. Most of these came up in the official sample files.

## Deciding on marks

| Decision | What happens |
| --- | --- |
| Add to claim | The mark goes into a letter to the supplier |
| Hold the old price | The last accepted price becomes the agreed price. All later invoices above it turn into claims |
| Accept the new price | The next increase is measured from here |
| Market price | For fuel or fresh fruit. Increases of this product are no longer marked |
| Allow this surcharge | With a limit per invoice or a share of the goods, if you like |
| I called them, the account is right | The account is confirmed, with your name and the date |
| Let it stand, dismiss | The mark leaves the list and does not come back. A reason can be noted, and it can be opened again |

When the same problem is on several invoices, one decision is enough for all of them. In the list, several marks can be
chosen at once.

**Keyboard:** <kbd>J</kbd> and <kbd>K</kbd> move, <kbd>C</kbd> claims, <kbd>S</kbd> lets the mark stand, <kbd>O</kbd>
opens the invoice.

On the invoice page, the invoice is shown as paper, with the wrong number crossed out and the right one next to it.

## Claims and letters

1. Marks you add go into a draft, one per supplier and currency. It gets a running number such as OB-0003.
2. The letter is written for you in **English, German, French, Dutch, Italian, Spanish, Polish or Turkish**. You can
   change the language and the date to answer by, and add your own words.
3. Send it from your own mailbox: as a PDF, as copied text, or straight into your mail program. Then say that you did.
4. When a credit note arrives with a later import, Obelus offers it to the claim it belongs to. Credits that came another
   way can be entered by hand.
5. If nothing comes by the date, the claim appears at the top of the overview and the letter turns into a reminder.
6. A claim ends as settled or withdrawn. Both can be opened again.

## Suppliers and agreements

Suppliers appear by themselves with their first invoice. For each one you see what the same basket of goods costs
compared with the first invoice, every product with its price history, and what was claimed and recovered.

**Agreement:**

- **Price list** from Excel or CSV. Columns are recognised in eight languages and can be corrected. A new list is
  compared with the old one before you agree. It can replace everything or only change some prices.
- **Single prices** by hand, with quantity steps.
- **From an invoice:** "Agree to these prices" on an invoice you are happy with.
- **Terms:** days to pay, a fixed discount, allowed surcharges, email and language for letters.
- **Bank accounts** seen on invoices, and who confirmed them.

Every change is applied to all invoices from its date on, also earlier ones.

Two entries for the same supplier can be joined under More actions.

## Settings

| Section | What is there |
| --- | --- |
| Company | Name, country, currency, VAT number, weekly summary by email |
| Checks | The three limits, and a switch for every check |
| Team | Invite people as admin, reviewer or viewer. No limit on any plan |
| Plan | Usage, plans, and Stripe's page for payment and invoices |
| Automatic import | Access keys and the folder watcher |
| Activity | Who did what |
| Your data | Download everything as tables and original files. Delete the company |

| May | Owner | Admin | Reviewer | Viewer |
| --- | --- | --- | --- | --- |
| Look at everything | Yes | Yes | Yes | Yes |
| Import, decide, claim, agree on prices | Yes | Yes | Yes | |
| Settings, team, keys, export, delete invoices and suppliers | Yes | Yes | | |
| Delete the company | Yes | | | |

The plan belongs to the person who created the company. Only they can change it.

**Your account** has the name for letters, the email address, the password, two-factor sign-in with recovery codes, the
list of signed-in devices, and account deletion.

**Emails:** confirm the address, choose a new password, changes to the account, invitations, a changed bank account (right
away) and a weekly summary (on Mondays, only when something new was found, can be switched off).

## Languages

The app, the website, emails, error messages and downloaded tables come in **English, German, French, Dutch and Turkish**.
[Letters to suppliers](#claims-and-letters) also come in Italian, Spanish and Polish, and each supplier keeps their own language.

- **On the website**, visitors arrive on the page in the language of their browser. The menu at the top leads to the others.
- **In the app**, the language of the browser is used until someone chooses another one, below the sign-in form or under
  **Your account**. The choice belongs to the person, not to the company: two colleagues can work in two languages, and each
  gets emails in their own.
- **Numbers** are shown and typed the local way: 1.234,50 € in German, €1,234.50 in English. A single point or comma is taken
  as the decimal one, except where the language separates thousands with it.
- **What is written once stays as it is:** names of price lists, notes and the reasons why a file was not read keep the language
  of the person who caused them.
- **Other programs** get answers in the language of the person who made the access key, or in the one they ask for with the
  header `Accept-Language`.

Privacy, terms and legal notice are in English.

## Folder watcher

A small program that sends every new invoice in a folder to Obelus. Download it under Settings, Automatic import. It needs
[Node.js](https://nodejs.org) 22 or newer.

```
node obelus-courier.mjs --server https://obelus.example.com --folder "C:\Invoices"
```

- It asks for an access key once and remembers it.
- It looks in all folders inside, waits until a file is completely written, and sends each file once.
- Files are only read. They are never changed, moved or deleted.
- When Obelus cannot be reached, it tries again by itself. When the plan is used up, it waits.
- `--once` sends what is there and stops. `--forget-key` forgets the key. `--help` explains everything.

**Start it with Windows:** press <kbd>Win</kbd>+<kbd>R</kbd>, type `shell:startup`, and create a shortcut there with the
command above. Run it by hand once first, so that it knows the key.

## For other programs

Create an access key under Settings, Automatic import, and send it with every request:

```
Authorization: Bearer obk_...
```

| Request | Answer |
| --- | --- |
| `GET /api/v1/company` | Name and usage |
| `POST /api/v1/invoices` | Form upload with one or more `files`. Says for each file: `imported`, `duplicate`, `failed` or `limit` |
| `GET /api/v1/marks?status=open&limit=100&after=...` | Marks with title, explanation and amount. `status` can be `open`, `stands` or `claimed` |
| `GET /api/v1/claims` | Claims with status, amount and what was credited |

```
curl -H "Authorization: Bearer obk_..." -F "files=@invoice.xml" https://obelus.example.com/api/v1/invoices
```

A key can import invoices and read marks and claims of one company. It cannot change prices, decide on marks or see other
companies. The limit is 240 uploads and 900 other requests a minute.

## What Obelus does not do

- Read scans, photos or PDF files without data inside
- Pay invoices or see your bank account
- Write to suppliers in your name
- Convert currencies. Amounts are shown per currency
- Bookkeeping. There is no connection to bookkeeping programs yet, only files, the folder watcher and the API
- Speak more than five languages. Letters come in three more: Italian, Spanish and Polish
