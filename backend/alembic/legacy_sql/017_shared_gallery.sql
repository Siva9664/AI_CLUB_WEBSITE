-- Shared public/student gallery with backend-enforced visibility and scheduling.
-- All existing media stays in place; pre-existing published items remain BOTH.
CREATE TABLE IF NOT EXISTS gallery_albums (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 180),
  description TEXT NOT NULL DEFAULT '',
  event_date DATE,
  visibility TEXT NOT NULL DEFAULT 'BOTH' CHECK (visibility IN ('PUBLIC','STUDENTS_ONLY','BOTH','PRIVATE')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','published','archived')),
  published_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
);

ALTER TABLE gallery_items
  ADD COLUMN IF NOT EXISTS album_id TEXT REFERENCES gallery_albums(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS event_date DATE,
  ADD COLUMN IF NOT EXISTS photographer_credit TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'BOTH',
  ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS featured BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS thumbnail_file_id TEXT REFERENCES files(id) ON DELETE SET NULL;

ALTER TABLE gallery_items DROP CONSTRAINT IF EXISTS gallery_items_status_check;
ALTER TABLE gallery_items ADD CONSTRAINT gallery_items_status_check
  CHECK (status IN ('draft','scheduled','published','archived','hidden'));
ALTER TABLE gallery_items ADD CONSTRAINT gallery_items_visibility_check
  CHECK (visibility IN ('PUBLIC','STUDENTS_ONLY','BOTH','PRIVATE'));

UPDATE gallery_items SET published_at = created_at
WHERE status = 'published' AND published_at IS NULL;

CREATE INDEX IF NOT EXISTS gallery_items_visibility_publish_idx
  ON gallery_items (status, visibility, published_at, sort_order, created_at DESC);
CREATE INDEX IF NOT EXISTS gallery_items_album_idx
  ON gallery_items (album_id, status, sort_order);
CREATE INDEX IF NOT EXISTS gallery_albums_visibility_publish_idx
  ON gallery_albums (status, visibility, published_at, sort_order);

-- Record files governed by gallery authorization so legacy public file URLs
-- cannot bypass a later unpublish, archive, or visibility change.
CREATE TABLE IF NOT EXISTS gallery_managed_files (
  file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  first_added_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO gallery_managed_files (file_id)
SELECT file_id FROM gallery_items WHERE file_id IS NOT NULL
UNION
SELECT thumbnail_file_id FROM gallery_items WHERE thumbnail_file_id IS NOT NULL
ON CONFLICT (file_id) DO NOTHING;
