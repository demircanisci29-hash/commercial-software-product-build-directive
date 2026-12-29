-- What people search for: numbers, products and codes, in lower case and without accents. Kept apart from the invoices,
-- because reading their full content for every search was slow. words_of() is defined in src/db/connection.ts.
CREATE TABLE invoice_words (
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  invoice_id    TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  words         TEXT NOT NULL,
  PRIMARY KEY (workspace_id, invoice_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX invoice_words_invoice ON invoice_words(invoice_id);

INSERT INTO invoice_words (workspace_id, invoice_id, words) SELECT workspace_id, id, words_of(content) FROM invoices;
