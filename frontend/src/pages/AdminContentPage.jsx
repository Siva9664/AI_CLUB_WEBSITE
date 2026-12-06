import AnnouncementsAdminPage from '../portal/admin/content/AnnouncementsAdminPage';
import EventsAdminPage from '../portal/admin/content/EventsAdminPage';
import HomeCmsPage from '../portal/admin/content/HomeCmsPage';
import ProjectsAdminPage from '../portal/admin/content/ProjectsAdminPage';

/** Route adapter: the existing /admin/content, /admin/events, /admin/projects and /admin/announcements routes render the /api/v1 pages. */
export default function AdminContentPage({ contentType }) {
  if (contentType === 'event') return <EventsAdminPage />;
  if (contentType === 'project') return <ProjectsAdminPage />;
  if (contentType === 'announcement') return <AnnouncementsAdminPage />;
  return <HomeCmsPage />;
}
