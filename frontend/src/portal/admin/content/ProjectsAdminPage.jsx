import PortalHeading from '../../PortalHeading';
import PortalShell from '../../PortalShell';
import EntityManager from './EntityManager';
import { PROJECT_COLUMNS, PROJECT_FIELDS } from './configs';

export default function ProjectsAdminPage() {
  return <PortalShell section="Projects">
    <PortalHeading eyebrow="Content" title="Projects" description="Showcase club projects on the website." />
    <EntityManager endpoint="/admin/content/projects" noun="Project" fields={PROJECT_FIELDS} columns={PROJECT_COLUMNS} reorderable />
  </PortalShell>;
}
