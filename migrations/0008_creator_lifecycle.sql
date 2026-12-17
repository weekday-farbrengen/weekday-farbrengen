ALTER TABLE circles ADD COLUMN creator_status TEXT NOT NULL DEFAULT 'active' CHECK (creator_status IN ('active','suspended','cancelled'));
