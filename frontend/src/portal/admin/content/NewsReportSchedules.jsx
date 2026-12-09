import { useState } from 'react';
import { v1 } from '../../../lib/apiV1';
import { useResource } from '../../../lib/useResource';
import { formatDateTime } from '../../../site/format';
import { REPORT_KINDS } from '../../../site/news/report-format';
import { Badge, Button, Card, ErrorState, Input, Select, Skeleton, Toggle, useToast } from '../../../ui';
import { errorText } from '../api';
import { REPORTS } from './NewsReportsAdmin';

function ScheduleCard({ schedule, provider, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState({ enabled: schedule.enabled, run_at: schedule.run_at, method: schedule.method, auto_publish: schedule.auto_publish, max_articles: String(schedule.max_articles) });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const narrative = form.method === 'narrative';
  async function save() {
    const max = Number(form.max_articles);
    if (!Number.isInteger(max) || max < 5 || max > 100) { setError('Maximum articles: a whole number from 5 to 100.'); return; }
    setSaving(true); setError('');
    try {
      await v1.put(`${REPORTS}/schedules/${schedule.kind}`, { ...form, auto_publish: narrative ? false : form.auto_publish, max_articles: max });
      toast({ title: 'Schedule saved', description: REPORT_KINDS[schedule.kind], tone: 'success' });
      onSaved();
    } catch (cause) { setError(errorText(cause)); } finally { setSaving(false); }
  }
  const last = schedule.last_run;
  return <Card className="grid content-start gap-3 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="m-0 text-base">{REPORT_KINDS[schedule.kind]}</h3>
      <Badge tone={schedule.enabled ? 'success' : 'neutral'}>{schedule.enabled ? 'On' : 'Off'}</Badge>
    </div>
    <p className="m-0 text-sm text-muted">{schedule.enabled && schedule.next_run_at ? `Next draft ${formatDateTime(schedule.next_run_at)}, covering ${schedule.next_period.label}.` : 'No scheduled drafts.'}</p>
    {last && <p className="m-0 text-xs text-subtle">Last scheduled run: {last.status} at {formatDateTime(last.started_at)}{last.error ? ` (${last.error})` : ''}</p>}
    <Toggle label="Generate drafts automatically" checked={form.enabled} onChange={(value) => setForm((current) => ({ ...current, enabled: value }))} />
    <Input label="Time (India time)" type="time" value={form.run_at} onChange={(event) => setForm((current) => ({ ...current, run_at: event.target.value }))} />
    <Select label="Method" value={form.method} onChange={(event) => setForm((current) => ({ ...current, method: event.target.value }))}
      options={[{ value: 'digest', label: 'Headline digest' }, { value: 'narrative', label: provider?.configured ? 'AI-assisted narrative' : 'AI-assisted narrative (falls back to the digest: no provider)' }]} />
    <Input label="Maximum articles" inputMode="numeric" value={form.max_articles} onChange={(event) => setForm((current) => ({ ...current, max_articles: event.target.value }))} />
    <Toggle label="Publish headline digests automatically" disabled={narrative}
      description={narrative ? 'AI-assisted narratives always wait for an administrator\'s approval.' : 'Off: every draft waits for an administrator to publish it.'}
      checked={!narrative && form.auto_publish} onChange={(value) => setForm((current) => ({ ...current, auto_publish: value }))} />
    {error && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)]" role="alert">{error}</p>}
    <div><Button variant="primary" loading={saving} onClick={save}>Save {REPORT_KINDS[schedule.kind].toLowerCase()} schedule</Button></div>
  </Card>;
}

/** The Schedules tab of Admin > News: news collection times (fixed) and the report schedules (editable). */
export default function NewsReportSchedules({ overview }) {
  const schedules = useResource(`${REPORTS}/schedules`);
  const scheduler = overview.data?.scheduler || {};
  return <div className="grid gap-4">
    <Card className="grid gap-2 p-4 text-sm">
      <h2 className="m-0 text-base">News collection</h2>
      <p className="m-0 text-muted">Full research every day at 06:00 India time; reviewed sources every 30 minutes (each source keeps its own minimum interval). Articles move to the archive after {overview.data?.archive_days || 90} days.</p>
      <p className="m-0 text-muted">Next full research: {scheduler.next_daily_at ? formatDateTime(scheduler.next_daily_at) : 'when the worker runs'} · next 30-minute check: {scheduler.next_incremental_at ? formatDateTime(scheduler.next_incremental_at) : 'when the worker runs'}.</p>
    </Card>
    <Card className="grid gap-2 p-4 text-sm">
      <h2 className="m-0 text-base">Report drafts</h2>
      <p className="m-0 text-muted">Each report covers the previous completed day, week (Monday to Sunday) or month in India time and is drafted after that period's 06:00 news research has finished. A missed run is caught up as soon as the worker is back; a period is never reported twice. While students are taking an examination, drafting waits up to six hours.</p>
    </Card>
    {schedules.loading && <Skeleton className="h-40" />}
    {schedules.error && <ErrorState title="Schedules could not be loaded" error={schedules.error} onRetry={schedules.retry} />}
    {schedules.data && <div className="grid gap-4 lg:grid-cols-3">
      {schedules.data.items.map((schedule) => <ScheduleCard key={`${schedule.kind}-${schedule.updated_at}`} schedule={schedule} provider={schedules.data.provider} onSaved={schedules.retry} />)}
    </div>}
  </div>;
}
