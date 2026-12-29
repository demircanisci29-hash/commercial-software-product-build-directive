# Brand guide

## The idea

An **obelus** (÷) is the mark that scholars of antiquity put in the margin next to a line they doubted. Later it became the
sign for division. A doubtful line and a sum: that is what the product does.

The look comes from the same world: an account book with a dark green cover, invoices on paper, a yellow highlighter for
the doubtful line, and a red pen for the correction. Everything on screen has one of these four jobs.

**In one sentence:** Every supplier invoice, checked line by line.

## Logo

| File | Use |
| --- | --- |
| [`mark.svg`](../brand/mark.svg) | The sign alone: app icon, favicon, avatars |
| [`logo-on-dark.svg`](../brand/logo-on-dark.svg) | Sign and name on dark surfaces. The normal case |
| [`logo-on-light.svg`](../brand/logo-on-light.svg) | Sign and name on white or paper |
| [`mark-one-colour.svg`](../brand/mark-one-colour.svg) | One colour, for stamps, engraving and black-and-white print |

The name is drawn as outlines, so no font is needed. Leave space around the logo that is at least as wide as one dot of the
sign. The smallest size is 16 pixels for the sign and 80 pixels for the logo.

Do not turn, stretch or outline it, and do not put it on photos. The sign is always dark on yellow, except in the version
with one colour.

`node brand/render.mjs` draws the app icons and the picture for shared links again after a change.

## Colours

All values are defined once, in [`tokens.css`](../apps/web/src/styles/tokens.css). Colours are written as OKLCH there. The
hex values are what a screen shows.

| Name | Value | Job |
| --- | --- | --- |
| Ground | `#0c1a16` | The desk everything lies on |
| Panel | `#13231d` | Areas and cards |
| Raised | `#1b2c26` | What is chosen or lies on top |
| Text | `#f2f0e7` | Text (15.7:1 on ground) |
| Text 2 | `#b9c4bb` | Explanations (9.9:1) |
| Text 3 | `#90a097` | Side notes (6.5:1) |
| **Highlighter** | `#f3da50` | The doubtful line and the one main action. Text on it is `#242007` (11.6:1) |
| Sky | `#86c7ed` | Worth a question |
| Rose | `#fd8476` | Alerts, mistakes, deleting |
| Mint | `#83e2b1` | Money that came back, things that are in order |
| Paper | `#f5f3e8` | Invoices and letters. Ink is `#1a2722` (13.9:1) |
| Red pen | `#b3241f` | Corrections on paper, nowhere else |

- Yellow is rare. One yellow button on a page, not three.
- Sky, rose and mint never stand alone. There is always a sign or a word next to them, for people who see colours
  differently.
- Paper is only for things that are paper in real life.
- Every pair of text and background is at least 4.5:1. A test checks it on every page.

## Type

| Font | Use |
| --- | --- |
| **Besley** | Headings, large amounts, and in italics the red pen. A Clarendon, the letter of old ledgers and forms |
| **Instrument Sans** | Everything else: text, buttons, tables. Numbers have equal width in tables, so they line up |

Both are free (SIL Open Font License) and served from our own server.

## Signs

| Sign | Meaning |
| --- | --- |
| ÷ with full dots, yellow | To claim: money you can ask back |
| ÷ with open dots, blue | To ask: worth a question |
| Triangle, rose | Alert: stop before you pay |

The other icons are from [Phosphor](https://phosphoricons.com), regular weight.

## Shapes and movement

- Corners: 7 pixels for controls, 12 for areas, 3 for paper, because paper is cut and not moulded.
- Lines separate before boxes do. A box appears only when something belongs together or can be chosen.
- Glass (a blurred, slightly transparent surface) is only for bars and notes that lie on top of something else.
- Movement answers an action or shows an order: the highlighter runs over a line, the pen writes after it. It lasts less than
  half a second and is off for people who asked their system for less motion.

## Voice

Write like a careful bookkeeper who likes the customer: short, exact, friendly, never alarmed.

| Say | Not |
| --- | --- |
| €1.50 per kg above the agreed price | Price anomaly detected! |
| Let it stand | Ignore |
| I called them, the account is right | Confirm |
| This link has expired or was already used. Ask for a new one. | Error 410 |
| Nothing is waiting | No data |

- Name things the way people do: *mark, claim, letter, supplier, agreed price*. Not *finding, case, vendor, entity*.
- A button says what happens. The message afterwards uses the same word.
- Letters to suppliers are factual and polite. They never accuse.
- Never promise a sum. Show the customer their own.
- No invented numbers, customers or quotes. Ever.

## Film

[`brand/film`](../brand/film/README.md) holds a two-minute advertisement in Turkish, with everything needed to change it. It
follows the rules above: the companies in it are invented and marked as examples, and it shows a calculation instead of a
promise.
