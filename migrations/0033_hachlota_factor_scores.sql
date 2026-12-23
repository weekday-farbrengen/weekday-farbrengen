ALTER TABLE hachlotos ADD COLUMN emphasis_score INTEGER CHECK(emphasis_score IS NULL OR (emphasis_score BETWEEN 1 AND 5));
ALTER TABLE hachlotos ADD COLUMN ripple_score INTEGER CHECK(ripple_score IS NULL OR (ripple_score BETWEEN 1 AND 5));
ALTER TABLE hachlotos ADD COLUMN doability_score INTEGER CHECK(doability_score IS NULL OR (doability_score BETWEEN 1 AND 5));
ALTER TABLE hachlotos ADD COLUMN reach_score INTEGER CHECK(reach_score IS NULL OR (reach_score BETWEEN 1 AND 5));
