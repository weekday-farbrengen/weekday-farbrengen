CREATE TABLE IF NOT EXISTS content_suggestions (
  id TEXT PRIMARY KEY,
  page TEXT NOT NULL CHECK(page IN ('hachlotos-sources','resources')),
  request_type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','rejected','converted')),
  converted_content_type TEXT NOT NULL DEFAULT '',
  converted_content_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_content_suggestions_status_created ON content_suggestions(status,created_at);
