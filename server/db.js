import {
  pool,
  query,
  queryOne,
  queryRows,
  withTransaction,
  getClient,
  audit,
  cleanExpiredSessions,
  now,
  json,
  closePool,
} from './pg.js';

// PostgreSQL is the sole authoritative database for this application.
// This module re-exports the PostgreSQL connection pool helpers.
// All application code should import database utilities from this module.
// The application will fail to start if DATABASE_URL is not configured —
// see server/index.js and server/config.js for the startup guard.

export {
  pool,
  query,
  queryOne,
  queryRows,
  withTransaction,
  getClient,
  audit,
  cleanExpiredSessions,
  now,
  json,
  closePool,
};
