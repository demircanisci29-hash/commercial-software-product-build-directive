-- Money is stored as an integer number of ten-thousandths (columns ending in _e4), so sums are exact.
-- Unit prices and quantities can have more decimals and are stored as text.
-- Dates of documents are ISO dates (2026-03-01). Moments in time are ISO timestamps in UTC.

-- Accounts ------------------------------------------------------------------------------------------------------------

CREATE TABLE users (
  id                  TEXT PRIMARY KEY,
  email               TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name                TEXT NOT NULL,
  password_hash       TEXT NOT NULL,
  email_verified_at   TEXT,
  totp_secret         BLOB,             -- encrypted
  totp_enabled_at     TEXT,
  totp_last_step      INTEGER,          -- stops a code from being used twice
  created_at          TEXT NOT NULL
) STRICT;

CREATE TABLE recovery_codes (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  TEXT NOT NULL,
  used_at    TEXT,
  PRIMARY KEY (user_id, code_hash)
) STRICT, WITHOUT ROWID;

CREATE TABLE sessions (
  token_hash    TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- A session with a pending second step can do nothing but finish signing in.
  stage         TEXT NOT NULL CHECK (stage IN ('full', 'second_step')),
  public_id     TEXT NOT NULL UNIQUE,   -- shown in the list of devices
  user_agent    TEXT,
  ip            TEXT,
  created_at    TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL,
  expires_at    TEXT NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE email_tokens (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
  email       TEXT NOT NULL,
  expires_at  TEXT NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX email_tokens_user ON email_tokens(user_id, purpose);

CREATE TABLE throttle (
  key       TEXT PRIMARY KEY,
  hits      INTEGER NOT NULL,
  reset_at  TEXT NOT NULL
) STRICT, WITHOUT ROWID;

-- Billing and companies -----------------------------------------------------------------------------------------------

CREATE TABLE billing_accounts (
  id                      TEXT PRIMARY KEY,
  owner_id                TEXT NOT NULL REFERENCES users(id),
  plan                    TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'shop', 'business', 'practice')),
  billing_interval        TEXT CHECK (billing_interval IN ('month', 'year')),
  status                  TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'past_due', 'cancelled')),
  starter_left            INTEGER NOT NULL,     -- one-time allowance for looking back
  stripe_customer_id      TEXT UNIQUE,
  stripe_subscription_id  TEXT UNIQUE,
  period_end              TEXT,
  cancel_at_period_end    INTEGER NOT NULL DEFAULT 0,
  created_at              TEXT NOT NULL
) STRICT;
CREATE INDEX billing_accounts_owner ON billing_accounts(owner_id);

CREATE TABLE usage (
  billing_account_id  TEXT NOT NULL REFERENCES billing_accounts(id) ON DELETE CASCADE,
  month               TEXT NOT NULL,            -- 2026-03
  invoices            INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (billing_account_id, month)
) STRICT, WITHOUT ROWID;

CREATE TABLE stripe_events (
  id           TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  received_at  TEXT NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE workspaces (
  id                  TEXT PRIMARY KEY,
  billing_account_id  TEXT NOT NULL REFERENCES billing_accounts(id),
  name                TEXT NOT NULL,
  country             TEXT NOT NULL,
  currency            TEXT NOT NULL,
  vat_id              TEXT,
  is_sample           INTEGER NOT NULL DEFAULT 0,
  settings            TEXT NOT NULL DEFAULT '{}',   -- check settings, JSON
  next_claim_number   INTEGER NOT NULL DEFAULT 1,
  last_digest_at      TEXT,
  created_at          TEXT NOT NULL
) STRICT;
CREATE INDEX workspaces_billing ON workspaces(billing_account_id);

CREATE TABLE memberships (
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role          TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'reviewer', 'viewer')),
  digest        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX memberships_user ON memberships(user_id);

CREATE TABLE invites (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email         TEXT NOT NULL COLLATE NOCASE,
  role          TEXT NOT NULL CHECK (role IN ('admin', 'reviewer', 'viewer')),
  token_hash    TEXT NOT NULL UNIQUE,
  invited_by    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at    TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  UNIQUE (workspace_id, email)
) STRICT;

CREATE TABLE api_tokens (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  hint          TEXT NOT NULL,                  -- last four characters, to recognise it
  created_by    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    TEXT NOT NULL,
  last_used_at  TEXT
) STRICT;
CREATE INDEX api_tokens_workspace ON api_tokens(workspace_id);

-- Suppliers -----------------------------------------------------------------------------------------------------------

CREATE TABLE suppliers (
  id                  TEXT PRIMARY KEY,
  workspace_id        TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name                TEXT NOT NULL,
  vat_id              TEXT,
  country             TEXT,
  email               TEXT,
  language            TEXT,                     -- language of claim letters; null follows the country
  payment_days        INTEGER,
  discount_percent    TEXT,
  notes               TEXT NOT NULL DEFAULT '',
  price_columns       TEXT,                     -- remembered column choice for price lists, JSON
  currency            TEXT,                     -- the one most money is spent in
  price_index         TEXT NOT NULL DEFAULT '[]', -- [date, value] pairs, 100 at the start, JSON
  price_change        REAL,                     -- percent since the first invoice
  audit_requested_at  TEXT,                     -- set while an audit is waiting
  audited_at          TEXT,
  created_at          TEXT NOT NULL
) STRICT;
CREATE INDEX suppliers_workspace ON suppliers(workspace_id, name);
CREATE INDEX suppliers_waiting ON suppliers(audit_requested_at) WHERE audit_requested_at IS NOT NULL;

-- Everything that identifies a supplier on an invoice: VAT number, register number, network address, name.
CREATE TABLE supplier_identities (
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('vat', 'legal', 'tax', 'endpoint', 'name')),
  value         TEXT NOT NULL,
  supplier_id   TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  PRIMARY KEY (workspace_id, kind, value)
) STRICT, WITHOUT ROWID;
CREATE INDEX supplier_identities_supplier ON supplier_identities(supplier_id);

CREATE TABLE supplier_accounts (
  supplier_id   TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  account       TEXT NOT NULL,
  confirmed_at  TEXT NOT NULL,
  confirmed_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (supplier_id, account)
) STRICT, WITHOUT ROWID;

CREATE TABLE allowed_charges (
  id           TEXT PRIMARY KEY,
  supplier_id  TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  label        TEXT NOT NULL,
  key          TEXT NOT NULL,
  max_amount   TEXT,
  max_percent  TEXT,
  created_at   TEXT NOT NULL,
  UNIQUE (supplier_id, key)
) STRICT;

CREATE TABLE floating_items (
  supplier_id  TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  item_key     TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (supplier_id, item_key)
) STRICT, WITHOUT ROWID;

-- Agreed prices -------------------------------------------------------------------------------------------------------

CREATE TABLE price_lists (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  supplier_id   TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  origin        TEXT NOT NULL CHECK (origin IN ('file', 'invoice', 'manual')),
  valid_from    TEXT NOT NULL,
  created_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL
) STRICT;
CREATE INDEX price_lists_supplier ON price_lists(supplier_id, valid_from);

CREATE TABLE agreed_prices (
  id             TEXT PRIMARY KEY,
  price_list_id  TEXT NOT NULL REFERENCES price_lists(id) ON DELETE CASCADE,
  supplier_id    TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  code           TEXT,
  gtin           TEXT,
  name           TEXT NOT NULL,
  price          TEXT NOT NULL,
  per            TEXT NOT NULL DEFAULT '1',
  unit           TEXT NOT NULL,
  min_quantity   TEXT NOT NULL DEFAULT '0',
  currency       TEXT NOT NULL,
  valid_from     TEXT NOT NULL,
  valid_to       TEXT
) STRICT;
CREATE INDEX agreed_prices_supplier ON agreed_prices(supplier_id, valid_from);
CREATE INDEX agreed_prices_list ON agreed_prices(price_list_id);

-- Invoices ------------------------------------------------------------------------------------------------------------

CREATE TABLE imports (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id       TEXT REFERENCES users(id) ON DELETE SET NULL,
  source        TEXT NOT NULL CHECK (source IN ('web', 'api', 'sample', 'table')),
  created_at    TEXT NOT NULL
) STRICT;
CREATE INDEX imports_workspace ON imports(workspace_id, created_at);

CREATE TABLE import_files (
  id          TEXT PRIMARY KEY,
  import_id   TEXT NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
  filename    TEXT NOT NULL,
  outcome     TEXT NOT NULL CHECK (outcome IN ('imported', 'duplicate', 'failed', 'limit')),
  message     TEXT,
  invoice_id  TEXT,
  created_at  TEXT NOT NULL
) STRICT;
CREATE INDEX import_files_import ON import_files(import_id);

CREATE TABLE documents (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  sha256        TEXT NOT NULL,
  filename      TEXT NOT NULL,
  media_type    TEXT NOT NULL,
  size          INTEGER NOT NULL,
  created_at    TEXT NOT NULL,
  UNIQUE (workspace_id, sha256)
) STRICT;

CREATE TABLE invoices (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  supplier_id   TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  document_id   TEXT REFERENCES documents(id),
  kind          TEXT NOT NULL CHECK (kind IN ('invoice', 'credit_note')),
  number        TEXT NOT NULL,
  number_key    TEXT NOT NULL,
  issue_date    TEXT NOT NULL,
  due_date      TEXT,
  currency      TEXT NOT NULL,
  net_e4        INTEGER NOT NULL,
  tax_e4        INTEGER NOT NULL,
  payable_e4    INTEGER NOT NULL,
  line_count    INTEGER NOT NULL,
  content       TEXT NOT NULL,                  -- the normalised invoice, JSON
  created_at    TEXT NOT NULL
) STRICT;
CREATE INDEX invoices_workspace_date ON invoices(workspace_id, issue_date DESC, id);
CREATE INDEX invoices_supplier_date ON invoices(supplier_id, issue_date);
CREATE INDEX invoices_number ON invoices(supplier_id, number_key);
CREATE INDEX invoices_document ON invoices(document_id);

-- Products per supplier, rebuilt by every audit.
CREATE TABLE items (
  supplier_id    TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  key            TEXT NOT NULL,
  code           TEXT,
  gtin           TEXT,
  name           TEXT NOT NULL,
  unit           TEXT NOT NULL,
  currency       TEXT NOT NULL,
  last_price     TEXT NOT NULL,
  change         REAL NOT NULL,                 -- percent since the first purchase, for the same amount of product
  pack_first     TEXT,                          -- set when the pack changed, such as "5 l"
  pack_now       TEXT,
  first_date     TEXT NOT NULL,
  last_date      TEXT NOT NULL,
  invoice_count  INTEGER NOT NULL,
  spend_e4       INTEGER NOT NULL,
  points         TEXT NOT NULL,                 -- price history, JSON
  PRIMARY KEY (supplier_id, key)
) STRICT, WITHOUT ROWID;

-- Marks and claims ----------------------------------------------------------------------------------------------------

CREATE TABLE claims (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  supplier_id    TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  reference      TEXT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('draft', 'sent', 'settled', 'withdrawn')),
  currency       TEXT NOT NULL,
  language       TEXT NOT NULL,
  message        TEXT NOT NULL DEFAULT '',
  deadline       TEXT NOT NULL,
  sent_on        TEXT,
  reminded_on    TEXT,
  closed_at      TEXT,
  created_by     TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL,
  UNIQUE (workspace_id, reference)
) STRICT;
CREATE INDEX claims_workspace ON claims(workspace_id, status, created_at);
CREATE INDEX claims_supplier ON claims(supplier_id, status);

CREATE TABLE marks (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  supplier_id   TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  invoice_id    TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  key           TEXT NOT NULL UNIQUE,           -- from the engine, stable across audits
  rule          TEXT NOT NULL,
  weight        TEXT NOT NULL CHECK (weight IN ('claim', 'ask', 'alert')),
  line          INTEGER,
  item_key      TEXT,
  item_name     TEXT,
  item_code     TEXT,
  impact_e4     INTEGER NOT NULL,
  currency      TEXT NOT NULL,
  facts         TEXT NOT NULL,
  -- open: waiting for a decision. stands: the invoice is right. claimed: part of a claim.
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'stands', 'claimed')),
  claim_id      TEXT REFERENCES claims(id) ON DELETE SET NULL,
  note          TEXT,
  decided_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
  decided_at    TEXT,
  created_at    TEXT NOT NULL
) STRICT;
CREATE INDEX marks_queue ON marks(workspace_id, status, weight, impact_e4 DESC);
CREATE INDEX marks_supplier ON marks(supplier_id, status);
CREATE INDEX marks_invoice ON marks(invoice_id);
CREATE INDEX marks_claim ON marks(claim_id);

CREATE TABLE claim_credits (
  id          TEXT PRIMARY KEY,
  claim_id    TEXT NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  invoice_id  TEXT UNIQUE REFERENCES invoices(id) ON DELETE SET NULL,   -- the credit note, when we have it
  amount_e4   INTEGER NOT NULL CHECK (amount_e4 > 0),
  note        TEXT NOT NULL DEFAULT '',
  credited_on TEXT NOT NULL,
  created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL
) STRICT;
CREATE INDEX claim_credits_claim ON claim_credits(claim_id);

-- Log -----------------------------------------------------------------------------------------------------------------

CREATE TABLE activity (
  id            INTEGER PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id       TEXT REFERENCES users(id) ON DELETE SET NULL,
  action        TEXT NOT NULL,
  subject_id    TEXT,
  details       TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL
) STRICT;
CREATE INDEX activity_workspace ON activity(workspace_id, id DESC);
CREATE INDEX activity_subject ON activity(subject_id, id DESC);
