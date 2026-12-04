import crypto from 'node:crypto';
import { query, now, withTransaction, json } from './db.js';
import { hashPassword } from './passwords.js';
import { PERMISSIONS } from './permissions.js';

async function ensureUser({ memberId, email, name, password, role }) {
  if (!memberId || !memberId.trim() || memberId.length > 80) throw new Error('Invalid bootstrap member identifier.');
  if (role === 'admin' && (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new Error('Bootstrap administrator requires a separate valid email.');
  const normalizedId = memberId.toLowerCase();
  const normalizedEmail = email ? email.toLowerCase() : null;
  return withTransaction(async tx => {
    // Serialize bootstrap against concurrent identity writes. Unique indexes
    // also enforce case-insensitive member ID and email uniqueness.
    await tx.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
    const matches = await tx.queryRows(
      'SELECT id, member_id, email, role, status, permissions FROM users WHERE lower(member_id) IN ($1,$2) OR lower(email) IN ($1,$2)',
      [normalizedId, normalizedEmail]
    );
    if (matches.length) {
      const existing = matches[0];
      const compatible = matches.length === 1 &&
        existing.member_id.toLowerCase() === normalizedId &&
        (existing.email || '').toLowerCase() === (normalizedEmail || '') &&
        existing.role === role && existing.status === 'active' &&
        (role !== 'admin' || json(existing.permissions, []).includes(PERMISSIONS.SUPER_ADMIN));
      if (!compatible) throw new Error('Bootstrap identity conflict; no account was modified.');
      return existing.id;
    }
    if (!password) throw new Error('A bootstrap password is required to create the account.');
    if (password.length < (process.env.NODE_ENV === 'production' ? 12 : 8) || password.length > 200) throw new Error('Invalid bootstrap password length.');
    const id = crypto.randomUUID();
    const time = now();
    await tx.query(
      'INSERT INTO users (id, member_id, email, name, password_hash, role, status, permissions, must_change_password, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)',
      [id, memberId, email, name, await hashPassword(password), role, 'active',
       JSON.stringify(role === 'admin' ? [PERMISSIONS.SUPER_ADMIN] : []), role === 'admin', time]
    );
    return id;
  });
}

async function ensureSettings(adminId) {
  const time = now();
  const values = {
    'site.name': 'AI Club · Sri Shakthi',
    'announcement.enabled': false,
    'announcement.text': '',
    'banner.enabled': false,
    'banner.text': '',
  };
  for (const [key, value] of Object.entries(values)) {
    await query(
      `INSERT INTO settings (key, value, is_public, updated_at, updated_by)
       VALUES ($1, $2, TRUE, $3, $4)
       ON CONFLICT (key) DO NOTHING`,
      [key, JSON.stringify(value), time, adminId]
    );
  }
}

export async function seedDatabase() {
  const adminPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD || process.env.BOOTSTRAP_ADMIN_PASSWORD || '';
  const studentPassword = process.env.BOOTSTRAP_STUDENT_PASSWORD || '';

  const adminId = await ensureUser({
    memberId: process.env.ADMIN_BOOTSTRAP_ID || process.env.BOOTSTRAP_ADMIN_ID || 'ADMIN-01',
    email: process.env.ADMIN_BOOTSTRAP_EMAIL || process.env.BOOTSTRAP_ADMIN_EMAIL || 'admin@srishakthi.ac.in',
    name: process.env.BOOTSTRAP_ADMIN_NAME || 'Club Administrator',
    password: adminPassword,
    role: 'admin',
  });

  if (studentPassword) {
    const memberId=process.env.BOOTSTRAP_STUDENT_ID;
    const email=process.env.BOOTSTRAP_STUDENT_EMAIL;
    const name=process.env.BOOTSTRAP_STUDENT_NAME;
    if (!memberId || !email || !name) throw new Error('A bootstrap student requires explicit member ID, email, and name values.');
    await ensureUser({
      memberId,
      email,
      name,
      password: studentPassword,
      role: 'student',
    });
  }

  await ensureSettings(adminId);
}
