import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { apiV1 } from '../lib/apiV1';
import { notificationLink } from '../lib/notification-link';
import { useResource } from '../lib/useResource';
import { notifyInboxChanged } from '../lib/useUnread';
import { formatDateTime } from '../site/format';
import { Badge, Button, EmptyState, ErrorState, Pagination, Skeleton, Tabs, cx, useToast } from '../ui';
import PortalHeading from './PortalHeading';
import PortalShell from './PortalShell';

const PAGE_SIZE = 20;
const FILTERS = [{ value: 'all', label: 'All' }, { value: 'unread', label: 'Unread' }];

function NotificationItem({ item, onRead }) {
  const link = notificationLink(item.link);
  const body = <>
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {!item.read && <span className="h-2 w-2 flex-none rounded-full bg-[var(--cyan)]" aria-hidden="true" />}
      <p className="m-0 min-w-0 font-semibold [overflow-wrap:anywhere]">{item.title}</p>
      {item.category && <Badge>{item.category}</Badge>}
    </div>
    {item.body && <p className="m-0 mt-1 whitespace-pre-line text-sm text-muted [overflow-wrap:anywhere]">{item.body}</p>}
    <p className="m-0 mt-1 text-xs text-subtle">{item.actor_name ? `${item.actor_name} · ` : ''}<time dateTime={item.created_at}>{formatDateTime(item.created_at)}</time></p>
  </>;
  return <li className={cx('ui-card flex min-w-0 items-start gap-3 p-4', !item.read && 'border-[color-mix(in_srgb,var(--cyan)_35%,transparent)]')}>
    <div className="min-w-0 flex-1">
      <span className="sr-only">{item.read ? 'Read.' : 'Unread.'}</span>
      {link ? <Link to={link} onClick={() => !item.read && onRead(item, true)} className="block min-w-0 text-ink no-underline hover:text-link">{body}</Link> : body}
    </div>
    {!item.read && <Button size="sm" variant="ghost" onClick={() => onRead(item)}>Mark read</Button>}
  </li>;
}

/** Personal notification inbox (GET /api/v1/me/notifications) for any signed-in member. */
export default function InboxPage() {
  const { session } = useAuth();
  const toast = useToast();
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const { data, error, loading, retry } = useResource(`/me/notifications?page=${page}&page_size=${PAGE_SIZE}${filter === 'unread' ? '&unread=true' : ''}`);
  const items = Array.isArray(data?.items) ? data.items : [];

  async function markRead(item, quiet = false) {
    try {
      await apiV1(`/me/notifications/${encodeURIComponent(item.id)}/read`, { method: 'POST' });
      notifyInboxChanged();
      if (!quiet) retry();
    } catch (cause) { if (!quiet) toast({ title: 'Could not mark as read', description: cause.message, tone: 'error' }); }
  }

  async function markAll() {
    setBusy(true);
    try {
      await apiV1('/me/notifications/read-all', { method: 'POST' });
      notifyInboxChanged();
      retry();
    } catch (cause) { toast({ title: 'Could not mark all as read', description: cause.message, tone: 'error' }); }
    finally { setBusy(false); }
  }

  return <PortalShell section="Notifications" crumbs={[{ label: session?.role === 'admin' ? 'Administration' : 'Workspace', to: session?.role === 'admin' ? '/admin/dashboard' : '/student/dashboard' }, { label: 'Notifications' }]}>
    <PortalHeading eyebrow="Inbox" title="Notifications" description={data ? `${data.unread ?? 0} unread` : undefined}
      actions={<Button icon={CheckCheck} onClick={markAll} loading={busy} disabled={!data?.unread}>Mark all as read</Button>} />
    <Tabs asFilter label="Show" value={filter} onChange={(value) => { setFilter(value); setPage(1); }} items={FILTERS} className="mb-5" />
    {loading && <div className="grid gap-3">{[0, 1, 2, 3].map((key) => <Skeleton key={key} className="h-20" />)}</div>}
    {error && <ErrorState title="Notifications could not be loaded" error={error} onRetry={retry} />}
    {!loading && !error && !items.length && <EmptyState icon={Bell} title={filter === 'unread' ? "You're all caught up" : 'No notifications yet'}>{filter === 'unread' ? 'There are no unread notifications.' : 'Announcements and activity will appear here.'}</EmptyState>}
    {items.length > 0 && <>
      <ul className="m-0 grid list-none gap-3 p-0">{items.map((item) => <NotificationItem key={item.id} item={item} onRead={markRead} />)}</ul>
      <Pagination className="mt-6" page={data.page || page} pageSize={data.page_size || PAGE_SIZE} total={data.total || items.length} onChange={setPage} label="Notification pages" />
    </>}
  </PortalShell>;
}
