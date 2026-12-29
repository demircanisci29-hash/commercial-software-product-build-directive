# Product definition

## In one sentence

**Obelus checks every line of your suppliers' e-invoices against what you agreed, and follows each overcharge until the
credit note arrives.**

## The name

An *obelus* (÷) is the mark ancient scholars put in the margin beside a doubtful line of text. The same sign later
became the symbol for division. A doubtful line and a sum: that is the whole product.

A web search found no software company using the name. That is not a trademark search. Check EUIPO, WIPO and the
domain registries before launch (see the [release checklist](10-release-checklist.md)).

## Who it is for

| | Primary customer | Second customer |
| --- | --- | --- |
| Who | Owner or office manager of a company with 5 to 100 staff that buys goods every week: wholesale, trade, food, light manufacturing, retail | Bookkeeper or accountant with several such clients |
| Volume | 50 to 1,000 supplier invoices a month | 500 to 4,000 across clients |
| Today | Checks the total, sometimes the big lines, then pays | Books the invoice; price is "the client's business" |
| Wants | To know nobody is quietly charging more | A service to offer that pays for itself |
| Where | Belgium, Germany and France first, because e-invoicing is already required there | Same |

## The problem

A supplier agrees a price, then an invoice says something else. Sometimes it is an old price list, sometimes a new
surcharge, sometimes the same delivery billed twice. The amounts are small, so nobody notices, and nobody has time to
check forty lines against a spreadsheet. When someone does notice, the credit note is promised on the phone and
forgotten.

## What makes it different

1. **It reads the data, not a picture.** E-invoices already contain every number. Obelus never guesses a figure with
   OCR or AI. If the data is not in the file, it says so.
2. **Every mark shows its sum.** Billed price, agreed price, quantity, difference, and where each number came from. You
   can send it to the supplier as it is.
3. **It catches slow increases.** A supplier who adds 1% a month never crosses an alert threshold. Obelus compares with
   the last price you *accepted*, so small steps add up until they are marked.
4. **It finishes the job.** Marks become a claim, the claim becomes a letter in the supplier's language, and the claim
   stays open until a matching credit note arrives.

## Features

### Reading invoices

| Feature | Detail |
| --- | --- |
| E-invoice formats | UBL 2.1 invoices and credit notes (Peppol BIS, XRechnung, UBL-TR), UN/CEFACT CII (XRechnung, ZUGFeRD, Factur-X) and Italian FatturaPA |
| Hybrid PDFs | Finds the XML embedded in ZUGFeRD and Factur-X PDFs |
| Spreadsheets | Invoice lines from CSV or Excel for suppliers who do not send e-invoices yet |
| Bulk import | Many files at once, or a ZIP |
| Automatic import | A small folder watcher that uploads new files, and an API |

### Checks

| Mark | Question it answers |
| --- | --- |
| Above agreed price | Did they charge more than the price list says? |
| Quantity price missed | Did we order enough for the lower price and not get it? |
| Price increase | Did the price go up since we last accepted it, including in small steps? |
| Smaller pack, same price | Did the pack shrink while the price stayed? |
| Duplicate invoice | Have we been billed for this before? |
| Repeated line | Is the same line on the invoice twice? |
| Line does not add up | Does quantity times price equal the line total? |
| Total does not add up | Do the lines, charges and VAT equal the amount to pay? |
| New surcharge | Is there a fee we never agreed to? |
| Discount missing | Was our agreed discount applied? |
| Shorter payment term | Do we have fewer days to pay than agreed? |
| Bank account changed | Is this the account we have paid before? |
| Invalid IBAN | Can this account exist at all? |
| Addressed to someone else | Is this invoice really ours? |

### Getting the money back

| Feature | Detail |
| --- | --- |
| Claims | Group marks per supplier, with a running reference number |
| Letters | A PDF and plain text in eight languages, plus a reminder letter |
| Credit note matching | An incoming credit note is offered to the claim it belongs to |
| Recovered ledger | What was found, claimed and credited, per currency |

### Agreements

Import a price list from Excel or CSV, compare it with the previous one, and accept it from a chosen date. Or lock
today's prices from an invoice you are happy with. Payment days, discount and allowed surcharges are kept per supplier.

### Around it

Accounts with email verification, password reset, two-factor sign-in and complete deletion. Several companies per account. Four roles. An
activity log. Full export and full deletion. Billing through Stripe.

## Deliberately left out

| Left out | Why |
| --- | --- |
| Paying invoices | Regulated, crowded, and it would make us responsible for the money |
| OCR and AI reading | One wrong digit sent to a supplier destroys trust. Mandates are removing the need |
| Bookkeeping | Customers already have it. We sit in front of it |
| Currency conversion | Totals are shown per currency. A converted total would be a number nobody can check |
| Sending email to suppliers from our servers | Suppliers should hear from their customer. We prepare the text and the PDF |

## Business model

A monthly or yearly subscription based on **how many invoices are checked**. Every check, letter and user is in every
plan, because charging extra for finding a duplicate would make the product worse at its job.

| Plan | Price | Invoices per month | Companies |
| --- | --- | --- | --- |
| Free | €0 | 15, after the first 300 | 1 |
| Shop | €29 a month or €290 a year | 200 | 1 |
| Business | €79 a month or €790 a year | 1,000 | 3 |
| Practice | €199 a month or €1,990 a year | 4,000 | Unlimited |

**The first 300 invoices are free on every plan.** That is enough to look back over several months and see a real
number. It replaces a time-limited trial, which would run out before a busy owner found the time.

The reasoning, the alternatives we rejected and the unit economics are in [Pricing strategy](09-pricing-strategy.md).

## Main risks

| Risk | What we do about it |
| --- | --- |
| Too few errors to justify the price | The free audit shows the customer their own number first |
| Accounts-payable suites add the same checks | Stay independent of the accounting system, go deeper on recovery |
| False alarms | Every rule has a tolerance, a reason and one-click dismissal that is remembered |
| A supplier relationship suffers | Letters are factual and polite. The user always sends them personally |
| Holding sensitive purchase data | Collect little, encrypt secrets, export and delete on request ([Security](07-security.md)) |
