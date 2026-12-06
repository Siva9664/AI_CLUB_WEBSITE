// Presentation-only permission checks. The backend remains the only
// authorization authority; these helpers just decide what to show.
// Vocabulary mirrors backend/app/core/permissions.py.
export const SUPER_ADMIN = 'platform:super-admin';

export const P = Object.freeze({
  SUPER_ADMIN,
  ADMINS: 'admins:manage',
  ROLES: 'roles:manage',
  STUDENTS: 'users:manage-students',
  SITE: 'content:site',
  ABOUT: 'content:about',
  EVENTS: 'content:events',
  PROJECTS: 'content:projects',
  GALLERY: 'content:gallery',
  NEWS: 'content:news',
  AWARDS: 'awards:verify',
  ANNOUNCEMENTS: 'announcements:manage',
  CONTACT: 'contact:manage',
  MEDIA: 'media:manage',
  QB_MANAGE: 'question-banks:manage',
  QB_APPROVE: 'question-banks:approve',
  ASSESS_MANAGE: 'assessments:manage',
  ASSESS_MONITOR: 'assessments:monitor',
  ASSESS_GRADE: 'assessments:grade',
  ASSESS_RELEASE: 'assessments:release',
  ANALYTICS: 'analytics:read',
  REPORTS: 'reports:export',
  MODERATE: 'community:moderate',
  NOTIFY: 'notifications:send',
  EMAIL: 'email:manage',
  AUDIT: 'audit:read',
  SETTINGS: 'settings:manage',
  BACKUP: 'backup:manage',
  BACKUP_RUN: 'backup:run',
  BACKUP_RECOVER: 'backup:recover',
  HEALTH: 'system:health',
});

export function permissionList(user) {
  return Array.isArray(user?.permissions) ? user.permissions : [];
}

export function hasPermission(user, permission) {
  if (user?.role !== 'admin') return false;
  const granted = permissionList(user);
  if (granted.includes(SUPER_ADMIN) || granted.includes(permission)) return true;
  const separator = permission.indexOf(':');
  return separator > 0 && granted.includes(`${permission.slice(0, separator)}:*`);
}

/** `required` may be undefined (always allowed), a string, or an any-of array. */
export function allowed(user, required) {
  if (!required || (Array.isArray(required) && required.length === 0)) return true;
  const list = Array.isArray(required) ? required : [required];
  return list.some((permission) => hasPermission(user, permission));
}
