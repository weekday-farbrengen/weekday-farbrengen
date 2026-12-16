CREATE TABLE IF NOT EXISTS circles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  neighborhood TEXT NOT NULL,
  place_type TEXT NOT NULL,
  address TEXT,
  day TEXT NOT NULL,
  time TEXT NOT NULL,
  cadence TEXT NOT NULL CHECK (cadence IN ('Weekly','Monthly')),
  format TEXT NOT NULL,
  audience TEXT NOT NULL,
  language TEXT DEFAULT '',
  separate_gender INTEGER NOT NULL DEFAULT 0,
  description TEXT DEFAULT '',
  host_name TEXT NOT NULL,
  host_email TEXT NOT NULL,
  mashpia TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','open','full','rejected')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_circles_status_day ON circles(status, day, time);
CREATE INDEX IF NOT EXISTS idx_circles_neighborhood ON circles(neighborhood);

CREATE TABLE IF NOT EXISTS join_requests (
  id TEXT PRIMARY KEY,
  circle_id TEXT NOT NULL REFERENCES circles(id),
  name TEXT NOT NULL,
  message TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_join_requests_circle ON join_requests(circle_id, status);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  location TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT OR IGNORE INTO settings(key,value) VALUES ('allow_motzaei','true');
INSERT OR IGNORE INTO settings(key,value) VALUES ('excluded_dates','[]');
