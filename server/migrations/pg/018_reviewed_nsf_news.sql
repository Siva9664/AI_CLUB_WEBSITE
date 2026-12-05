-- Add the reviewed NSF metadata feed disabled by default.
-- Preserve an administrator's existing enable/disable choice on re-apply.
INSERT INTO news_sources (id, enabled) VALUES ('nsf-news', FALSE)
ON CONFLICT (id) DO NOTHING;
