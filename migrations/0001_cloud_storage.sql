-- Creative Cloud style isolated per-account storage schema (D1 + R2)
-- Default quota per account: 512 MiB = 536870912 bytes

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  quota_bytes INTEGER NOT NULL DEFAULT 536870912,
  used_bytes INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS cloud_files (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  app_slug TEXT NOT NULL,
  filename TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT '/',
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INTEGER NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  etag TEXT,
  kind TEXT NOT NULL DEFAULT 'document',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cloud_files_user_app ON cloud_files(user_id, app_slug, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_cloud_files_user_name ON cloud_files(user_id, app_slug, filename);

CREATE TABLE IF NOT EXISTS pending_uploads (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  app_slug TEXT NOT NULL,
  filename TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT '/',
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  kind TEXT NOT NULL DEFAULT 'document',
  expected_bytes INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  r2_upload_id TEXT NOT NULL,
  parts_json TEXT NOT NULL DEFAULT '[]',
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pending_uploads_user ON pending_uploads(user_id, expires_at);
