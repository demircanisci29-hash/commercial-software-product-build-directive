# Test results

Version 1.1.0, 29 December 2026. Linux, Node.js 22.24. Everything here can be repeated with the command in the first column.

## Summary

| Command | What | Result |
| --- | --- | --- |
| `npm run typecheck` | Types of all parts | No errors |
| `npm run lint` | Style and common mistakes, including accessibility rules for the code | No findings |
| `npm test` | Unit and server tests | **453 of 453 passed**, 7 seconds |
| `npm run test:e2e` | Browser tests against the production build, in Chromium | **68 of 68 passed**, two to three minutes |
| `E2E_BROWSER=firefox npm run test:e2e` | The same in Firefox, without the 20 that only read texts | **48 of 48 passed** |
| `E2E_BROWSER=webkit npm run test:e2e` | The same in WebKit, the engine of Safari | **48 of 48 passed** |
| `npm run corpus` | Official e-invoices from four public test suites | **422 invoices with 27,977 lines read, no crashes** |
| `npm audit` | Known vulnerabilities in packages | None |
| `npm run measure` | Speed with 4,000 invoices | See [architecture](03-architecture.md#speed-and-size) |
| `npm run load` | 100 and 300 people at the same time | No request failed. See [architecture](03-architecture.md#speed-and-size) |
| `docker compose up` | The complete deployment, with HTTPS and backup. Data from version 1.0.0 opened with this one: same marks, same sums, still signed in | Works |

## What the tests cover

| Part | Tests | Examples |
| --- | --- | --- |
| Engine | 258 | All formats against official files, Turkish invoices, every check with and without rounding, letters in eight languages, broken and hostile files |
| Languages | 45 | Every text has a translation in all four dictionaries, with the same placeholders. Numbers, plurals, forms |
| Server | 135 | Every role, every address with another company's account, links that work once, payments, imports, backup and restore, 25 requests in five languages at once |
| Folder watcher | 15 | Half-written files, no connection, plan used up, deleted key, restart |
| Browser | 68 | See below |

### In the browser

| Area | What was done like a person would do it |
| --- | --- |
| The whole job | Import five files of every kind, agree on a price list, find the overcharge, claim it, write the letter in German, download the PDF, send it, import the credit note, count it, see the money as recovered |
| Accounts | Sign up with mistakes, confirm, sign in, forget the password, change name, address and password, two devices, delete everything |
| Two-factor sign-in | The QR code was read from the screen with a decoder, as a phone does. Used and wrong codes, recovery codes |
| Marks | Every decision, several at once, only with the keyboard |
| Claims | Draft, discard, sent, credit by hand, close, withdraw, open again, own words |
| Suppliers | Price lists with wrong columns, quantity prices, terms, surcharges, joining, deleting |
| Team | Invite, withdraw, viewer sees no buttons, change of role, leave, remove, wrong person opens the link |
| Payments | Choose, pay, switch and cancel, with a stand-in for Stripe |
| Folder watcher | Downloaded from the app and run against the server |
| Hostile invoice | Program code in every text field stays text in the app, the letter, the mail link and file names |
| Phone | Every page without scrolling sideways, all decisions |
| Languages | Choose one before signing up, take it along to another browser, type amounts like 1.250,5, arrive on the website in the language of the browser |
| Every text | In German, French, Dutch and Turkish: open every page, press every button, read everything. English that was left, broken placeholders and anything too wide for a phone are failures |
| A company in Turkey | From the sign-up in Turkish to a claim that its own return invoice settles |
| Without JavaScript | The website can still be read |
| When things fail | No connection, unknown pages, someone else's company |

**Every control.** The tests note each button, link and field they see and each one they use. Of 468 different ones, 423 were
used in the English tests. The other 45 are mostly the same language menu on further pages, which has tests of its own. The rest
are second labels of controls that were used (such as "Copied" for "Copy"), links to official sources, and "Close" and "Cancel"
in dialogs whose other buttons were used.

**Accessibility.** 36 pages and states, six of them in German, were checked with axe against WCAG 2.2 A and AA and its best
practices: no findings. The tests also use the keyboard, and the first stop is a link that skips the menu. A person with a
screen reader has not tried it yet.

**Speed of the website** (Lighthouse, production build):

| Page | Performance | Accessibility | Best practices | Search engines |
| --- | --- | --- | --- | --- |
| Website, computer | 100 | 100 | 100 | 100 |
| Website, simulated slow phone | 99 to 100 | 100 | 100 | 100 |
| Website in Turkish, simulated slow phone | 95 to 98 | 100 | 100 | 100 |

### Windows

There was no Windows computer at hand. The next best thing is the Windows version of Node.js in Wine 9, a program that imitates
Windows on Linux. File names, folders and paths behave like on Windows there, and SQLite and the build tools use their
Windows files. Tried on 29 December 2026, with Node.js 22.24 for Windows:

| What | Result |
| --- | --- |
| Build, types, style, `npm run dev`, `npm run samples`, `npm run texts` | Work. The dictionaries are the same as on Linux |
| Unit and server tests | 453 of 453 passed. For 13 of them, requests went through another part of Node.js, because its `fetch` cannot connect in Wine |
| 53 browser tests against the server on Windows | All passed, one of them not at the first try. It passed 26 times afterwards, and what went wrong the first time is not known |

Wine cannot show how a real installation feels: `npm install` itself, the speed, virus scanners that lock files, and the
folder links that npm makes were not tried.

## Bugs the tests brought to light

All of them are fixed and have a test now.

| Found by | Problem |
| --- | --- |
| Browser | After deleting a company, an error page appeared instead of the next company |
| Browser | An old Excel file led to "Something went wrong on our side" instead of an explanation |
| Browser | Words typed into a letter just before leaving the page looked lost, and typing again would have overwritten them |
| Reading the code | Signing out without a connection looked as if it had worked |
| Reading the code | Someone could delete the last company while the paid plan went on, with no page left to cancel it |
| Production build | Unknown API addresses answered with a web page instead of an error for programs |
| Measuring | A search kept the server busy for 0.24 seconds with 4,000 invoices. Now 0.012 |
| Measuring | A ZIP with 600 invoices made everyone else wait for a second. Now 0.1 |
| Container | A new installation tried to compile SQLite, which fails without Python and a C++ compiler |
| Many people at once | While 100 people signed in, a file of the website took 5.2 seconds. Now 0.02 |
| Turkish invoices | Discounts shown before the total or twice, and taxes per piece, looked like mistakes of the supplier |
| Translating | In spreadsheets, "ml" was read as metres and "dozen" as a box |
| Translating | A form filled in "1.234" for a price, which means a thousand and more in German |
| Reading the code | The container could not be built any more after the languages got a package of their own |
| Reading the code, for Windows | A build on Windows would have left all other languages out of the app without a word, and `npm run texts` did not start there |
| Official files | Several false alarms: price bases that totals ignore, catch-all codes, taxes without a field of their own |

## The official files

422 invoices from [XRechnung](https://github.com/itplr-kosit/xrechnung-testsuite),
[EN 16931](https://github.com/ConnectingEurope/eInvoicing-EN16931),
[Peppol BIS](https://github.com/OpenPEPPOL/peppol-bis-invoice-3) and [ZUGFeRD](https://github.com/ZUGFeRD/corpus) (which also
has FatturaPA) were read. Obelus finds wrong arithmetic in 9 of them, and all 9 are really wrong: some on purpose, some by
mistake of their authors.

12 files were refused with an explanation: 2 are PDF files without data, 6 have no invoice number or no currency, 2 follow an
old draft of the format, and 2 are broken XML, which another parser confirmed.

## What was not tested

| What | Why it matters |
| --- | --- |
| **Real invoices of a real company** | Official samples are cleaner than real life. Do this first |
| **A real Stripe account** | The stand-in follows Stripe's documentation, but only the real test mode proves it |
| **Real e-Fatura files** | The reader follows the official Turkish structure, but the files in the tests were written for them. Programs have their own habits |
| **A real Windows computer, and macOS** | See [Windows](#windows) for what was tried instead |
| **Safari itself** | WebKit on Linux is the same engine, not the same program. Phones were imitated, not held in a hand |
| **Real mail** | Messages were read as files. Delivery depends on your mail service |
| **Texts by native speakers** | The app, the website and the letters were translated with care, not checked by people who speak the language every day |
| **An independent security test** | The review was done by the developer |
