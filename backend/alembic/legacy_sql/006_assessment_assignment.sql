-- Existing assessments retain their original year-based eligibility.
ALTER TABLE assessments ADD COLUMN assignment_mode TEXT NOT NULL DEFAULT 'legacy' CHECK(assignment_mode IN ('legacy','all','selected','filters'));
ALTER TABLE assessments ADD COLUMN assignment_filters JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE assessments ADD COLUMN category TEXT NOT NULL DEFAULT '';
ALTER TABLE assessments ADD COLUMN difficulty TEXT NOT NULL DEFAULT 'medium' CHECK(difficulty IN ('easy','medium','hard'));
CREATE TABLE assessment_assigned_students (
 assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
 student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 PRIMARY KEY(assessment_id,student_id)
);
CREATE INDEX assessment_assigned_student_idx ON assessment_assigned_students(student_id,assessment_id);
CREATE TABLE assessment_student_groups (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL,
 batch TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX assessment_student_groups_name_idx ON assessment_student_groups(lower(name));
CREATE TABLE assessment_group_members (
 group_id TEXT NOT NULL REFERENCES assessment_student_groups(id) ON DELETE CASCADE,
 student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 PRIMARY KEY(group_id,student_id)
);
