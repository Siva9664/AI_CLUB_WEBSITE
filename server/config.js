/**
 * Centralized application configuration.
 *
 * All environment variables are read and validated here at startup.
 * The application will refuse to start if required variables are absent.
 * Import this module wherever configuration values are needed.
 */

function require_env(name, description) {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing required environment variable: ${name}\n` +
      `  Description: ${description}\n` +
      `  Set this value in your environment file or system environment.`
    );
  }
  return value;
}

function optional_env(name, defaultValue = '') {
  return process.env[name] || defaultValue;
}

function optional_int(name, defaultValue) {
  const raw = process.env[name];
  if (!raw) return defaultValue;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Environment variable ${name} must be a non-negative number, got: ${raw}`);
  }
  return parsed;
}

// ── Validate at import time ────────────────────────────────────────────────

// Skip full validation in test mode — the test runner injects DATABASE_URL.
const isTest = process.env.NODE_ENV === 'test' || process.env.AI_CLUB_ISOLATED_TEST === '1';

const NODE_ENV   = optional_env('NODE_ENV', 'development');
const isProduction = NODE_ENV === 'production';

const DATABASE_URL = isTest
  ? optional_env('DATABASE_URL', '')
  : require_env('DATABASE_URL', 'PostgreSQL connection string, e.g. postgresql://user:pass@localhost:5432/aiclub_db');

// In production, enforce a real session secret — do not use defaults.
let SESSION_SECRET;
if (isProduction) {
  SESSION_SECRET = require_env('SESSION_SECRET', 'Secret key for signing session cookies (min 32 chars)');
  if (SESSION_SECRET.length < 32) {
    throw new Error('SESSION_SECRET must be at least 32 characters long in production.');
  }
} else {
  SESSION_SECRET = optional_env('SESSION_SECRET', 'dev-only-insecure-secret-change-in-production');
}

const config = Object.freeze({
  NODE_ENV,
  isProduction,
  isDevelopment: NODE_ENV === 'development',
  isTest,

  // Server
  PORT: optional_int('PORT', 3002),
  APP_URL: optional_env('APP_URL', ''),
  ALLOWED_ORIGINS: optional_env('ALLOWED_ORIGINS', 'http://127.0.0.1:5174,http://localhost:5174'),

  // Database
  DATABASE_URL,
  DATABASE_SSL: optional_env('DATABASE_SSL', 'false'),
  PG_POOL_MAX: optional_int('PG_POOL_MAX', isProduction ? 50 : 10),

  // Storage — local filesystem
  STORAGE_ROOT: optional_env(
    'STORAGE_ROOT',
    isProduction
      ? '/srv/ai-club/storage'
      : './server/data/local-storage'
  ),
  MAX_UPLOAD_BYTES: optional_int('MAX_UPLOAD_BYTES', 104_857_600), // 100 MB default

  // Session
  SESSION_SECRET,

  // Logging and backup
  LOG_DIRECTORY: optional_env('LOG_DIRECTORY', isProduction ? '/var/log/ai-club' : './server/data/logs'),
  BACKUP_DIRECTORY: optional_env('BACKUP_DIRECTORY', isProduction ? '/srv/ai-club/backups' : './server/data/backups'),

  // Bootstrap accounts (optional — only used if accounts don't exist)
  BOOTSTRAP_ADMIN_ID:       optional_env('BOOTSTRAP_ADMIN_ID',       optional_env('ADMIN_BOOTSTRAP_ID', '')),
  BOOTSTRAP_ADMIN_EMAIL:    optional_env('BOOTSTRAP_ADMIN_EMAIL',    optional_env('ADMIN_BOOTSTRAP_EMAIL', '')),
  BOOTSTRAP_ADMIN_NAME:     optional_env('BOOTSTRAP_ADMIN_NAME',     'Club Administrator'),
  BOOTSTRAP_ADMIN_PASSWORD: optional_env('BOOTSTRAP_ADMIN_PASSWORD', optional_env('ADMIN_BOOTSTRAP_PASSWORD', '')),

  BOOTSTRAP_STUDENT_ID:       optional_env('BOOTSTRAP_STUDENT_ID', ''),
  BOOTSTRAP_STUDENT_EMAIL:    optional_env('BOOTSTRAP_STUDENT_EMAIL', ''),
  BOOTSTRAP_STUDENT_NAME:     optional_env('BOOTSTRAP_STUDENT_NAME', ''),
  BOOTSTRAP_STUDENT_PASSWORD: optional_env('BOOTSTRAP_STUDENT_PASSWORD', ''),

  // Demo mode — only allowed in development
  AI_CLUB_DEMO_MODE: optional_env('AI_CLUB_DEMO_MODE', ''),

  // Media fallback for homepage videos when stored locally
  MEDIA_FALLBACK_BASE_URL: optional_env('MEDIA_FALLBACK_BASE_URL', ''),
});

export default config;
