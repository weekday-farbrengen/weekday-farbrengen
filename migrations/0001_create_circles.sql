CREATE TABLE IF NOT EXISTS circles (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL,
 neighborhood TEXT NOT NULL,
 weekday TEXT NOT NULL CHECK (weekday IN ('Sunday','Monday','Tuesday','Wednesday','Thursday')),
 time TEXT NOT NULL,
 cadence TEXT NOT NULL CHECK (cadence IN ('Weekly','Monthly')),
 format TEXT NOT NULL,
 venue TEXT NOT NULL,
 host_email TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
 created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_circles_public ON circles(status,weekday,time);