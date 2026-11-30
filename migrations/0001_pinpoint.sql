-- Reports sent from the pinpoint widget; fetched_at is set by `pinpoint pull`. No IP is stored.
CREATE TABLE IF NOT EXISTS pinpoint_reports (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  origin TEXT,
  note TEXT NOT NULL,
  report_json TEXT NOT NULL,
  fetched_at TEXT
);
CREATE INDEX IF NOT EXISTS pinpoint_reports_unfetched ON pinpoint_reports (fetched_at, created_at);

-- A file larger than one D1 row allows is split into chunks 0..n-1, joined in order on pull.
CREATE TABLE IF NOT EXISTS pinpoint_files (
  report_id TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  chunk INTEGER NOT NULL DEFAULT 0,
  data BLOB NOT NULL,
  PRIMARY KEY (report_id, name, chunk)
);
