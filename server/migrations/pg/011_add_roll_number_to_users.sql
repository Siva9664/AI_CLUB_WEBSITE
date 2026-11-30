-- 011_add_roll_number_to_users.sql
-- Add nullable roll_number column to users table with unique constraint
ALTER TABLE users
ADD COLUMN roll_number VARCHAR(20) UNIQUE;
