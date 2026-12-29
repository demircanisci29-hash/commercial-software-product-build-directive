-- The language someone chose for the app. Emails to them use it too.
ALTER TABLE users ADD COLUMN language TEXT NOT NULL DEFAULT 'en';
