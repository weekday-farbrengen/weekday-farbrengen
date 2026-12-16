CREATE TABLE IF NOT EXISTS circles(id TEXT PRIMARY KEY,name TEXT NOT NULL,neighborhood TEXT NOT NULL,place_type TEXT NOT NULL,address TEXT NOT NULL,day TEXT NOT NULL,time TEXT NOT NULL,cadence TEXT NOT NULL,format TEXT NOT NULL,audience TEXT NOT NULL,language TEXT,separate_gender INTEGER DEFAULT 0,description TEXT,host_name TEXT NOT NULL,host_email TEXT NOT NULL,mashpia TEXT,status TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS join_requests(id TEXT PRIMARY KEY,circle_id TEXT NOT NULL,name TEXT NOT NULL,message TEXT,status TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,email TEXT NOT NULL,location TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS circles_status ON circles(status,neighborhood,day);
