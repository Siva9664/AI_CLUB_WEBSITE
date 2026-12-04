import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { audit, queryOne, queryRows, withTransaction, now, json } from '../db.js';
import { createSession, destroySession, requireUser, verifyPassword } from '../auth.js';
import { clearCsrfToken, issueCsrfToken } from '../csrf.js';
import { hashPassword } from '../passwords.js';
import { changePasswordSchema, loginSchema } from '../validation.js';

const router = Router();
const dummyPasswordHash = await hashPassword(crypto.randomUUID());

// Mark the request so rate limiters can skip counting it as a failure.
// A correct password with an inactive or demo-blocked account is NOT a brute-force
// failure — it must not exhaust the student's attempt budget.
const LOGIN_AUTH_OK = Symbol('login-auth-ok');
const LOGIN_RATE_KEY = Symbol('login-rate-key');

async function resolveLoginRateKey(req, res, next, expectedRole = null) {
  const identifier = String(req.body?.identifier || '').trim().toLowerCase().slice(0, 160);
  try {
    const matches = identifier ? await queryRows(
      `SELECT id FROM users
       WHERE (lower(member_id) = $1 OR lower(email) = $1)
         AND ($2::text IS NULL OR role = $2) LIMIT 2`,
      [identifier, expectedRole]
    ) : [];
    // Resolve member ID and email aliases to one account bucket. Unknown or
    // ambiguous identifiers use a stable digest of the submitted identifier.
    const canonical = matches.length === 1 ? `account:${matches[0].id}` : `identifier:${identifier || 'missing'}`;
    req[LOGIN_RATE_KEY] = crypto.createHash('sha256').update(canonical).digest('hex');
    next();
  } catch (error) { next(error); }
}

const accountLoginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skip: (req) => Boolean(req[LOGIN_AUTH_OK]),
  skipSuccessfulRequests: true,
  requestWasSuccessful: (req, res) => Boolean(req[LOGIN_AUTH_OK]) || res.statusCode < 400,
  keyGenerator: (req) => req[LOGIN_RATE_KEY] || 'missing-login-key',
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many failed sign-in attempts for this account. Try again in 15 minutes.' },
});
const ipLoginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  skip: (req) => Boolean(req[LOGIN_AUTH_OK]),
  skipSuccessfulRequests: true,
  requestWasSuccessful: (req, res) => Boolean(req[LOGIN_AUTH_OK]) || res.statusCode < 400,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many failed sign-in attempts from this network. Try again in 15 minutes.' },
});

router.get('/csrf', (req, res) => res.json({ csrfToken: issueCsrfToken(req, res) }));

async function login(req, res, next, expectedRole = null) {
  try {
    const input = loginSchema.parse(req.body);
    const normalized = input.identifier.toLowerCase();
    // Role and permissions come only from the stored account. Email and member
    // ID matching is case-insensitive; cross-account ambiguity fails closed.
    const matches = await queryRows(
      `SELECT * FROM users
       WHERE (lower(member_id) = $1 OR lower(email) = $1)
         AND ($2::text IS NULL OR role = $2) LIMIT 2`,
      [normalized, expectedRole]
    );
    const user = matches.length === 1 ? matches[0] : null;
    const passwordValid = await verifyPassword(input.password, user?.password_hash || dummyPasswordHash);
    // Public demo identities are never allowed on a production server.
    const valid = Boolean(
      user &&
      passwordValid &&
      !(process.env.NODE_ENV === 'production' && /^demo-/i.test(user.member_id))
    );
    if (!valid) {
      const identifierHash=crypto.createHash('sha256').update(normalized).digest('hex');
      await audit(null,'auth.login_failed','authentication',null,{identifierHash,expectedRole:expectedRole||'any'},null,'failure');
      return res.status(401).json({ error: 'The identifier or password is incorrect.' });
    }
    // Correct credentials but account is inactive — mark the request so the rate limiters
    // do not count this as a failed attempt. The student should not have their budget
    // depleted simply because an administrator has suspended their account.
    if (user.status !== 'active') {
      req[LOGIN_AUTH_OK] = true;
      await audit(user.id,'auth.login_blocked','user',user.id,{status:user.status},null,'blocked');
      return res.status(403).json({ error: 'This account is not active. Contact an administrator.' });
    }
    req[LOGIN_AUTH_OK] = true;
    await withTransaction(async tx=>{
      await tx.query('UPDATE users SET last_login_at = $1 WHERE id = $2',[now(),user.id]);
      await audit(user.id,'auth.login_succeeded','user',user.id,{role:user.role},tx);
    });
    await createSession(res, user.id, input.remember);
    res.json({ user: publicUser(user) });
  } catch (error) {
    next(error);
  }
}

router.post('/login', ipLoginLimit, (req,res,next)=>resolveLoginRateKey(req,res,next), accountLoginLimit, (req, res, next) => login(req, res, next));
// Compatibility API only; both routes share one attempt budget.
router.post('/admin/login', ipLoginLimit, (req,res,next)=>resolveLoginRateKey(req,res,next,'admin'), accountLoginLimit, (req, res, next) => login(req, res, next, 'admin'));

router.get('/me', requireUser, (req, res) => res.json({ user: req.user }));

router.post('/logout', async (req, res, next) => {
  try {
    const token=req.cookies?.aiclub_session;
    if(token){
      const tokenHash=crypto.createHash('sha256').update(token).digest('hex');
      const current=await queryOne('SELECT user_id FROM sessions WHERE token_hash = $1',[tokenHash]);
      if(current)await audit(current.user_id,'auth.logout','user',current.user_id,{});
    }
    await destroySession(req, res);
    clearCsrfToken(res);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.post('/change-password', requireUser, async (req, res, next) => {
  try {
    const input = changePasswordSchema.parse(req.body);
    const user = await queryOne('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    if (!user || !(await verifyPassword(input.currentPassword, user.password_hash))) {
      return res.status(400).json({ error: 'The current password is incorrect.', code: 'CURRENT_PASSWORD_INVALID' });
    }
    const time = now();
    const passwordHash = await hashPassword(input.newPassword);
    await withTransaction(async (tx) => {
      await tx.query(
        `UPDATE users SET password_hash = $1, must_change_password = FALSE,
         password_changed_at = $2, updated_at = $2 WHERE id = $3`,
        [passwordHash, time, req.user.id]
      );
      await tx.query('DELETE FROM sessions WHERE user_id = $1', [req.user.id]);
      await audit(req.user.id, 'auth.password_changed', 'user', req.user.id);
    });
    await createSession(res, req.user.id, false);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

function publicUser(user) {
  return {
    id: user.id,
    member_id: user.member_id,
    email: user.email,
    name: user.name,
    role: user.role,
    status: user.status,
    permissions: json(user.permissions, []),
    must_change_password: Boolean(user.must_change_password),
    roll_number: user.roll_number || null,
    department: user.department || '',
    academic_year: user.academic_year || null,
    avatar_url: user.avatar_file_id ? `/api/members/media/${user.avatar_file_id}` : null,
  };
}

export default router;
