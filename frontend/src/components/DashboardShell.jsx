import PortalShell from '../portal/PortalShell';

/**
 * Compatibility wrapper: existing portal pages render inside the new role-based
 * PortalShell. Their legacy stylesheet is scoped to the `.dash-legacy` wrapper.
 */
export default function DashboardShell({ section = 'Overview', children }) {
  return <PortalShell section={section} legacy>{children}</PortalShell>;
}
