import { describe, expect, it } from 'vitest';
import { ADMIN, STUDENT } from '../test/utils';
import { navigationFor, requirementFor, primaryRouteFor } from './navigation';

const labels = (groups) => groups.flatMap((group) => group.items.map((item) => item.label));

describe('portal navigation', () => {
  it('students see exactly the student items, with Assessments only when eligible', () => {
    expect(labels(navigationFor(STUDENT))).toEqual(['Dashboard', 'Community', 'Explore', 'My Account']);
    expect(labels(navigationFor(STUDENT, { showAssessments: true }))).toEqual(['Dashboard', 'Assessments', 'Community', 'Explore', 'My Account']);
  });

  it('a super admin sees every admin section', () => {
    const items = labels(navigationFor(ADMIN));
    expect(items).toContain('Assessments');
    expect(items).toContain('Administration');
    expect(items).toContain('Website Management');
    expect(items).toHaveLength(8);
  });

  it('a limited admin sees only permitted items and no empty groups', () => {
    const groups = navigationFor({ ...ADMIN, permissions: ['content:news', 'contact:manage'] });
    expect(labels(groups)).toEqual(['Dashboard', 'News', 'Communications']);
    expect(groups.map((group) => group.label)).toEqual(['Administration']);
  });

  it('route requirements match the sidebar', () => {
    expect(requirementFor('/admin/backups')).toEqual(['backup:run', 'backup:recover', 'backup:manage']);
    expect(requirementFor('/admin/dashboard')).toBeUndefined();
    expect(requirementFor('/admin/contact-enquiries')).toEqual(['contact:manage']);
    expect(requirementFor('/admin/question-banks')).toEqual(['question-banks:manage', 'question-banks:approve', 'assessments:manage']);
  });

  it('highlights the parent workspace when a protected detail route is open', () => {
    expect(primaryRouteFor('/admin/question-banks/a1')).toBe('/admin/assessment-center');
    expect(primaryRouteFor('/admin/contact-enquiries/e1')).toBe('/admin/communications');
    expect(primaryRouteFor('/student/history')).toBe('/student/account');
    expect(primaryRouteFor('/student/gallery')).toBe('/student/explore');
    expect(primaryRouteFor('/student/assessments/a1')).toBe('/student/assessments');
    expect(primaryRouteFor('/admin/dashboard')).toBe('/admin/dashboard');
  });
});
