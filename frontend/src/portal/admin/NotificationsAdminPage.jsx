import { useState } from 'react';
import { Mail, RotateCcw, Send, Undo2, Users, XCircle } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { v1 } from '../../lib/apiV1';
import { allowed, P } from '../../lib/permissions';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, DataTable, ErrorState, Input, Pagination, Select, Skeleton, Tabs, TabPanel, Textarea, Toggle, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { ConfirmDialog } from './account-shared';
import { errorText, query } from './api';
import { buildAudience, describeAudience, EMPTY_FORM, FILTERS, SCOPES, validateNotification } from './notifications-form';

const PAGE_SIZE = 20;
const TABS_ID = 'notifications-admin';
const OUTBOX_STATUSES = ['queued', 'sending', 'sent', 'failed', 'held', 'cancelled'];
const OUTBOX_TONE = { sent: 'success', queued: 'cyan', sending: 'cyan', failed: 'danger', held: 'warning', cancelled: 'neutral' };
function SendNotification({ onSent }) {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState({});
  const [preview, setPreview] = useState(null);
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [formError, setFormError] = useState('');
  const update = (patch) => { setForm((current) => ({ ...current, ...patch })); setPreview(null); };

  async function check(event) {
    event?.preventDefault();
    const found = validateNotification(form);
    setErrors(found); setFormError('');
    if (Object.keys(found).length) return;
    setChecking(true);
    try {
      setPreview(await v1.post('/admin/notifications/audience-preview', buildAudience(form)));
      setConfirming(true);
    } catch (cause) { setFormError(errorText(cause)); }
    finally { setChecking(false); }
  }

  async function send() {
    const result = await v1.post('/admin/notifications', {
      title: form.title.trim(), body: form.body.trim(), link: form.link.trim() || '/notifications',
      audience: buildAudience(form), send_email: form.send_email,
    });
    setConfirming(false); setForm(EMPTY_FORM); setPreview(null);
    toast({ title: 'Notification sent', description: `Delivered to ${result.recipient_count} inbox(es)${result.email_count ? `, ${result.email_count} email(s) queued` : ''}.`, tone: 'success' });
    onSent();
  }

  return <Card className="p-4 sm:p-5">
    <h2 className="m-0 mb-1 text-lg font-semibold">Send a notification</h2>
    <p className="m-0 mb-4 text-sm text-subtle">It appears in each recipient's notification inbox. Email is optional and uses the email queue.</p>
    <form className="grid gap-4" onSubmit={check} noValidate aria-label="Send a notification">
      <Input label="Title" required maxLength={180} value={form.title} error={errors.title} onChange={(event) => update({ title: event.target.value })} />
      <Textarea label="Message" required rows={4} maxLength={800} value={form.body} error={errors.body} onChange={(event) => update({ body: event.target.value })} />
      <Input label="Link (optional)" hint="A page on this website, for example /student/assessments" maxLength={512} value={form.link} error={errors.link} onChange={(event) => update({ link: event.target.value })} />
      <Select label="Audience" value={form.scope} options={SCOPES} onChange={(event) => update({ scope: event.target.value })} />
      {form.scope === 'students' && <fieldset className="grid gap-3 rounded-lg border border-[var(--border)] p-3 sm:grid-cols-2">
        <legend className="px-1 text-sm font-medium">Students matching every filled field (separate values with commas)</legend>
        {FILTERS.map(({ key, label, hint }) => <Input key={key} label={label} hint={hint} value={form[key]} error={errors[key]} onChange={(event) => update({ [key]: event.target.value })} />)}
        {errors.filters && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)] sm:col-span-2" role="alert">{errors.filters}</p>}
      </fieldset>}
      <Toggle label="Also send by email" description="Only to recipients with an email address; delivery depends on the email settings." checked={form.send_email} onChange={(value) => update({ send_email: value })} />
      {formError && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)]" role="alert">{formError}</p>}
      <div><Button type="submit" variant="primary" icon={Users} loading={checking}>Review recipients</Button></div>
    </form>
    {confirming && preview && <ConfirmDialog title="Send this notification?" confirmLabel="Send notification" danger={false} onClose={() => setConfirming(false)} onConfirm={send}>
      <p className="m-0"><strong>{form.title.trim()}</strong></p>
      <p className="m-0">Audience: {preview.label}. <strong>{preview.recipient_count}</strong> recipient(s){form.send_email ? ', also by email' : ''}.</p>
      {preview.recipient_count === 0 && <p className="m-0 text-[var(--danger,#b42318)]">No active account matches this audience.</p>}
    </ConfirmDialog>}
  </Card>;
}

function SentNotifications() {
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [recalling, setRecalling] = useState(null);
  const list = useResource(`/admin/notifications${query({ kind: 'direct', page, page_size: PAGE_SIZE })}`);
  const { retry } = list;
  async function recall() {
    await v1.del(`/admin/notifications/${encodeURIComponent(recalling.id)}`);
    toast({ title: 'Notification recalled', description: recalling.title, tone: 'success' });
    setRecalling(null); retry();
  }
  const columns = [
    { key: 'title', header: 'Notification', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]"><strong>{item.title}</strong><span className="block text-xs text-subtle">{describeAudience(item.audience)}</span></span> },
    { key: 'recipient_count', header: 'Recipients', sortable: false, render: (item) => `${item.recipient_count} (${item.read_count} read)` },
    { key: 'email_count', header: 'Emails', sortable: false },
    { key: 'created_at', header: 'Sent', sortable: false, render: (item) => <span>{formatDateTime(item.created_at)}<span className="block text-xs text-subtle">{item.created_by_name || ''}</span></span> },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => <Button size="sm" variant="danger" icon={Undo2} aria-label={`Recall ${item.title}`} onClick={() => setRecalling(item)}>Recall</Button> },
  ];
  return <section className="grid gap-3" aria-label="Sent notifications">
    <h2 className="m-0 text-lg font-semibold">Sent notifications</h2>
    {list.loading && <Skeleton className="h-24" />}
    {list.error && <ErrorState title="Sent notifications could not be loaded" error={list.error} onRetry={retry} />}
    {list.data && <>
      <DataTable caption="Sent notifications" columns={columns} rows={list.data.items || []} pageSize={PAGE_SIZE} emptyTitle="No notifications sent yet" />
      <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total || 0} onChange={setPage} label="Sent notification pages" />
    </>}
    {recalling && <ConfirmDialog title="Recall this notification?" confirmLabel="Recall notification" onClose={() => setRecalling(null)} onConfirm={recall}>
      <p className="m-0"><strong>{recalling.title}</strong> is removed from every inbox. Emails already sent cannot be recalled.</p>
    </ConfirmDialog>}
  </section>;
}

function EmailSummary() {
  const toast = useToast();
  const summary = useResource('/admin/email/summary');
  const [to, setTo] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  async function sendTest(event) {
    event.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim())) { setError('Enter a valid email address.'); return; }
    setSending(true); setError('');
    try {
      await v1.post('/admin/email/test', { to: to.trim() });
      toast({ title: 'Test email queued', description: to.trim(), tone: 'success' });
      setTo(''); summary.retry();
    } catch (cause) { setError(errorText(cause)); }
    finally { setSending(false); }
  }
  if (summary.loading) return <Skeleton className="h-24" />;
  if (summary.error) return <ErrorState title="Email status could not be loaded" error={summary.error} onRetry={summary.retry} />;
  const data = summary.data;
  if (!data) return null;
  return <Card className="grid gap-4 p-4 sm:p-5" aria-label="Email delivery status">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="m-0 text-lg font-semibold">Email delivery</h2>
      <Badge tone={data.delivery_enabled ? 'success' : 'warning'}>{data.delivery_enabled ? 'Sending through SMTP' : 'Not sending (queued only)'}</Badge>
    </div>
    {!data.delivery_enabled && data.smtp?.missing?.length > 0 && <p className="m-0 text-sm text-subtle">
      Emails stay in the queue until these settings are configured on the server: {data.smtp.missing.join(', ')}.
    </p>}
    <dl className="m-0 grid grid-cols-2 gap-2 text-sm sm:grid-cols-6">
      {OUTBOX_STATUSES.map((status) => <div key={status} className="rounded-lg border border-[var(--border)] p-2">
        <dt className="text-xs capitalize text-subtle">{status}</dt><dd className="m-0 text-lg font-semibold">{data.counts?.[status] ?? 0}</dd>
      </div>)}
    </dl>
    <form className="flex flex-wrap items-end gap-2" onSubmit={sendTest} noValidate>
      <div className="min-w-[16rem] flex-1"><Input label="Send a test email to" type="email" value={to} error={error} onChange={(event) => setTo(event.target.value)} /></div>
      <Button type="submit" icon={Mail} loading={sending}>Send test email</Button>
    </form>
  </Card>;
}

function EmailOutbox() {
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const list = useResource(`/admin/email/outbox${query({ status, page, page_size: PAGE_SIZE })}`);
  const { retry } = list;
  async function act(item, action) {
    try {
      await v1.post(`/admin/email/outbox/${encodeURIComponent(item.id)}/${action}`);
      toast({ title: action === 'retry' ? 'Email queued again' : 'Email cancelled', description: item.subject, tone: 'success' });
      retry();
    } catch (cause) { toast({ title: 'The email could not be updated', description: errorText(cause), tone: 'error' }); }
  }
  const columns = [
    { key: 'subject', header: 'Email', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]"><strong>{item.subject}</strong><span className="block text-xs text-subtle">{item.to_address}</span></span> },
    { key: 'status', header: 'Status', sortable: false, render: (item) => <span><Badge tone={OUTBOX_TONE[item.status] || 'neutral'}>{item.status}</Badge>{item.last_error && <span className="block text-xs text-subtle [overflow-wrap:anywhere]">{item.last_error}</span>}</span> },
    { key: 'attempts', header: 'Attempts', sortable: false },
    { key: 'created_at', header: 'Queued', sortable: false, render: (item) => formatDateTime(item.created_at) },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => <div className="flex flex-wrap gap-1.5">
      {['failed', 'cancelled', 'held'].includes(item.status) && <Button size="sm" icon={RotateCcw} aria-label={`Retry ${item.subject}`} onClick={() => act(item, 'retry')}>Retry</Button>}
      {['queued', 'held', 'failed'].includes(item.status) && <Button size="sm" variant="danger" icon={XCircle} aria-label={`Cancel ${item.subject}`} onClick={() => act(item, 'cancel')}>Cancel</Button>}
    </div> },
  ];
  return <section className="grid gap-3" aria-label="Email queue">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h2 className="m-0 text-lg font-semibold">Email queue</h2>
      <div className="w-56"><Select label="Status" value={status} options={[{ value: '', label: 'All statuses' }, ...OUTBOX_STATUSES.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))]} onChange={(event) => { setStatus(event.target.value); setPage(1); }} /></div>
    </div>
    {list.loading && <Skeleton className="h-24" />}
    {list.error && <ErrorState title="The email queue could not be loaded" error={list.error} onRetry={retry} />}
    {list.data && <>
      <DataTable caption="Email queue" columns={columns} rows={list.data.items || []} pageSize={PAGE_SIZE} emptyTitle="No emails" emptyText="Emails appear here when they are queued." />
      <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total || 0} onChange={setPage} label="Email queue pages" />
    </>}
  </section>;
}

/** With a single section there is no tab list, so the panel is a plain container. */
function Panel({ tabbed, value, active, children }) {
  return tabbed
    ? <TabPanel value={value} active={active} idPrefix={TABS_ID} className="grid gap-6">{children}</TabPanel>
    : <div className="grid gap-6">{children}</div>;
}

/** Notifications/Email administration (notifications:send and/or email:manage). */
export default function NotificationsAdminPage() {
  const { session } = useAuth();
  const canNotify = allowed(session, P.NOTIFY);
  const canEmail = allowed(session, P.EMAIL);
  const tabs = [canNotify && { value: 'notifications', label: 'Notifications' }, canEmail && { value: 'email', label: 'Email' }].filter(Boolean);
  const [tab, setTab] = useState(tabs[0]?.value || 'notifications');
  const [sent, setSent] = useState(0);
  const tabbed = tabs.length > 1;
  const show = (value) => tabs.some((item) => item.value === value) && (!tabbed || tab === value);
  return <PortalShell section="Notifications/Email">
    <PortalHeading eyebrow="Communication" title="Notifications and email" description="Send inbox notifications to students or staff and check the email queue." actions={<Button to="/admin/inbox" icon={Send}>My inbox</Button>} />
    {tabbed && <Tabs className="mb-4" label="Notifications and email" items={tabs} value={tab} onChange={setTab} idPrefix={TABS_ID} />}
    {tabs.length === 0 && <p className="text-sm text-subtle">You do not have permission to send notifications or manage email.</p>}
    {show('notifications') && <Panel tabbed={tabbed} value="notifications" active={tab}>
      <SendNotification onSent={() => setSent((value) => value + 1)} />
      <SentNotifications key={sent} />
    </Panel>}
    {show('email') && <Panel tabbed={tabbed} value="email" active={tab}>
      <EmailSummary />
      <EmailOutbox />
    </Panel>}
  </PortalShell>;
}
