-- Admin-set machine display image URL. The value is display data only: it is
-- shown on the customer rent page as a 1:1 square and must never change approval,
-- readiness, configuration revision or rentability.
ALTER TABLE machines ADD COLUMN image_url TEXT;

PRAGMA user_version=29;
