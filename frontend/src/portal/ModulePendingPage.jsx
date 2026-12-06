import { PlugZap } from 'lucide-react';
import { Card } from '../ui';
import PortalShell from './PortalShell';

/**
 * Clearly labelled placeholder for a module whose screen is still being
 * connected to the API. Shows no numbers or sample data.
 */
export default function ModulePendingPage({ title, description, endpoints = [] }) {
  return <PortalShell section={title}>
    <header className="mb-6"><h1 className="m-0 text-3xl">{title}</h1>{description && <p className="mb-0 mt-2 max-w-2xl text-muted">{description}</p>}</header>
    <Card className="grid max-w-2xl gap-3 p-6">
      <span className="grid h-11 w-11 place-items-center rounded-xl bg-surface-2 text-link" aria-hidden="true"><PlugZap size={20} /></span>
      <h2 className="m-0 text-lg">This module is being connected</h2>
      <p className="m-0 text-sm text-muted">The screen for this module has not been connected to the platform API yet. No data is shown here until it is.</p>
      {endpoints.length > 0 && <p className="m-0 text-xs text-subtle">API: {endpoints.join(', ')}</p>}
    </Card>
  </PortalShell>;
}
