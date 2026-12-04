-- Full database schema. Run once on a new database:
--   npx wrangler d1 execute <db-name> --remote --file schema.sql
-- Safe to run again: every statement is "IF NOT EXISTS".

-- Menu sections. kind = 'pages' (written pages) or 'table' (a built-in table people can add rows to).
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

-- Rows of built-in tables. data is a JSON object: column key -> text.
CREATE TABLE IF NOT EXISTS table_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  section_id INTEGER NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'live',  -- 'live' | 'pending' (waiting for an admin to approve)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS table_rows_section ON table_rows (section_id);
-- Every change to a table row, so any change (or a burst of them) can be undone.
CREATE TABLE IF NOT EXISTS row_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  section_id INTEGER NOT NULL,
  row_id INTEGER NOT NULL,
  action TEXT NOT NULL,                -- 'add' | 'edit' | 'delete' | 'approve' | 'undo'
  before TEXT,                         -- JSON row (data + status) before the change, NULL for 'add'
  after TEXT,                          -- JSON row after the change, NULL for 'delete'
  by_admin TEXT,                       -- admin email, or NULL for a visitor
  visitor TEXT,                        -- anonymous visitor id (hashed IP), for visitors
  editor_name TEXT,                    -- the name the editor gave (visitors) or the admin's name
  at TEXT NOT NULL DEFAULT (datetime('now')),
  undone INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS row_changes_section ON row_changes (section_id, id);
CREATE INDEX IF NOT EXISTS row_changes_visitor ON row_changes (visitor, id);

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
-- Failed logins and public write counters, for rate limits.
CREATE TABLE IF NOT EXISTS login_attempts (
  ip TEXT PRIMARY KEY,
  fails INTEGER NOT NULL,
  last_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rate_counters (
  key TEXT PRIMARY KEY,               -- e.g. 'v:<visitor>:h:<hour>' or 'all:d:<day>'
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
-- Admin accounts and one-time links (invites and password resets).
CREATE TABLE IF NOT EXISTS admins (
  email TEXT PRIMARY KEY,           -- lowercase
  password_hash TEXT,               -- NULL until the invite is accepted
  name TEXT,                        -- shown as "Last edited by"
  invited_by TEXT,
  notify INTEGER NOT NULL DEFAULT 0, -- 1 = email this admin when a table changes (My account)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,            -- 'invite' | 'reset'
  expires_at INTEGER NOT NULL
);

-- A first home page, so a new site is never empty. Only added when there are no pages at all.
INSERT INTO pages (section_id, title, slug, content, is_home)
SELECT NULL, 'Home', 'home', '# Welcome

This is your new site. Log in at /admin to edit this page, add sections and pages, and create tables that visitors can add to.', 1
WHERE NOT EXISTS (SELECT 1 FROM pages);
