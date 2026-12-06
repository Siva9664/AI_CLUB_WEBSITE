import PortalHeading from '../../PortalHeading';
import PortalShell from '../../PortalShell';
import EntityManager from './EntityManager';
import { ACHIEVEMENT_COLUMNS, ACHIEVEMENT_FIELDS } from './configs';

export default function AchievementsAdminPage() {
  return <PortalShell section="Achievements">
    <PortalHeading eyebrow="Content" title="Achievements" description="Record and publish club and student achievements." />
    <EntityManager endpoint="/admin/content/achievements" noun="Achievement" fields={ACHIEVEMENT_FIELDS} columns={ACHIEVEMENT_COLUMNS} />
  </PortalShell>;
}
