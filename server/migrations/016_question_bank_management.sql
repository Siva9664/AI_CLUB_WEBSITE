-- Question bank import/export tracking
DROP TABLE IF EXISTS assessment_bank_imports CASCADE;
CREATE TABLE IF NOT EXISTS assessment_bank_imports (
  id TEXT PRIMARY KEY,
  bank_id TEXT NOT NULL REFERENCES assessment_banks(id) ON DELETE CASCADE,
  import_type TEXT NOT NULL CHECK(import_type IN ('csv','excel')),
  file_name TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  row_count INTEGER NOT NULL,
  valid_rows INTEGER NOT NULL,
  duplicate_rows INTEGER NOT NULL DEFAULT 0,
  rejected_rows INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed' CHECK(status IN ('pending','completed','failed')),
  imported_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX assessment_bank_imports_bank_idx ON assessment_bank_imports(bank_id);
CREATE INDEX assessment_bank_imports_created_idx ON assessment_bank_imports(created_at DESC);

-- Question bank statistics view support
DROP VIEW IF EXISTS assessment_bank_stats CASCADE;
CREATE OR REPLACE VIEW assessment_bank_stats AS
SELECT
  b.id,
  b.title,
  b.academic_year,
  b.batch,
  c.name AS category_name,
  COUNT(q.id) AS total_questions,
  COUNT(q.id) FILTER (WHERE q.review_status = 'approved') AS approved_count,
  COUNT(q.id) FILTER (WHERE q.review_status = 'pending') AS pending_count,
  COUNT(q.id) FILTER (WHERE q.review_status = 'rejected') AS rejected_count,
  COUNT(q.id) FILTER (WHERE q.review_status = 'archived') AS archived_count,
  COUNT(q.id) FILTER (WHERE q.difficulty = 'EASY') AS easy_count,
  COUNT(q.id) FILTER (WHERE q.difficulty = 'MEDIUM') AS medium_count,
  COUNT(q.id) FILTER (WHERE q.difficulty = 'HARD') AS hard_count
FROM assessment_banks b
LEFT JOIN assessment_bank_categories c ON b.category_id = c.id
LEFT JOIN assessment_bank_questions q ON b.id = q.bank_id
GROUP BY b.id, b.title, b.academic_year, b.batch, c.name;