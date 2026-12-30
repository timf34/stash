CREATE TABLE IF NOT EXISTS records (
  id TEXT PRIMARY KEY, type TEXT NOT NULL, rev INTEGER NOT NULL,
  data TEXT NOT NULL, ts TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS records_rev ON records(rev);
CREATE TABLE IF NOT EXISTS content (id TEXT PRIMARY KEY, html TEXT NOT NULL, at INTEGER NOT NULL);
-- Wrong password guesses and networks that signed in, one row each. "*" counts everyone.
CREATE TABLE IF NOT EXISTS visitors (
  who TEXT PRIMARY KEY, n INTEGER NOT NULL, since INTEGER NOT NULL,
  mark TEXT NOT NULL, ok_at INTEGER NOT NULL
);
