/**
 * Local filesystem storage service.
 *
 * All uploaded files are stored on the local hard disk under STORAGE_ROOT.
 * No cloud storage dependencies — no AWS S3 SDK required.
 *
 * Directory structure under STORAGE_ROOT:
 *   images/        - general images
 *   profiles/      - member profile pictures
 *   events/        - event images
 *   gallery/       - gallery images
 *   news/          - news images
 *   documents/     - documents (PDF, DOCX, XLSX, etc.)
 *   certificates/  - issued certificates
 *   uploads/       - raw/misc uploads
 *
 * Security:
 *   - Directory traversal prevention (resolved path must stay inside STORAGE_ROOT)
 *   - Unique file identifiers (UUID + timestamp)
 *   - Secure file naming (no original filename in stored path)
 *   - MIME type allowlist validation
 *   - File signature (magic bytes) verification for images
 *   - File size limits enforced by upload middleware (see app.js)
 *   - Atomic write (write to .tmp, rename to final)
 *   - Safe deletion with existence check
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// ── Storage root ──────────────────────────────────────────────────────────

const STORAGE_ROOT = process.env.STORAGE_ROOT
  || (process.env.NODE_ENV === 'production'
    ? '/srv/ai-club/storage'
    : path.resolve('./server/data/local-storage'));

// Ensure root and sub-directories exist on startup
const SUBDIRS = ['images', 'profiles', 'events', 'gallery', 'news', 'documents', 'certificates', 'uploads'];
fs.mkdirSync(STORAGE_ROOT, { recursive: true });
for (const sub of SUBDIRS) {
  fs.mkdirSync(path.join(STORAGE_ROOT, sub), { recursive: true });
}

// Keep this for backward compat — old code may still use UPLOAD_DIR-based paths
const legacyUploadDir = process.env.UPLOAD_DIR || path.join('./server', 'member-platform-uploads');

export const storageMode = 'local-disk';

// ── MIME type allowlist ───────────────────────────────────────────────────

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml', 'image/avif',
  'video/mp4', 'video/webm', 'video/ogg',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',  // .docx
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',        // .xlsx
  'application/vnd.ms-excel',                                                  // .xls
  'text/plain', 'text/csv',
  'application/zip',
]);

// Magic bytes for image signature verification
const IMAGE_SIGNATURES = [
  { mime: 'image/jpeg',  bytes: [0xFF, 0xD8, 0xFF] },
  { mime: 'image/png',   bytes: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] },
  { mime: 'image/gif',   bytes: [0x47, 0x49, 0x46, 0x38] },
  { mime: 'image/webp',  bytes: [0x52, 0x49, 0x46, 0x46] }, // RIFF...WEBP
  { mime: 'image/avif',  bytes: [0x00, 0x00, 0x00] },        // box-based, loose check
];

// ── Helpers ───────────────────────────────────────────────────────────────

/**
 * Sanitize a category prefix to safe subdirectory name.
 */
function safeCategory(prefix) {
  const clean = String(prefix || 'uploads').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
  return SUBDIRS.includes(clean) ? clean : 'uploads';
}

/**
 * Derive file extension from original filename, clamped and sanitized.
 */
function extensionFor(originalname) {
  return path.extname(String(originalname || '')).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 12);
}

/**
 * Resolve an absolute path under STORAGE_ROOT and verify it stays inside.
 * Throws if the resolved path escapes the storage root (traversal prevention).
 */
export function resolveStoragePath(storageKey) {
  const target = path.resolve(STORAGE_ROOT, storageKey);
  const relative = path.relative(STORAGE_ROOT, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Invalid storage key: path traversal detected.');
  }
  return target;
}

/**
 * Backward-compat resolver for legacy upload paths (pre-STORAGE_ROOT migration).
 * Used by sendStoredFile when the record was stored before local-storage migration.
 */
function resolveLegacyPath(storageKey) {
  const target = path.resolve(legacyUploadDir, storageKey);
  const relative = path.relative(path.resolve(legacyUploadDir), target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Invalid legacy storage key: path traversal detected.');
  }
  return target;
}

/**
 * Classify a MIME type into a broad category for sub-directory routing.
 */
export function classifyMime(mime) {
  if (mime && mime.startsWith('image/')) return 'image';
  if (mime && mime.startsWith('video/')) return 'video';
  if ([
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'text/plain', 'text/csv',
  ].includes(mime)) return 'document';
  return 'other';
}

/**
 * Verify that file buffer begins with the expected magic bytes for the declared MIME type.
 * Only enforced for image types; other types pass through.
 */
function verifyFileSignature(buffer, mime) {
  if (!mime || !mime.startsWith('image/')) return; // only images checked
  const sig = IMAGE_SIGNATURES.find(s => s.mime === mime);
  if (!sig) return; // unknown image type — allow (SVG etc.)
  for (let i = 0; i < sig.bytes.length; i++) {
    if (buffer[i] !== sig.bytes[i]) {
      throw new Error(`File content does not match declared MIME type (${mime}). Upload rejected.`);
    }
  }
}

// ── Core API ──────────────────────────────────────────────────────────────

/**
 * Store an uploaded file on the local filesystem.
 *
 * @param {object} file  - Multer file object (file.buffer, file.originalname, file.mimetype)
 * @param {object} opts  - { prefix: 'images'|'profiles'|... , extension?: '.jpg' }
 * @returns {{ storedName, storageKey, publicUrl: '' }}
 */
export async function storeUpload(file, { prefix = 'uploads', extension } = {}) {
  const mime = file.mimetype || '';
  if (!ALLOWED_MIME_TYPES.has(mime)) {
    throw new Error(`File type not allowed: ${mime}`);
  }
  if (file.buffer) {
    verifyFileSignature(file.buffer, mime);
  }

  const category = safeCategory(prefix);
  const ext = extension || extensionFor(file.originalname) || '.bin';
  const year_month = new Date().toISOString().slice(0, 7); // YYYY-MM
  const uid = crypto.randomUUID();
  const storedName = `${Date.now()}-${uid}${ext}`;
  const relativeKey = path.join(category, year_month, storedName);

  // Ensure date-based subdirectory exists
  const absoluteDir = path.join(STORAGE_ROOT, category, year_month);
  fs.mkdirSync(absoluteDir, { recursive: true });

  const finalPath = path.join(absoluteDir, storedName);
  const tmpPath = finalPath + '.tmp';

  try {
    // Atomic write: write to .tmp then rename
    fs.writeFileSync(tmpPath, file.buffer, { flag: 'wx', mode: 0o640 });
    fs.renameSync(tmpPath, finalPath);
  } catch (error) {
    // Clean up temp file on failure
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    throw error;
  }

  return {
    storedName,
    storageKey: relativeKey,
    publicUrl: '',
  };
}

/**
 * Stream a stored file to an Express response.
 * Caller is responsible for authorization before calling this function.
 *
 * @param {object} record  - Database file record (mime_type, original_name, storage_key)
 * @param {object} res     - Express response
 * @param {string} disposition - 'inline' or 'attachment'
 */
export async function sendStoredFile(record, res, disposition = 'inline') {
  res.setHeader('Content-Type', record.mime_type);
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename*=UTF-8''${encodeURIComponent(record.original_name)}`
  );
  // Prevent browsers from executing uploaded content
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // Try new STORAGE_ROOT path first, fall back to legacy UPLOAD_DIR path
  let absolutePath;
  try {
    absolutePath = resolveStoragePath(record.storage_key);
    if (!fs.existsSync(absolutePath)) {
      absolutePath = resolveLegacyPath(record.storage_key);
    }
  } catch {
    absolutePath = resolveLegacyPath(record.storage_key);
  }

  return new Promise((resolve, reject) => {
    res.sendFile(absolutePath, { dotfiles: 'deny' }, error => {
      if (error) reject(error); else resolve();
    });
  });
}

/**
 * Delete a stored file from the local filesystem.
 *
 * @param {object} record  - Database file record (storage_key)
 */
export async function deleteStoredFile(record) {
  let deleted = false;

  // Try STORAGE_ROOT path
  try {
    const target = resolveStoragePath(record.storage_key);
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
      deleted = true;
    }
  } catch { /* invalid key — skip */ }

  // Try legacy path
  if (!deleted) {
    try {
      const target = resolveLegacyPath(record.storage_key);
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    } catch { /* ignore */ }
  }
}

/**
 * Returns an empty string — maintained for API compatibility.
 * Previously returned a signed S3 URL; local files are served via /api/files/:key
 */
export async function getStoredObjectUrl(_key, _expiresIn = 3600) {
  return '';
}

/**
 * Utility: get approximate disk usage of the storage directory (bytes).
 */
export function getStorageStats() {
  let totalBytes = 0;
  let fileCount = 0;

  function walk(dir) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        try {
          totalBytes += fs.statSync(full).size;
          fileCount++;
        } catch { /* skip */ }
      }
    }
  }

  walk(STORAGE_ROOT);
  return { totalBytes, fileCount, storageRoot: STORAGE_ROOT };
}

/**
 * Utility: list all storage keys currently on disk (for orphan detection).
 * Returns an array of relative paths from STORAGE_ROOT.
 */
export function listAllStoredKeys() {
  const keys = [];

  function walk(dir, relative) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const name = entry.name;
      const rel = relative ? `${relative}/${name}` : name;
      if (entry.isDirectory()) {
        walk(path.join(dir, name), rel);
      } else if (entry.isFile()) {
        keys.push(rel);
      }
    }
  }

  walk(STORAGE_ROOT, '');
  return keys;
}
