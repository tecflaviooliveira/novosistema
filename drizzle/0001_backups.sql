CREATE TABLE backups (
  id TEXT PRIMARY KEY,
  slot TEXT NOT NULL UNIQUE,
  object_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL,
  account_count INTEGER NOT NULL,
  record_count INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  state_hash TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX backups_created_at ON backups(created_at);
