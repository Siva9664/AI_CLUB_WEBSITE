"""Restore UUID tracking and transactional Sheets outbox."""

from alembic import op

revision = "0010_sheets_outbox"
down_revision = "0009_content_updates"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
ALTER TABLE sheets_sync_rows ADD COLUMN user_id TEXT;
UPDATE sheets_sync_rows s SET user_id = u.id FROM users u WHERE u.member_id = s.member_id;
-- Preserve old tracking rows for deleted members until the next reconciliation.
UPDATE sheets_sync_rows SET user_id = 'legacy:' || member_id WHERE user_id IS NULL;
ALTER TABLE sheets_sync_rows DROP CONSTRAINT sheets_sync_rows_pkey;
ALTER TABLE sheets_sync_rows ADD PRIMARY KEY (user_id);
CREATE TABLE sheets_sync_outbox (
 id BIGSERIAL PRIMARY KEY, user_id TEXT NOT NULL, reason TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), processed_at TIMESTAMPTZ,
 attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT
);
CREATE INDEX sheets_outbox_pending_idx ON sheets_sync_outbox(id) WHERE processed_at IS NULL;
CREATE FUNCTION sheets_enqueue() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE uid TEXT; reason TEXT; a JSONB; b JSONB;
BEGIN
 IF TG_OP <> 'INSERT' THEN a := to_jsonb(OLD); END IF;
 IF TG_OP <> 'DELETE' THEN b := to_jsonb(NEW); END IF;
 IF TG_TABLE_NAME = 'users' THEN
   uid := COALESCE(b->>'id', a->>'id');
   IF TG_OP = 'UPDATE' AND
     (a - ARRAY['updated_at','last_login_at','failed_login_count','must_change_password','password_hash','preferences'])
     IS NOT DISTINCT FROM
     (b - ARRAY['updated_at','last_login_at','failed_login_count','must_change_password','password_hash','preferences'])
   THEN RETURN NULL; END IF;
   IF TG_OP = 'UPDATE' AND ROW(a->>'member_id',a->>'name',a->>'email',a->>'role',a->>'role_key',a->>'status',a->>'roll_number')
     IS NOT DISTINCT FROM ROW(b->>'member_id',b->>'name',b->>'email',b->>'role',b->>'role_key',b->>'status',b->>'roll_number')
   THEN RETURN NULL; END IF;
   reason := 'users.' || lower(TG_OP);
 ELSIF TG_TABLE_NAME = 'student_profiles' THEN
   uid := COALESCE(b->>'user_id', a->>'user_id');
   IF TG_OP = 'UPDATE' AND ROW(a->>'department',a->>'academic_year',a->>'batch',a->>'section',a->>'academic_roll_number')
     IS NOT DISTINCT FROM ROW(b->>'department',b->>'academic_year',b->>'batch',b->>'section',b->>'academic_roll_number')
   THEN RETURN NULL; END IF;
   reason := 'student_profiles.' || lower(TG_OP);
 ELSE
   uid := COALESCE(b->>'student_id', a->>'student_id');
   reason := 'group_members.' || lower(TG_OP);
 END IF;
 INSERT INTO sheets_sync_outbox(user_id, reason) VALUES(uid, reason);
 RETURN NULL;
END
$fn$;
CREATE TRIGGER sheets_enqueue_users AFTER INSERT OR UPDATE OR DELETE ON users
 FOR EACH ROW EXECUTE FUNCTION sheets_enqueue();
CREATE TRIGGER sheets_enqueue_profiles AFTER INSERT OR UPDATE OR DELETE ON student_profiles
 FOR EACH ROW EXECUTE FUNCTION sheets_enqueue();
CREATE TRIGGER sheets_enqueue_members AFTER INSERT OR UPDATE OR DELETE ON assessment_group_members
 FOR EACH ROW EXECUTE FUNCTION sheets_enqueue();
CREATE FUNCTION sheets_group_rename() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
 IF OLD.name IS DISTINCT FROM NEW.name THEN
   INSERT INTO sheets_sync_outbox(user_id, reason)
   SELECT student_id, 'groups.rename' FROM assessment_group_members WHERE group_id = NEW.id;
 END IF;
 RETURN NULL;
END
$fn$;
CREATE TRIGGER sheets_enqueue_group_rename AFTER UPDATE ON assessment_student_groups
 FOR EACH ROW EXECUTE FUNCTION sheets_group_rename();
INSERT INTO sheets_sync_outbox(user_id, reason) SELECT id, 'migration' FROM users;
INSERT INTO sheets_sync_outbox(user_id, reason) SELECT user_id, 'migration' FROM sheets_sync_rows;
""")


def downgrade() -> None:
    # Removes only what this revision adds. Tracking rows are keyed differently before this revision, so they are
    # cleared (the next synchronisation rebuilds the sheet); sheets_sync_runs history is kept.
    op.execute("""
DROP TRIGGER IF EXISTS sheets_enqueue_group_rename ON assessment_student_groups;
DROP TRIGGER IF EXISTS sheets_enqueue_members ON assessment_group_members;
DROP TRIGGER IF EXISTS sheets_enqueue_profiles ON student_profiles;
DROP TRIGGER IF EXISTS sheets_enqueue_users ON users;
DROP FUNCTION IF EXISTS sheets_group_rename();
DROP FUNCTION IF EXISTS sheets_enqueue();
DROP TABLE IF EXISTS sheets_sync_outbox;
DELETE FROM sheets_sync_rows;
ALTER TABLE sheets_sync_rows DROP CONSTRAINT sheets_sync_rows_pkey;
ALTER TABLE sheets_sync_rows DROP COLUMN user_id;
ALTER TABLE sheets_sync_rows ADD PRIMARY KEY (member_id);
""")
