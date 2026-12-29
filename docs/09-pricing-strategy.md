# Pricing strategy

**Verified**, **Reported** and **Assumption** mean the same as in the [market research](01-market-research.md). Costs were
looked up on 28 December 2026. Check them again before you rely on them.

## The decision

A subscription, paid by the month or the year, sized by **how many invoices are checked**. Everything else is in every plan.

| Plan | For | Month | Year | Invoices a month | Companies | Price per invoice |
| --- | --- | --- | --- | --- | --- | --- |
| Free | A first look, or a handful of suppliers | €0 | €0 | 15 | 1 | |
| Shop | One company with regular deliveries | €29 | €290 | 200 | 1 | €0.15 |
| Business | Many suppliers, several people checking | €79 | €790 | 1,000 | 3 | €0.08 |
| Practice | Bookkeepers with many clients | €199 | €1,990 | 4,000 | Unlimited | €0.05 |

- The **first 300 invoices are free** for everyone, once.
- A year costs ten months.
- Credit notes are free, because they are good news.
- Prices are without VAT.

## Why sized by invoices

It grows with the value: more invoices, more errors to find. Customers know the number, and it is easy to check.

It also keeps the product honest. Extra charges for users would stop people from inviting the one colleague who knows the
prices. Extra charges for checks would mean that someone on the small plan pays an invoice twice although we saw it.

## What we looked at and did not choose

| Model | For it | Against it | Decision |
| --- | --- | --- | --- |
| **Free trial for 14 days** | Creates urgency, simple | A busy owner needs a month to collect invoices. The clock would run out before the first result | No. 300 free invoices instead |
| **Free plan** | Brings people in, costs almost nothing here | Some will never pay | Yes, small: 15 a month |
| **Monthly subscription** | Easy to start and to leave | More payment fees | Yes |
| **Yearly subscription** | Fewer cancellations, money upfront | A bigger step | Yes, two months free |
| **Share of the money recovered** | No risk for the customer, sounds irresistible | Needs proof of every credit, invites disputes, and rewards aggressive claims. Suppliers would feel it | No |
| **Lifetime licence** | Quick money at launch | Formats and laws change every year. One payment cannot carry that for ever | No |
| **Licence for own servers** | Fits companies that cannot use a cloud service | Support for many setups | Later, by the year, when someone asks |
| **Per user** | Common | Punishes good use | No |
| **Business plan by quote** | Room for large deals | Small teams do not wait for a sales call | Practice has a public price. Talk above 4,000 invoices |

## Is it worth it for the customer?

One supplier error of €25 a month pays for Shop. The published error rates come from US food service and from sellers of
similar software (see [market research](01-market-research.md#why-the-problem-is-real)), so we do not promise a number.
Instead the first 300 invoices show each customer their own.

| Purchases a year | 0.1% too much | 0.35% too much | Business for a year |
| --- | --- | --- | --- |
| €200,000 | €200 | €700 | €790 |
| €500,000 | €500 | €1,750 | €790 |
| €2,000,000 | €2,000 | €7,000 | €790 |

0.35% is what Xelix estimates companies lose to duplicate payments and missing credit notes (**Reported**). 0.1% is a
cautious guess (**Assumption**). The table shows that Shop fits a company with €200,000 of purchases better than Business.

## Compared with others

| Product | Published price | Who it is for |
| --- | --- | --- |
| Candis | From €389 a month | German mid-sized companies |
| Glean | $95 or $295 a month, sources disagree | US companies |
| CheckIT | From about $925 a month | Contractors |
| OpenEnvoy | From $599 per user a month | Large companies |
| MarginWatch | From $15 a month | Online shops |

Sources are in the [market research](01-market-research.md#competition). Obelus sits between the tools for shops and the
suites for large companies.

## What a customer costs us

**Payment fees**, with 20% VAT on top of the price, for a normal European card: 1.5% + €0.25
([Stripe](https://stripe.com/en-be/payments/pricing), **Reported**) and 0.7% for subscriptions
([Stripe Billing](https://stripe.com/de-si/pricing), **Reported**; some country pages show other numbers).

| Plan | Fee by the month | Share | Fee by the year | Share |
| --- | --- | --- | --- | --- |
| Shop | €1.02 | 3.5% | €7.91 | 2.7% |
| Business | €2.34 | 3.0% | €21.11 | 2.7% |
| Practice | €5.50 | 2.8% | €52.79 | 2.7% |

**Running it:** about €30 a month in total (**Assumption**): a server for €9, storage for backups, a mail service and the
domain. One server is enough for hundreds of customers (see [measurements](03-architecture.md#speed-and-size)). Two Shop
customers pay for it.

**Support** is the real cost. At 20 minutes a month per customer and €40 an hour, it is €13 (**Assumption**). Shop has
little room for that, so everything a customer needs has to be in the app.

**An example, not a forecast:** 60 Shop, 30 Business and 10 Practice customers who pay by the month bring €6,100 a month.

## Stripe or a merchant of record

A merchant of record such as Paddle sells in its own name and takes care of VAT everywhere, for about 5% + 50 cents
(**Reported**, [Paddle](https://paddle.com/compare/stripe), a competitor of Stripe). For Shop by the month, that is €1.95
instead of €1.02.

We chose **Stripe**: the first customers are businesses with a VAT number in a few EU countries, where the rules are
manageable. Change the decision when you sell to many countries or do not want to deal with VAT. The code for payments is in
one place, `apps/server/src/billing`.

## How to find out if the prices are right

1. Run 15 free audits (see [what we still need to prove](01-market-research.md#what-we-still-need-to-prove)). Write down
   what was found per 100 invoices and per €1,000 of purchases.
2. Ask each of them to pay the normal price. A "yes" with a card is worth more than ten compliments.
3. After 20 customers, look at how many invoices they really import. If most Shop customers stay below 60, the step
   between Free and Shop is too large.
4. Change prices for new customers only. `stripe-setup` creates new prices and leaves subscribers on the old ones.

**Watch these numbers:** share of sign-ups that import 50 invoices, share of those who send a claim, share who pay, and how
many stay after three months.
