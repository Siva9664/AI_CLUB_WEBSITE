import PortalHeading from '../../PortalHeading';
import PortalShell from '../../PortalShell';
import EntityManager from './EntityManager';
import { EVENT_COLUMNS, EVENT_FIELDS, EVENT_FILTERS } from './configs';

export default function EventsAdminPage() {
  return <PortalShell section="Events">
    <PortalHeading eyebrow="Content" title="Events" description="Create, publish, archive and restore club events. Every administrator with event access can manage any event." />
    <EntityManager endpoint="/admin/content/events" noun="Event" fields={EVENT_FIELDS} columns={EVENT_COLUMNS} filters={EVENT_FILTERS} />
  </PortalShell>;
}
