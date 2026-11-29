/**
 * Authorized file serving route.
 *
 * Private files require an authenticated session.
 * Public files (images marked as public) can be served without auth.
 *
 * Routes:
 *   GET /api/files/:scope/:key  - serve a file by storage key (private, requires auth)
 *   GET /api/public-media/:key  - serve a public community media file (no auth required)
 */

import express from 'express';
import { queryOne } from '../db.js';
import { sendStoredFile, resolveStoragePath } from '../storage.js';
import fs from 'node:fs';

const router = express.Router();

// ── Private file serving (requires authentication) ────────────────────────

/**
 * GET /api/files/:scope/:year/:filename
 * Serves a private uploaded file after checking the user is authenticated
 * and optionally owns the resource.
 */
router.get('/files/:year/:category/:filename', async (req, res) => {
  try {
    if (!req.session?.userId) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    // Reconstruct the storage key from path segments
    const { year, category, filename } = req.params;
    // Validate each segment to prevent traversal
    if (!/^\d{4}-\d{2}$/.test(year) || !/^[a-z0-9-]+$/.test(category) || filename.includes('/') || filename.includes('..')) {
      return res.status(400).json({ error: 'Invalid file path.' });
    }
    const storageKey = `${category}/${year}/${filename}`;

    // Look up the file record in the database
    const record = await queryOne(
      `SELECT id, storage_key, mime_type, original_name, owner_id, is_public
       FROM files
       WHERE storage_key = $1`,
      [storageKey]
    );

    if (!record) {
      return res.status(404).json({ error: 'File not found.' });
    }

    // Authorization check: must be owner, admin, or public file
    const isAdmin = req.session.role === 'admin';
    const isOwner = record.owner_id === req.session.userId;
    if (!record.is_public && !isAdmin && !isOwner) {
      return res.status(403).json({ error: 'Access denied.' });
    }

    await sendStoredFile(record, res, 'inline');
  } catch (error) {
    if (!res.headersSent) {
      res.status(500).json({ error: 'File could not be served.' });
    }
  }
});

// ── Community media serving (authenticated) ───────────────────────────────

/**
 * GET /api/media/:mediaId/:variant
 * Serves community media variants (original, thumbnail).
 * Requires authentication.
 */
router.get('/media/:mediaId/:variant', async (req, res) => {
  try {
    if (!req.session?.userId) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const { mediaId, variant } = req.params;
    if (!['original', 'thumbnail'].includes(variant)) {
      return res.status(400).json({ error: 'Invalid variant.' });
    }

    const record = await queryOne(
      `SELECT cmv.storage_key, cmv.mime_type, cm.owner_id
       FROM community_media_variants cmv
       JOIN community_media cm ON cm.id = cmv.media_id
       WHERE cmv.media_id = $1 AND cmv.variant = $2`,
      [mediaId, variant]
    );

    if (!record) {
      return res.status(404).json({ error: 'Media not found.' });
    }

    const fakeRecord = {
      storage_key: record.storage_key,
      mime_type: record.mime_type,
      original_name: `${mediaId}-${variant}`,
    };

    await sendStoredFile(fakeRecord, res, 'inline');
  } catch (error) {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Media could not be served.' });
    }
  }
});

export default router;
