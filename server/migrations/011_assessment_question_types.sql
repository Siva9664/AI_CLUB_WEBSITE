-- Additional question metadata preserves legacy MCQ/coding rows and constraints.
ALTER TABLE assessments ADD COLUMN assessment_type TEXT NOT NULL DEFAULT '';
ALTER TABLE assessment_bank_questions ADD COLUMN question_type TEXT NOT NULL DEFAULT '';
ALTER TABLE assessment_bank_questions ADD COLUMN correct_options_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(correct_options_json));
ALTER TABLE assessment_bank_questions ADD COLUMN model_answer TEXT NOT NULL DEFAULT '';
ALTER TABLE assessment_bank_questions ADD COLUMN negative_points REAL NOT NULL DEFAULT 0 CHECK(negative_points>=0);
ALTER TABLE assessment_questions ADD COLUMN question_type TEXT NOT NULL DEFAULT '';
ALTER TABLE assessment_questions ADD COLUMN correct_options_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(correct_options_json));
ALTER TABLE assessment_questions ADD COLUMN model_answer TEXT NOT NULL DEFAULT '';
ALTER TABLE assessment_questions ADD COLUMN negative_points REAL NOT NULL DEFAULT 0 CHECK(negative_points>=0);
ALTER TABLE assessment_answers ADD COLUMN selected_options_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(selected_options_json));
ALTER TABLE assessment_answers ADD COLUMN deducted_points REAL NOT NULL DEFAULT 0 CHECK(deducted_points>=0);
