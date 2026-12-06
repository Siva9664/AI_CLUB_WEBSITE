import { useState } from 'react';
import { FileBadge, Trophy } from 'lucide-react';
import { useResource } from '../../lib/useResource';
import { safeUrl } from '../../lib/apiV1';
import { AchievementCard } from '../../site/cards';
import { Badge, EmptyState, ErrorState, Pagination, Skeleton } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';

const PAGE_SIZE = 12;

/** Published club achievements; the student's own entries are marked and link to their certificate. */
export default function StudentAchievementsPage() {
  const [page, setPage] = useState(1);
  const { data, error, loading, retry } = useResource(`/student/achievements?page=${page}&page_size=${PAGE_SIZE}`);
  const items = Array.isArray(data?.items) ? data.items : [];
  return <PortalShell section="Achievements">
    <PortalHeading eyebrow="Achievements" title="Club achievements" description="Published achievements of the club. Entries you are part of are marked as yours." />
    {loading && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((key) => <Skeleton key={key} className="h-72" />)}</div>}
    {error && <ErrorState title="Achievements could not be loaded" error={error} onRetry={retry} />}
    {!loading && !error && !items.length && <EmptyState icon={Trophy} title="No published achievements yet">Achievements will appear here once the club publishes them.</EmptyState>}
    {items.length > 0 && <>
      <ul className="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
        {items.map((item) => {
          const certificate = safeUrl(item.certificate_url);
          return <li key={item.id} className="grid min-w-0 gap-2">
            {item.is_linked && <div className="flex flex-wrap items-center gap-2">
              <Badge tone="success">Yours{item.my_role ? ` · ${item.my_role}` : ''}</Badge>
              {certificate && <a href={certificate} className="inline-flex items-center gap-1 text-sm font-semibold text-link" target="_blank" rel="noopener noreferrer"><FileBadge size={15} aria-hidden="true" />Certificate<span className="sr-only"> (opens in a new tab)</span></a>}
            </div>}
            <AchievementCard achievement={item} />
          </li>;
        })}
      </ul>
      <Pagination className="mt-6" page={data.page || page} pageSize={data.page_size || PAGE_SIZE} total={data.total || items.length} onChange={setPage} label="Achievement pages" />
    </>}
  </PortalShell>;
}
