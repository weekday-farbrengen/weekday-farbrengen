-- Add indexes supporting scheduled 12-month cleanup without scanning unrelated active rows.
CREATE INDEX IF NOT EXISTS idx_join_requests_retention ON join_requests(status, created_at);
CREATE INDEX IF NOT EXISTS idx_blog_posts_retention ON blog_posts(status, created_at);
CREATE INDEX IF NOT EXISTS idx_circle_change_requests_retention ON circle_change_requests(status, created_at);
CREATE INDEX IF NOT EXISTS idx_contact_messages_retention ON contact_messages(status, created_at);
