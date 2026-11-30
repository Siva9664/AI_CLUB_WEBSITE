import { Router } from 'express';
import { queryOne } from '../db.js';
import { requirePasswordChanged, requireUser } from '../auth.js';
import { sendStoredFile } from '../storage.js';

const router = Router();
router.use(requireUser, requirePasswordChanged);

router.get('/media/:id', async (req, res, next) => {
  try {
    const record = await queryOne(
      `SELECT f.* FROM files f
       JOIN student_profiles p ON p.avatar_file_id = f.id
       JOIN users u ON u.id = p.user_id
       WHERE f.id = $1 AND f.is_public = FALSE AND f.purpose = 'profile-avatar'
         AND u.role = 'student' AND u.status = 'active'`,
      [req.params.id]
    );
    if (!record) return res.status(404).json({ error: 'Profile photo not found.' });
    res.setHeader('Cache-Control', 'private, no-store');
    await sendStoredFile(record, res, 'inline');
  } catch (error) {
    next(error);
  }
});

export default router;
