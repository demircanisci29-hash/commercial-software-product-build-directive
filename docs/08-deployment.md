# Deployment

How to run Obelus on a server for real customers. Go through the [release checklist](10-release-checklist.md) before you
let anyone in.

- [With Docker](#with-docker)
- [Email](#email)
- [Payments](#payments)
- [Backups](#backups)
- [Updates](#updates)
- [Watching over it](#watching-over-it)
- [Without Docker](#without-docker)
- [All settings](#all-settings)

## With Docker

The recommended way. It was tested completely: HTTPS, sign-up, import, letter, backup, restore and restart.

**You need**

- A Linux server with Docker. 2 GB of memory run it, 4 GB make building the image comfortable. In December 2026, a server
  with 8 GB costs about €9 a month at Hetzner ([reported](https://www.bitdoze.com/hetzner-cloud-cost-optimized-plans/)).
- A domain that points to the server (an A record, and AAAA if you use IPv6).
- Ports 80 and 443 open.

**Steps**

1. Copy the project to the server, for example to `/srv/obelus`, and go there.
2. Create the settings:

   ```
   cp .env.example .env
   openssl rand -base64 32
   ```

   Put the second line's output into `.env` as `SECRET_KEY`, and set `DOMAIN`, for example `DOMAIN=obelus.example.com`.
   Fill in `OPERATOR_NAME`, `OPERATOR_ADDRESS` and `SUPPORT_EMAIL`. They appear on the legal notice, privacy and terms pages.
3. Create the folder for backups. The program runs as user 1000:

   ```
   mkdir backups && sudo chown 1000 backups
   ```

4. Start it:

   ```
   docker compose up -d --build
   ```

5. Open your domain. Caddy gets the certificate by itself, which takes a few seconds the first time.

`docker compose logs obelus` shows what the server says. It warns when the operator or the mail server is missing.

**To invite people only,** set `SIGNUPS_OPEN=false` after you created your own account.

## Email

Any mail provider with SMTP works:

```
SMTP_URL=smtps://user:password@smtp.example.com:465
MAIL_FROM=Obelus <hello@example.com>
```

Set up SPF, DKIM and DMARC for the domain, as your provider describes. Otherwise confirmations and invitations end up in
the spam folder. Special characters in the password must be encoded (`@` becomes `%40`).

Without `SMTP_URL`, messages are written to the folder `outbox` in the data volume and nobody gets them.

## Payments

Obelus works without payments: everyone is on the free plan. To sell plans you need a [Stripe](https://stripe.com)
account. **Do everything in test mode first.** No real money moves there.

1. Copy the **test** key from the [Stripe dashboard](https://dashboard.stripe.com/test/apikeys) into `.env`:
   `STRIPE_SECRET_KEY=sk_test_...`
2. Let Obelus create the three products, six prices, the customer page and the address for messages:

   ```
   docker compose run --rm obelus node apps/server/dist/main.js stripe-setup
   ```

   On your own computer: `npm run stripe:setup`. It prints the lines that are missing in `.env`. Running it again is safe,
   and after a change of prices it creates new ones. Existing subscribers keep the price they have.
3. Put the lines into `.env` and restart: `docker compose up -d`.
4. Try it: choose a plan in the app and pay with the test card `4242 4242 4242 4242`, any future date and any number.
   Then try **Manage subscription**: switch, cancel, and look at the plan in Obelus each time.
5. In the Stripe dashboard, under Settings, Billing: let Stripe email invoices to customers, and decide what happens when
   a payment fails.

**On your own computer,** Stripe cannot send messages to you directly. Install the
[Stripe CLI](https://docs.stripe.com/stripe-cli) and run
`stripe listen --forward-to http://localhost:4600/api/webhooks/stripe`. It prints the `STRIPE_WEBHOOK_SECRET`.

**VAT:** prices are without VAT. Customers enter their VAT number on the payment page. With `STRIPE_TAX=true`, Stripe works
out the tax. That needs Stripe Tax, which is set up in the dashboard and costs extra. Ask your tax adviser which rules apply
to you.

**Going live:** replace the test key with the live one, add `--live` to the command in step 2, and replace all Stripe lines
in `.env`. Buy one plan yourself with a real card and refund it.

This was tested with a stand-in for Stripe that uses the real Stripe library and real signatures. It has **not** been
tested with a real Stripe account yet. Step 4 is that test.

## Backups

```
docker compose exec -T obelus node apps/server/dist/main.js backup /backups
```

This copies the database and all original files into a new folder in `backups`, while the server keeps running. Files that
were in the last backup are linked, not copied, so a daily backup needs little space. The newest 14 are kept. Change that
with `--keep 30`.

Run it every night. With `crontab -e`:

```
15 3 * * * cd /srv/obelus && docker compose exec -T obelus node apps/server/dist/main.js backup /backups
```

**Copy the folder to another place as well.** A backup on the same server is lost together with the server. Keep `.env`
somewhere safe too: without `SECRET_KEY`, people with two-factor sign-in are locked out.

**Restore:**

```
docker compose stop obelus
docker compose run --rm --no-deps obelus node apps/server/dist/main.js restore /backups/2026-12-28_031500
docker compose up -d
```

Nothing is deleted. The data from before is moved to a folder `before-restore_...` in the data volume. The command refuses
to work while the server runs, and it checks the backup first. Try this once before you need it.

## Updates

1. Make a backup.
2. Replace the project files with the new version. Keep `.env`, `backups` and the volumes.
3. `docker compose up -d --build`

The database is brought up to date when the server starts. The server is away for a few seconds. An older version refuses
to work with a newer database, so to go back, restore the backup.

## Watching over it

| What | How |
| --- | --- |
| Is it alive? | `https://your-domain/healthz` answers `{"ok":true}`. Let an uptime service look every minute |
| Problems | `docker compose logs obelus \| grep '"level":50'` lists errors |
| Disk | An invoice needs about 12 KB in the database, plus the original file |
| Memory | 75 MB when idle, a few hundred during large imports |

## Without Docker

The same with a normal Linux service. These steps follow from the Docker setup, but were not tried on a server.

1. Install Node.js 24. Copy the project to `/srv/obelus`, run `npm ci` and `npm run build`.
2. Create `.env` with `NODE_ENV=production`, `PUBLIC_URL=https://...`, `SECRET_KEY`, `TRUST_PROXY=true` and
   `DATA_DIR=/var/lib/obelus`.
3. Create `/etc/systemd/system/obelus.service`:

   ```
   [Unit]
   Description=Obelus
   After=network.target

   [Service]
   User=obelus
   WorkingDirectory=/srv/obelus
   ExecStart=/usr/bin/node apps/server/dist/main.js
   Restart=always
   StateDirectory=obelus
   ProtectSystem=strict
   PrivateTmp=true
   NoNewPrivileges=true

   [Install]
   WantedBy=multi-user.target
   ```

4. Put Caddy in front with two lines: your domain, and `reverse_proxy 127.0.0.1:4600`.

## All settings

Every setting is explained in [`.env.example`](../.env.example). The server checks them when it starts and says in a
sentence what is wrong.
