CREATE TABLE IF NOT EXISTS hachlotos (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL DEFAULT 'regular' CHECK(level IN ('regular','tohu')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hachlotos_public_order ON hachlotos(published,sort_order,title);

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  work TEXT NOT NULL DEFAULT '',
  volume TEXT NOT NULL DEFAULT '',
  page TEXT NOT NULL DEFAULT '',
  letter TEXT NOT NULL DEFAULT '',
  passage TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK(verification_status IN ('verified','partial','unverified','reference_only')),
  notes TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sources_public_order ON sources(published,sort_order,title);

CREATE TABLE IF NOT EXISTS resource_groups (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_resource_groups_public_order ON resource_groups(published,sort_order,title);

CREATE TABLE IF NOT EXISTS resources (
  id TEXT PRIMARY KEY,
  group_id TEXT REFERENCES resource_groups(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  resource_type TEXT NOT NULL DEFAULT 'link',
  sort_order INTEGER NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_resources_group_order ON resources(group_id,published,sort_order,title);

CREATE TABLE IF NOT EXISTS hachlota_sources (
  hachlota_id TEXT NOT NULL REFERENCES hachlotos(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(hachlota_id,source_id)
);
CREATE INDEX IF NOT EXISTS idx_hachlota_sources_source ON hachlota_sources(source_id);

CREATE TABLE IF NOT EXISTS hachlota_resources (
  hachlota_id TEXT NOT NULL REFERENCES hachlotos(id) ON DELETE CASCADE,
  resource_id TEXT REFERENCES resources(id) ON DELETE CASCADE,
  resource_group_id TEXT REFERENCES resource_groups(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  CHECK((resource_id IS NOT NULL AND resource_group_id IS NULL) OR (resource_id IS NULL AND resource_group_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_hachlota_resources_hachlota ON hachlota_resources(hachlota_id);
CREATE INDEX IF NOT EXISTS idx_hachlota_resources_resource ON hachlota_resources(resource_id);
CREATE INDEX IF NOT EXISTS idx_hachlota_resources_group ON hachlota_resources(resource_group_id);
