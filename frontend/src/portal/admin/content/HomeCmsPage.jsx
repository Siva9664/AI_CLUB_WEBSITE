import { useState } from 'react';
import PortalHeading from '../../PortalHeading';
import PortalShell from '../../PortalShell';
import { Tabs } from '../../../ui';
import EntityManager from './EntityManager';
import SiteProfileEditor from './SiteProfileEditor';
import { ACHIEVEMENT_COLUMNS, ACHIEVEMENT_FIELDS, DOMAIN_FIELDS, FAQ_FIELDS, PERSON_COLUMNS, PERSON_FIELDS, PROJECT_COLUMNS, PROJECT_FIELDS } from './configs';

const TABS = [
  { value: 'site', label: 'Site profile' }, { value: 'domains', label: 'Research domains' }, { value: 'team', label: 'Team' }, { value: 'mentors', label: 'Mentors' },
  { value: 'projects', label: 'Projects' }, { value: 'achievements', label: 'Achievements' }, { value: 'faq', label: 'FAQ' },
];

export default function HomeCmsPage() {
  const [tab, setTab] = useState('site');
  const base = '/admin/content';
  return <PortalShell section="Content">
    <PortalHeading eyebrow="Content" title="Home page content" description="Site profile, vision, mission and objectives, research domains, team, mentors, projects, achievements, FAQ, contact and social links." />
    <div className="mb-4"><Tabs items={TABS} value={tab} onChange={setTab} label="Home page sections" asFilter /></div>
    {tab === 'site' && <SiteProfileEditor />}
    {tab === 'domains' && <EntityManager endpoint={`${base}/domains`} noun="Research domain" fields={DOMAIN_FIELDS} reorderable />}
    {tab === 'team' && <EntityManager endpoint={`${base}/team`} noun="Team member" fields={PERSON_FIELDS} columns={PERSON_COLUMNS} nameKey="name" reorderable />}
    {tab === 'mentors' && <EntityManager endpoint={`${base}/mentors`} noun="Mentor" fields={PERSON_FIELDS} columns={PERSON_COLUMNS} nameKey="name" reorderable />}
    {tab === 'projects' && <EntityManager endpoint={`${base}/projects`} noun="Project" fields={PROJECT_FIELDS} columns={PROJECT_COLUMNS} reorderable />}
    {tab === 'achievements' && <EntityManager endpoint={`${base}/achievements`} noun="Achievement" fields={ACHIEVEMENT_FIELDS} columns={ACHIEVEMENT_COLUMNS} />}
    {tab === 'faq' && <EntityManager endpoint={`${base}/faq`} noun="FAQ entry" plural="FAQ entries" fields={FAQ_FIELDS} nameKey="question" reorderable />}
  </PortalShell>;
}
