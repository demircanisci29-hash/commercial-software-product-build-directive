# Security

What is protected, how, what was tested, and what is still open.

## What is at stake

Supplier invoices show what a company buys, from whom and at what price. Bank account checks are a defence against fraud,
so someone who can change data here could help a fraud along. Accounts and invoices are the two things to protect.

## Measures

### Accounts

| | |
| --- | --- |
| Passwords | Hashed with scrypt (N=2¹⁵, r=8, p=3) and a salt for each. At least 10 characters. Common and simple ones are refused |
| Two-factor sign-in | Codes from an app (TOTP). Each code works once. The secret is encrypted with AES-256-GCM. Recovery codes are stored as hashes |
| Sessions | A random 256-bit token in a cookie that scripts cannot read and that is only sent over HTTPS. The database has its hash only. 30 days without use end it. All sessions can be seen and ended |
| Links in emails | Random, stored as hashes, for one use, valid for one hour (password), one day (new address) or 7 days (confirmation) |
| Changing the address | Needs the password and a confirmation from the new address. The old address is told, and links waiting there stop working |
| Guessing | 8 wrong passwords lock an address for 15 minutes. The same for codes. Sign-in, sign-up and similar requests are limited to 30 a minute per network address |
| Crowds | A password check is expensive on purpose. The checks take turns, so a crowd that signs in cannot stop the website, and when more than 300 are waiting, the next ones are asked to try again in a minute |

### Companies

- One function decides about access to company data. It checks membership and role. A company that belongs to someone else
  gives the same answer as one that does not exist.
- A test tries every kind of address with the account of another company.
- Access keys for programs are stored as hashes. They can add invoices and read marks and claims, nothing else.
- Every important change is in the activity log, with the person and the time.

### Requests and pages

- **Other websites** cannot act in a user's name: cookies are `SameSite=Lax`, and every changing request must come from
  Obelus itself (`Sec-Fetch-Site` and `Origin`).
- **Content security policy** without exceptions: only own scripts and styles, no frames, no plugins.
- HTTPS is enforced for two years (HSTS) once the public address starts with https.
- All input is checked with a schema. All SQL uses parameters.
- Errors inside the server are logged. The user only gets a number to mention.

### Files

- XML with a document type (the door for "XXE" and "billion laughs" attacks) is refused. Depth, number of elements and size
  are limited.
- Limits: 25 MB for a file, 60 MB for a request, 400 MB and 5,000 files for the content of a ZIP. Archives are unpacked in
  portions, so a trick archive cannot fill the memory.
- Originals are only ever sent as downloads. They never open as a page of this site.
- Stored names of files are made by us, not taken from the upload.
- Tables for download cannot run formulas in Excel.

### Payments

Card details are entered on Stripe's pages and never reach this server. Messages from Stripe are only accepted with a valid
signature, each one once, and the state is always read from Stripe again instead of trusting the message.

### Supply chain

- 112 packages in production, all with licences that allow commercial use. `npm audit` finds no known vulnerability
  (28 December 2026).
- Exact versions are locked. Packages cannot run scripts when they are installed (`.npmrc`).
- The container runs without root rights, without extra privileges and with a read-only file system.

### Privacy

- Visitors' files on the website are checked in their own browser and never sent.
- No tracking, no advertising, no cookies except the one for signing in. That is why there is no banner.
- Everything can be exported and deleted by the customer. Deletion is immediate. Copies in backups go with the backups.
- Logs contain addresses of requests and network addresses, but no tokens, no passwords and no invoice content.

## Settings that matter

| Setting | Why |
| --- | --- |
| `SECRET_KEY` | Encrypts two-factor secrets. Keep a copy apart from the backups. If it is lost, people with two-factor sign-in cannot get in |
| `PUBLIC_URL` with https | Turns on secure cookies and HSTS. The server refuses to start in production with plain http |
| `TRUST_PROXY=true` | Only behind a proxy that sets `X-Forwarded-For` itself, such as Caddy. Without one, anyone could fake their address and get around the limits |
| Rights on `data` | The folder has everything. Only the user of the server needs access |

## What was tested

Automatic tests cover: guessing and locking, reused links and codes, requests from other websites, every address with
another company's account, every role, oversized and hostile files, hostile text in invoices (shown as text in the app, the
letter, the mail link and file names), forged messages from Stripe, and formulas in exports.

By hand against the production server: path tricks, unknown methods, large bodies, missing origin, missing signature. All
were refused.

**This was a review by the developer, not a penetration test.** Have an independent one done before the first large
customer.

## Known and accepted

| What | Why it is accepted |
| --- | --- |
| Sign-up says when an address already has an account | Hiding it confuses honest people. The number of attempts is limited |
| The database file is not encrypted | Whoever can read it usually also has the key. Encrypt the disk of the server |
| One customer with a very large supplier can slow down others for a moment | See [known limits](03-architecture.md#known-limits) |
| Invitations carry the name of the company in the mail | A company needs a confirmed address first, and at most 50 invitations can be open |

## When something goes wrong

1. Stop sign-ups with `SIGNUPS_OPEN=false`, or stop the server.
2. Keep the logs and a copy of `data` before you change anything.
3. If sessions may be stolen: `DELETE FROM sessions;` in the database signs everyone out.
4. If access keys may be stolen: `DELETE FROM api_tokens;` stops all of them.
5. In the EU, a breach of personal data must usually be reported to the authority within 72 hours. Ask your lawyer.
6. Tell the customers what happened, what was affected and what they should do.
