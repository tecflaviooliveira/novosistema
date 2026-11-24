CREATE TABLE users_new (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'user', 'refused')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
INSERT INTO users_new (id, username, name, password_hash, role, active, created_at)
SELECT id, username, name, password_hash, role, active, created_at FROM users;
--> statement-breakpoint
CREATE TABLE user_data_new (
  user_id TEXT PRIMARY KEY REFERENCES users_new(id),
  payload TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
INSERT INTO user_data_new (user_id, payload, revision, updated_at)
SELECT user_id, payload, revision, updated_at FROM user_data;
--> statement-breakpoint
CREATE TABLE sessions_new (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users_new(id),
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
INSERT INTO sessions_new (token_hash, user_id, expires_at)
SELECT token_hash, user_id, expires_at FROM sessions;
--> statement-breakpoint
DROP TABLE sessions;
--> statement-breakpoint
DROP TABLE user_data;
--> statement-breakpoint
DROP TABLE users;
--> statement-breakpoint
ALTER TABLE users_new RENAME TO users;
--> statement-breakpoint
ALTER TABLE user_data_new RENAME TO user_data;
--> statement-breakpoint
ALTER TABLE sessions_new RENAME TO sessions;
--> statement-breakpoint
CREATE INDEX sessions_user ON sessions(user_id);
--> statement-breakpoint
CREATE TABLE refused_orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  os TEXT NOT NULL,
  modelo TEXT NOT NULL,
  serie TEXT NOT NULL,
  motivo TEXT NOT NULL,
  situations TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, os)
);
--> statement-breakpoint
CREATE INDEX refused_orders_created_at ON refused_orders(created_at DESC, id);
