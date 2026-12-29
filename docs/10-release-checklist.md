# Release checklist

What has to happen before strangers can use and pay for Obelus. The software is finished and tested as described in the
[test results](12-test-results.md). Most of what is left needs a person, a signature or an account.

**Must** stops the launch. **Should** can follow in the first weeks.

## Name and brand

- [ ] **Must:** search for the name in trademark registers (EUIPO, WIPO, DPMA, BOIP, INPI), classes 9, 35 and 42. So far
      there was only a web search. If the name is taken, change it before anything else: it is in the website, the app, the
      emails, the letters' reference "OB-", the Stripe products and the logo.
- [ ] **Must:** register the domain, and use it for `DOMAIN`, `MAIL_FROM` and `SUPPORT_EMAIL`.
- [ ] Should: secure the name on the networks you want to use.

## Law

- [ ] **Must:** decide which company runs the service, and set `OPERATOR_NAME`, `OPERATOR_ADDRESS` and `OPERATOR_DETAILS`.
- [ ] **Must:** have a lawyer read [privacy](../apps/web/privacy.html) and [terms](../apps/web/terms.html). They are honest
      drafts in plain words, not legal advice. Check that the [legal notice](../apps/web/imprint.html) has all details your
      country asks for. `OPERATOR_DETAILS` takes the register number, VAT number and managing directors.
- [ ] **Must:** prepare a data processing agreement. Business customers in the EU need one (GDPR, Article 28), and you need
      one with the hosting company and the mail service.
- [ ] **Must:** write a record of processing activities, and decide how long backups and logs are kept.
- [ ] Should: ask about liability insurance. The product finds errors, but it can also miss one.
- [ ] Should: clear up VAT with a tax adviser: invoices, reverse charge, One Stop Shop.

## Language

- [ ] **Must:** have a native speaker read a finished letter in each language you offer. The letters in German, French, Dutch,
      Italian, Spanish, Polish and Turkish were not checked by native speakers. They go to your customers' suppliers.
- [ ] **Must:** have a native speaker use the app and read the website in each language you advertise. The dictionaries are in
      `packages/i18n/src/dictionaries`, one line per text. Languages you do not want to offer yet can be left out.
- [ ] Should: translate privacy, terms and legal notice after the lawyer has read them. They are in English today, also for
      visitors of the other pages.

## Server

- [ ] **Must:** go through [deployment](08-deployment.md) on the real server.
- [ ] **Must:** store `SECRET_KEY` and `.env` in a password manager.
- [ ] **Must:** nightly backup, a copy in another place, and one restore that you did yourself.
- [ ] **Must:** real mail, with SPF, DKIM and DMARC. Test sign-up, password and invitation with Gmail, Outlook and one other.
- [ ] **Must:** someone is told when `https://your-domain/healthz` stops answering.
- [ ] Should: automatic security updates for the operating system. Encrypted disk.

## Payments

- [ ] **Must:** check in [Stripe's list](https://stripe.com/global) that it opens accounts for companies in your country. For Turkey
      this could not be confirmed, other sources contradict each other. Without Stripe, another payment service has to be built
      in: everything about it is in `apps/server/src/billing`.
- [ ] **Must:** run `stripe-setup` with a **test** key and try everything in
      [step 4](08-deployment.md#payments): buy, switch, cancel, failed card (`4000 0000 0000 0341`), and see the plan change.
      Payments have only been tested with a stand-in for Stripe so far.
- [ ] **Must:** activate the Stripe account, repeat the setup with the live key, buy one plan with a real card, refund it.
- [ ] **Must:** check that the invoice Stripe sends has everything your tax adviser wants to see.

## Security

- [ ] **Must:** two-factor sign-in for your own accounts: server, domain, Stripe, mail, code.
- [ ] **Must:** run `npm audit` again on release day.
- [ ] Should: an independent penetration test before the first large customer.
- [ ] Should: publish an address for security reports, for example in `/.well-known/security.txt`.

## Proof that it is worth it

- [ ] **Must:** test with real invoices from at least three companies, with their permission. The software was tested with 422
      official sample invoices and with made-up data, not with the purchases of a real company.
- [ ] **Must**, before you sell in Turkey: read e-Fatura files from at least five different programs, and ask an accountant how
      your customers document a price difference. The reader follows the official structure, but was only tested with files that
      were written for the tests.
- [ ] **Must:** run the 15 free audits from the [market research](01-market-research.md#what-we-still-need-to-prove). They
      decide whether the price is right and whether there is a product at all.
- [ ] Should: ask the first users for one sentence you may quote. There are no invented quotes on the website, and there
      should never be.

## On release day

- [ ] `npm run check`, `npm run build` and `npm run test:e2e` pass.
- [ ] Deploy. Sign up with a new address, import an invoice, send a claim to yourself.
- [ ] Open the website on a phone and on a computer you have not used before.
- [ ] Make a backup.
- [ ] Watch the log for the first day: `docker compose logs -f obelus`.

## In the first weeks

Look at every import that failed (`import_files` in the database). Each one is a format somebody really uses. Answer every
message on the same day. Write down each question that comes twice, and answer it in the app.
