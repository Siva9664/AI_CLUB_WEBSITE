/**
 * PostgreSQL database backup using pg_dump.
 *
 * Usage:
 *   node --env-file=.env.development server/scripts/backup-database.js
 *
 * Creates a compressed, timestamped SQL dump in BACKUP_DIRECTORY.
 * Verifies the dump file exists and is non-empty after creation.
 *
 * To restore a backup:
 *   psql "$DATABASE_URL" < backup-file.sql
 */

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error('DATABASE_URL is required. Set it in your environment file.');
}

const backupDir = path.resolve(
  process.env.BACKUP_DIRECTORY ||
  process.env.MIGRATION_BACKUP_DIR ||
  './server/data/backups'
);
fs.mkdirSync(backupDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
const suffix = crypto.randomBytes(4).toString('hex');
const backupFile = path.join(backupDir, `pg-backup-${stamp}-${suffix}.sql`);

console.log(`Starting PostgreSQL backup...`);
console.log(`  Source: ${DATABASE_URL.replace(/:\/\/[^@]*@/, '://***@')}`);
console.log(`  Target: ${backupFile}`);

try {
  // Use pg_dump to create a plain SQL backup
  execFileSync('pg_dump', [
    '--no-password',
    '--format=plain',
    '--file', backupFile,
    DATABASE_URL,
  ], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, PGPASSWORD: new URL(DATABASE_URL).password || '' },
  });
} catch (error) {
  throw new Error(`pg_dump failed: ${error.message}`);
}

// Verify the backup file was created and is non-empty
const stat = fs.statSync(backupFile);
if (!stat || stat.size === 0) {
  throw new Error('Backup file is empty. Backup may have failed.');
}

// Compute SHA-256 checksum for integrity verification
const checksum = crypto
  .createHash('sha256')
  .update(fs.readFileSync(backupFile))
  .digest('hex');

// Write checksum file
const checksumFile = backupFile + '.sha256';
fs.writeFileSync(checksumFile, `${checksum}  ${path.basename(backupFile)}\n`);

const report = {
  backupFile,
  checksumFile,
  sizeBytes: stat.size,
  sha256: checksum,
  timestamp: new Date().toISOString(),
  databaseUrl: DATABASE_URL.replace(/:\/\/[^@]*@/, '://***@'),
};

console.log('\nBackup completed successfully:');
console.log(JSON.stringify(report, null, 2));
console.log('\nTo restore this backup:');
console.log(`  psql "$DATABASE_URL" < "${backupFile}"`);

// Apply retention policy: keep last N backups (default 30)
const retainCount = Number(process.env.BACKUP_RETAIN_COUNT || 30);
const allBackups = fs.readdirSync(backupDir)
  .filter(f => f.startsWith('pg-backup-') && f.endsWith('.sql'))
  .sort()
  .reverse();

if (allBackups.length > retainCount) {
  const toDelete = allBackups.slice(retainCount);
  for (const file of toDelete) {
    const full = path.join(backupDir, file);
    fs.unlinkSync(full);
    const checksumFull = full + '.sha256';
    if (fs.existsSync(checksumFull)) fs.unlinkSync(checksumFull);
    console.log(`Removed old backup: ${file}`);
  }
}
