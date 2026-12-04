import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { audit, queryOne, queryRows, withTransaction, now } from '../db.js';
import { requirePasswordChanged, requireUser } from '../auth.js';
import { findStudentProfile, profileResponse, updateStudentProfile, ensureStudentProfile } from '../profiles.js';
import { studentProfileSchema } from '../validation.js';
import { profileImageMimeTypes, verifyProfileImage } from '../image-security.js';
import { deleteStoredFile, sendStoredFile, storeUpload } from '../storage.js';

const router = Router();
router.use(requireUser, requirePasswordChanged, (req, res, next) => {
  if (req.user.role !== 'student') return res.status(403).json({ error: 'Student access required.' });
  next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter(req, file, callback) {
    const allowed = profileImageMimeTypes.has(file.mimetype);
    callback(allowed ? null : new Error('Profile photos must be JPEG, PNG, or WebP images.'), allowed);
  },
});

router.get('/achievements', async (req, res, next) => {
  try {
    const items = await queryRows(
      `SELECT a.id, a.title, a.description, a.category, a.event_name, a.event_date,
          a.award_details, a.position, a.achievement_type,
          CASE WHEN f.is_public THEN f.public_url
            WHEN f.id IS NOT NULL AND own.student_id IS NOT NULL THEN '/api/students/achievement-files/' || f.id
            ELSE NULL END AS photo_url,
          f.mime_type AS photo_mime,
          EXISTS (
            SELECT 1 FROM achievement_students own
            WHERE own.achievement_id = a.id AND own.student_id = $1
          ) AS is_linked
       FROM achievements a
       LEFT JOIN files f ON f.id = a.file_id AND f.purpose = 'cms' AND f.kind = 'image'
       LEFT JOIN achievement_students own ON own.achievement_id = a.id AND own.student_id = $1
       WHERE a.status = 'published' AND (
         a.is_public = TRUE OR EXISTS (
           SELECT 1 FROM achievement_students own
           WHERE own.achievement_id = a.id AND own.student_id = $1
         )
       )
       ORDER BY a.event_date DESC NULLS LAST, a.created_at DESC`,
      [req.user.id]
    );
    res.json({ items });
  } catch (error) {
    next(error);
  }
});

router.get('/achievement-files/:id', async (req, res, next) => {
  try {
    const file = await queryOne(
      `SELECT f.* FROM files f
       JOIN achievements a ON a.file_id = f.id AND a.status = 'published'
       JOIN achievement_students own ON own.achievement_id = a.id AND own.student_id = $1
       WHERE f.id = $2 AND f.kind = 'image' AND f.purpose = 'cms'`,
      [req.user.id, req.params.id]
    );
    if (!file) return res.status(404).json({ error: 'Achievement image not found.' });
    res.setHeader('Cache-Control', 'private, no-store');
    await sendStoredFile(file, res, 'inline');
  } catch (error) {
    next(error);
  }
});

router.get('/me/profile', async (req, res, next) => {
  try {
    await ensureStudentProfile(req.user.id);
    const row = await findStudentProfile(req.user.id);
    res.json({ profile: await profileResponse(row, { includeEmail: true }) });
  } catch (error) {
    next(error);
  }
});

router.patch('/me/profile', async (req, res, next) => {
  try {
    const input = studentProfileSchema.parse(req.body);
    await withTransaction(async (tx) => {
      await updateStudentProfile(req.user.id, input, now(), tx);
      await audit(req.user.id, 'profile.updated', 'student-profile', req.user.id, {
        fields: ['department', 'academicYear', 'githubUrl', 'linkedinUrl', 'hackerrankUrl', 'description', 'skills'],
      });
    });
    const updated = await findStudentProfile(req.user.id);
    res.json({ profile: await profileResponse(updated, { includeEmail: true }) });
  } catch (error) {
    next(error);
  }
});

router.post('/me/profile-photo', upload.single('photo'), async (req, res, next) => {
  let saved;
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose a profile photo.' });
    const verified = verifyProfileImage(req.file);
    saved = await storeUpload(req.file, { prefix: 'profile-avatars', extension: verified.extension });
    const id = crypto.randomUUID();
    const time = now();
    await ensureStudentProfile(req.user.id, time);
    const old = await queryOne(
      `SELECT f.* FROM student_profiles p
       LEFT JOIN files f ON f.id = p.avatar_file_id WHERE p.user_id = $1`,
      [req.user.id]
    );
    await withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO files
         (id, original_name, stored_name, mime_type, size, storage_key, public_url, kind, is_public, created_at, updated_at, uploaded_by, purpose)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, FALSE, $9, $9, $10, 'profile-avatar')`,
        [
          id,
          req.file.originalname,
          saved.storedName,
          verified.mimeType,
          req.file.size,
          saved.storageKey,
          `/api/members/media/${id}`,
          'image',
          time,
          req.user.id,
        ]
      );
      await tx.query('UPDATE student_profiles SET avatar_file_id = $1, updated_at = $2 WHERE user_id = $3', [id, time, req.user.id]);
      if (old?.id) await tx.query('DELETE FROM files WHERE id = $1', [old.id]);
      await audit(req.user.id, 'profile.photo_updated', 'student-profile', req.user.id, { fileId: id });
    });
    if (old?.id) deleteStoredFile(old).catch((error) => console.error('Unable to remove replaced profile photo.', error));
    res.status(201).json({ avatarUrl: `/api/members/media/${id}` });
  } catch (error) {
    if (saved) deleteStoredFile({ storage_key: saved.storageKey }).catch(() => {});
    next(error);
  }
});

router.delete('/me/profile-photo', async (req, res, next) => {
  try {
    const old = await queryOne(
      `SELECT f.* FROM student_profiles p
       JOIN files f ON f.id = p.avatar_file_id WHERE p.user_id = $1`,
      [req.user.id]
    );
    if (!old) return res.status(204).end();
    await withTransaction(async (tx) => {
      await tx.query('UPDATE student_profiles SET avatar_file_id = NULL, updated_at = $1 WHERE user_id = $2', [now(), req.user.id]);
      await tx.query('DELETE FROM files WHERE id = $1', [old.id]);
      await audit(req.user.id, 'profile.photo_removed', 'student-profile', req.user.id);
    });
    await deleteStoredFile(old);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.use((error, req, res, next) => {
  if (error instanceof ZodError) return res.status(400).json({ error: 'Please correct the profile fields.', issues: error.issues });
  if (error instanceof multer.MulterError) {
    return res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Profile photos must be 5 MB or smaller.' : error.message });
  }
  if (error?.code === 'INVALID_PROFILE_IMAGE' || error?.message?.startsWith('Profile photos must')) {
    return res.status(400).json({ error: error.message });
  }
  next(error);
});

export default router;
