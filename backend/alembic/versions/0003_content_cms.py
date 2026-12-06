"""CMS entities: site content, team, mentors, events, projects, albums, news, chatbot FAQ (owned by the content track)

Additive only. New tables start empty: nothing is published until an
administrator publishes it. Existing legacy rows (content_entries, gallery,
achievements, news) are preserved; new columns are backfilled from existing
values. Contact/social values already entered in the legacy ``settings`` table
are copied into the site profile *draft* (never published automatically).

Revision ID: 0003_content_cms
Revises: 0002_platform_foundation
Create Date: 2026-12-05
"""

import json

from alembic import op

revision = "0003_content_cms"
down_revision = "0002_platform_foundation"
branch_labels = None
depends_on = None

COMMON = """
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','published','archived')),
  published_at TIMESTAMPTZ,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
"""


def upgrade() -> None:
    op.execute(
        f"""
        CREATE TABLE IF NOT EXISTS cms_site_profile (
          id TEXT PRIMARY KEY DEFAULT 'site' CHECK (id = 'site'),
          draft JSONB NOT NULL DEFAULT '{{}}'::jsonb CHECK (jsonb_typeof(draft) = 'object'),
          published JSONB CHECK (published IS NULL OR jsonb_typeof(published) = 'object'),
          published_at TIMESTAMPTZ,
          published_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS cms_research_domains (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
          summary TEXT NOT NULL DEFAULT '' CHECK (char_length(summary) <= 2000),
          icon TEXT CHECK (icon IS NULL OR char_length(icon) <= 60),
          {COMMON}
        );
        CREATE INDEX IF NOT EXISTS cms_research_domains_public_idx ON cms_research_domains (status, published_at, sort_order);

        CREATE TABLE IF NOT EXISTS cms_people (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK (kind IN ('team','mentor')),
          name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
          role_title TEXT NOT NULL DEFAULT '' CHECK (char_length(role_title) <= 160),
          department TEXT CHECK (department IS NULL OR char_length(department) <= 160),
          bio TEXT CHECK (bio IS NULL OR char_length(bio) <= 3000),
          photo_file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
          links JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(links) = 'array'),
          {COMMON}
        );
        CREATE INDEX IF NOT EXISTS cms_people_public_idx ON cms_people (kind, status, published_at, sort_order);

        CREATE TABLE IF NOT EXISTS cms_projects (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
          summary TEXT NOT NULL DEFAULT '' CHECK (char_length(summary) <= 2000),
          body TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 20000),
          tags JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tags) = 'array'),
          project_status TEXT NOT NULL DEFAULT 'active' CHECK (project_status IN ('planned','active','completed','paused')),
          image_file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
          repo_url TEXT CHECK (repo_url IS NULL OR char_length(repo_url) <= 500),
          demo_url TEXT CHECK (demo_url IS NULL OR char_length(demo_url) <= 500),
          {COMMON}
        );
        CREATE INDEX IF NOT EXISTS cms_projects_public_idx ON cms_projects (status, published_at, sort_order);

        CREATE TABLE IF NOT EXISTS cms_events (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
          summary TEXT NOT NULL DEFAULT '' CHECK (char_length(summary) <= 2000),
          body TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 20000),
          starts_at TIMESTAMPTZ NOT NULL,
          ends_at TIMESTAMPTZ,
          venue TEXT CHECK (venue IS NULL OR char_length(venue) <= 300),
          mode TEXT NOT NULL DEFAULT 'in_person' CHECK (mode IN ('in_person','online','hybrid')),
          registration_url TEXT CHECK (registration_url IS NULL OR char_length(registration_url) <= 500),
          image_file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
          album_id TEXT REFERENCES gallery_albums(id) ON DELETE SET NULL,
          {COMMON},
          CHECK (ends_at IS NULL OR ends_at >= starts_at)
        );
        CREATE INDEX IF NOT EXISTS cms_events_public_idx ON cms_events (status, published_at, starts_at);

        CREATE TABLE IF NOT EXISTS cms_faq (
          id TEXT PRIMARY KEY,
          question TEXT NOT NULL CHECK (char_length(question) BETWEEN 3 AND 300),
          answer TEXT NOT NULL CHECK (char_length(answer) BETWEEN 1 AND 4000),
          keywords JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(keywords) = 'array'),
          {COMMON}
        );
        CREATE INDEX IF NOT EXISTS cms_faq_public_idx ON cms_faq (status, published_at, sort_order);

        CREATE TABLE IF NOT EXISTS cms_revisions (
          id TEXT PRIMARY KEY,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision >= 1),
          action TEXT NOT NULL,
          snapshot JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          UNIQUE (entity_type, entity_id, revision)
        );

        ALTER TABLE gallery_albums ADD COLUMN IF NOT EXISTS slug TEXT;
        ALTER TABLE gallery_albums ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'general';
        ALTER TABLE gallery_albums ADD COLUMN IF NOT EXISTS cover_file_id TEXT REFERENCES files(id) ON DELETE SET NULL;
        ALTER TABLE gallery_albums ADD CONSTRAINT gallery_albums_kind_check CHECK (kind IN ('event','achievement','general'));
        UPDATE gallery_albums
           SET slug = COALESCE(NULLIF(trim(both '-' from left(lower(regexp_replace(name, '[^a-zA-Z0-9]+', '-', 'g')), 60)), ''), 'album')
                      || '-' || left(md5(id), 6)
         WHERE slug IS NULL;
        ALTER TABLE gallery_albums ALTER COLUMN slug SET NOT NULL;
        ALTER TABLE gallery_albums ADD CONSTRAINT gallery_albums_slug_check CHECK (slug ~ '^[a-z0-9][a-z0-9-]{{0,99}}$');
        CREATE UNIQUE INDEX IF NOT EXISTS gallery_albums_slug_idx ON gallery_albums (slug);

        ALTER TABLE gallery_items ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'photo';
        ALTER TABLE gallery_items ADD COLUMN IF NOT EXISTS external_url TEXT;
        ALTER TABLE gallery_items ADD COLUMN IF NOT EXISTS embed_url TEXT;
        ALTER TABLE gallery_items ADD CONSTRAINT gallery_items_media_type_check
          CHECK (media_type IN ('photo','video','external_video'));
        ALTER TABLE gallery_items ADD CONSTRAINT gallery_items_external_check
          CHECK (media_type <> 'external_video' OR embed_url IS NOT NULL);

        -- The legacy guard only allowed images; uploaded gallery videos must reference CMS videos.
        CREATE OR REPLACE FUNCTION fn_gallery_media_guard() RETURNS TRIGGER AS $$
        BEGIN
          IF NEW.file_id IS NOT NULL THEN
            IF NOT EXISTS (
              SELECT 1 FROM files WHERE id = NEW.file_id AND purpose = 'cms'
                AND kind = CASE WHEN NEW.media_type = 'video' THEN 'video' ELSE 'image' END
            ) THEN
              RAISE EXCEPTION 'Gallery requires a CMS image (or a CMS video for video items).';
            END IF;
          END IF;
          IF NEW.media_type = 'external_video' AND NEW.file_id IS NOT NULL THEN
            RAISE EXCEPTION 'External gallery videos cannot reference an uploaded file.';
          END IF;
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
        DROP TRIGGER IF EXISTS gallery_media_update_guard ON gallery_items;
        CREATE TRIGGER gallery_media_update_guard BEFORE UPDATE OF file_id, media_type ON gallery_items
          FOR EACH ROW EXECUTE FUNCTION fn_gallery_media_guard();

        ALTER TABLE achievements ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'BOTH';
        ALTER TABLE achievements ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ;
        ALTER TABLE achievements ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE achievements ADD CONSTRAINT achievements_visibility_check
          CHECK (visibility IN ('PUBLIC','STUDENTS_ONLY','BOTH','PRIVATE'));
        UPDATE achievements SET visibility = 'PRIVATE' WHERE is_public = FALSE;
        UPDATE achievements SET published_at = updated_at WHERE status = 'published' AND published_at IS NULL;

        ALTER TABLE news_details ADD COLUMN IF NOT EXISTS trending BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE news_details ADD COLUMN IF NOT EXISTS trending_boost INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE news_details ADD COLUMN IF NOT EXISTS title_key TEXT;
        ALTER TABLE news_details ADD CONSTRAINT news_details_trending_boost_check CHECK (trending_boost BETWEEN -100 AND 100);
        UPDATE news_details n
           SET title_key = trim(regexp_replace(lower(c.title), '[^a-z0-9]+', ' ', 'g'))
          FROM content_entries c WHERE c.id = n.content_id AND n.title_key IS NULL;
        CREATE INDEX IF NOT EXISTS news_details_title_key_idx ON news_details (title_key);

        ALTER TABLE contact_enquiries ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
        CREATE INDEX IF NOT EXISTS contact_enquiries_archive_idx ON contact_enquiries (archived_at, created_at DESC);

        ALTER TABLE files ADD COLUMN IF NOT EXISTS sha256 TEXT;
        ALTER TABLE files ADD COLUMN IF NOT EXISTS width INTEGER;
        ALTER TABLE files ADD COLUMN IF NOT EXISTS height INTEGER;
        CREATE INDEX IF NOT EXISTS files_kind_created_idx ON files (purpose, kind, created_at DESC);
        """
    )
    _seed_site_profile_draft()


def _seed_site_profile_draft() -> None:
    """Copy contact/social values administrators already saved in legacy settings into the draft."""
    bind = op.get_bind()
    raw = bind.connection.dbapi_connection
    with raw.cursor() as cursor:
        cursor.execute(
            """SELECT key, value FROM settings WHERE key IN
               ('contact.email','contact.phone','contact.address','contact.availability',
                'social.linkedin','social.instagram','social.github','footer.socialLinks')"""
        )
        values: dict = {}
        for key, value in cursor.fetchall():
            try:
                values[key] = json.loads(value)
            except (TypeError, ValueError):
                values[key] = value
        draft: dict = {}
        contact = {}
        for source, target in (
            ("contact.email", "email"),
            ("contact.phone", "phone"),
            ("contact.address", "address"),
            ("contact.availability", "office_hours"),
        ):
            if isinstance(values.get(source), str) and values[source].strip():
                contact[target] = values[source].strip()[:500]
        if contact:
            draft["contact"] = contact
        socials = []
        for platform in ("linkedin", "instagram", "github"):
            url = values.get(f"social.{platform}")
            if isinstance(url, str) and url.startswith("https://"):
                socials.append({"platform": platform, "url": url[:500]})
        for item in values.get("footer.socialLinks") or []:
            if isinstance(item, dict) and str(item.get("url", "")).startswith("https://") and item.get("label"):
                socials.append({"platform": str(item["label"])[:40], "url": str(item["url"])[:500]})
        if socials:
            draft["socials"] = socials[:12]
        cursor.execute(
            "INSERT INTO cms_site_profile (id, draft) VALUES ('site', %s::jsonb) ON CONFLICT (id) DO NOTHING",
            (json.dumps(draft),),
        )


def downgrade() -> None:
    op.execute(
        """
        DROP INDEX IF EXISTS contact_enquiries_archive_idx;
        ALTER TABLE contact_enquiries DROP COLUMN IF EXISTS archived_at;

        DROP INDEX IF EXISTS files_kind_created_idx;
        ALTER TABLE files DROP COLUMN IF EXISTS height;
        ALTER TABLE files DROP COLUMN IF EXISTS width;
        ALTER TABLE files DROP COLUMN IF EXISTS sha256;

        DROP INDEX IF EXISTS news_details_title_key_idx;
        ALTER TABLE news_details DROP CONSTRAINT IF EXISTS news_details_trending_boost_check;
        ALTER TABLE news_details DROP COLUMN IF EXISTS title_key;
        ALTER TABLE news_details DROP COLUMN IF EXISTS trending_boost;
        ALTER TABLE news_details DROP COLUMN IF EXISTS trending;

        ALTER TABLE achievements DROP CONSTRAINT IF EXISTS achievements_visibility_check;
        ALTER TABLE achievements DROP COLUMN IF EXISTS sort_order;
        ALTER TABLE achievements DROP COLUMN IF EXISTS published_at;
        ALTER TABLE achievements DROP COLUMN IF EXISTS visibility;

        CREATE OR REPLACE FUNCTION fn_gallery_media_guard() RETURNS TRIGGER AS $$
        BEGIN
          IF NEW.file_id IS NOT NULL THEN
            IF NOT EXISTS (
              SELECT 1 FROM files WHERE id = NEW.file_id AND purpose = 'cms' AND kind = 'image'
            ) THEN
              RAISE EXCEPTION 'Gallery requires a CMS image.';
            END IF;
          END IF;
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
        DROP TRIGGER IF EXISTS gallery_media_update_guard ON gallery_items;
        CREATE TRIGGER gallery_media_update_guard BEFORE UPDATE OF file_id ON gallery_items
          FOR EACH ROW EXECUTE FUNCTION fn_gallery_media_guard();
        UPDATE gallery_items SET status = 'archived' WHERE media_type <> 'photo';
        ALTER TABLE gallery_items DROP CONSTRAINT IF EXISTS gallery_items_external_check;
        ALTER TABLE gallery_items DROP CONSTRAINT IF EXISTS gallery_items_media_type_check;
        ALTER TABLE gallery_items DROP COLUMN IF EXISTS embed_url;
        ALTER TABLE gallery_items DROP COLUMN IF EXISTS external_url;
        ALTER TABLE gallery_items DROP COLUMN IF EXISTS media_type;

        DROP INDEX IF EXISTS gallery_albums_slug_idx;
        ALTER TABLE gallery_albums DROP CONSTRAINT IF EXISTS gallery_albums_slug_check;
        ALTER TABLE gallery_albums DROP CONSTRAINT IF EXISTS gallery_albums_kind_check;
        ALTER TABLE gallery_albums DROP COLUMN IF EXISTS cover_file_id;
        ALTER TABLE gallery_albums DROP COLUMN IF EXISTS kind;
        ALTER TABLE gallery_albums DROP COLUMN IF EXISTS slug;

        DROP TABLE IF EXISTS cms_revisions;
        DROP TABLE IF EXISTS cms_faq;
        DROP TABLE IF EXISTS cms_events;
        DROP TABLE IF EXISTS cms_projects;
        DROP TABLE IF EXISTS cms_people;
        DROP TABLE IF EXISTS cms_research_domains;
        DROP TABLE IF EXISTS cms_site_profile;
        """
    )
