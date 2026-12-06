import AchievementsAdminPage from '../portal/admin/content/AchievementsAdminPage';
import GalleryAdminPage from '../portal/admin/content/GalleryAdminPage';

/** Route adapter: /admin/gallery and /admin/achievements render the /api/v1 pages. */
export default function AdminCatalogPage({ kind }) {
  return kind === 'achievements' ? <AchievementsAdminPage /> : <GalleryAdminPage />;
}
