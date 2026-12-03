-- Upgrade a database from the original Post-growth Sverige site to this template.
ALTER TABLE sections ADD COLUMN kind TEXT NOT NULL DEFAULT 'pages';
ALTER TABLE sections ADD COLUMN slug TEXT;
ALTER TABLE sections ADD COLUMN config TEXT NOT NULL DEFAULT '{}';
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
  at TEXT NOT NULL DEFAULT (datetime('now')),
  undone INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS row_changes_section ON row_changes (section_id, id);
CREATE INDEX IF NOT EXISTS row_changes_visitor ON row_changes (visitor, id);

CREATE TABLE IF NOT EXISTS rate_counters (
  key TEXT PRIMARY KEY,               -- e.g. 'v:<visitor>:h:<hour>' or 'all:d:<day>'
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
