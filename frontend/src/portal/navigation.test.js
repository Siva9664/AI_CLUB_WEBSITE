import { describe, expect, it } from 'vitest';
import { ADMIN, STUDENT } from '../test/utils';
import { navigationFor, requirementFor } from './navigation';

const labels = (groups) => groups.flatMap((group) => group.items.map((item) => item.label));

describe('portal navigation', () => {
  it('students see exactly the student items, with Assessments only when eligible', () => {
    expect(labels(navigationFor(STUDENT))).toEqual(['Dashboard', 'Profile', 'History', 'Community', 'News', 'Gallery', 'Achievements', 'Notifications', 'Settings']);
    expect(labels(navigationFor(STUDENT, { showAssessments: true }))).toEqual(['Dashboard', 'Profile', 'Assessments', 'History', 'Community', 'News', 'Gallery', 'Achievements', 'Notifications', 'Settings']);
  });

  it('a super admin sees every admin section', () => {
    const items = labels(navigationFor(ADMIN));
    expect(items).toContain('Question Banks');
    expect(items).toContain('Backup/Restore');
    expect(items).toContain('Audit Logs');
    expect(items).toHaveLength(24);
  });

  it('a limited admin sees only permitted items and no empty groups', () => {
    const groups = navigationFor({ ...ADMIN, permissions: ['content:news', 'contact:manage'] });
    expect(labels(groups)).toEqual(['Dashboard', 'News', 'Contact Enquiries']);
    expect(groups.map((group) => group.label)).toEqual(['Overview', 'Website']);
  });

  it('route requirements match the sidebar', () => {
    expect(requirementFor('/admin/backups')).toEqual(['backup:manage']);
    expect(requirementFor('/admin/dashboard')).toBeUndefined();
  });
});
