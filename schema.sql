-- Full database schema. Run once on a new database:
--   npx wrangler d1 execute <db-name> --remote --file schema.sql
-- Safe to run again: every statement is "IF NOT EXISTS".

-- Menu items besides pages. kind = 'pages' (a section holding pages) or 'table' (a Google Sheet tab, or a calendar).
CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'pages',
  slug TEXT,
  config TEXT NOT NULL DEFAULT '{}',
  parent_id INTEGER              -- a section ('pages') this table or calendar sits in; NULL = top level
);
CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  section_id INTEGER,            -- NULL = top level (home page lives here)
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  content TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  options TEXT NOT NULL DEFAULT '{}',
  is_home INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT                -- name of whoever saved it last
);
-- Earlier versions of pages, and deleted pages, so admins can restore them.
CREATE TABLE IF NOT EXISTS page_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id INTEGER NOT NULL,
  section_id INTEGER,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'edit',   -- 'edit' | 'deleted'
  saved_by TEXT,
  saved_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS page_revisions_page ON page_revisions (page_id, id);

-- Calendar events. data is a JSON object: column key -> text. (Sheet tables are read from the sheet.)
CREATE TABLE IF NOT EXISTS table_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  section_id INTEGER NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'live',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS table_rows_section ON table_rows (section_id);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS files (
  name TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  size INTEGER NOT NULL,
  chunks INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS file_chunks (
  name TEXT NOT NULL,
  idx INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (name, idx)
);
-- Failed logins, for rate limits.
CREATE TABLE IF NOT EXISTS login_attempts (
  ip TEXT PRIMARY KEY,
  fails INTEGER NOT NULL,
  last_at INTEGER NOT NULL
);
-- Admin accounts.
CREATE TABLE IF NOT EXISTS admins (
  email TEXT PRIMARY KEY,           -- lowercase
  password_hash TEXT,
  name TEXT,                        -- shown as "Last edited by"
  invited_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- A first home page, so a new site is never empty. Only added when there are no pages at all.
INSERT INTO pages (section_id, title, slug, content, is_home)
SELECT NULL, 'Home', 'home', '# Welcome

This is your new site. Log in at /admin to edit this page, add pages, sections, tables from your Google Sheet and calendars.', 1
WHERE NOT EXISTS (SELECT 1 FROM pages);
