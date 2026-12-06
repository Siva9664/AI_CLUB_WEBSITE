import { useState } from 'react';
import { History } from 'lucide-react';
import { v1 } from '../../../lib/apiV1';
import { useResource } from '../../../lib/useResource';
import { Badge, Button, Card, ErrorState, Input, Skeleton, Textarea, useToast } from '../../../ui';
import { errorText } from '../api';
import { ImageField, RevisionsDialog } from './shared';

const SOCIAL_RE = /^[^:]+:\s*https:\/\/\S+$/;

function toForm(draft) {
  const contact = draft.contact || {};
  return {
    tagline: draft.tagline || '', introduction: draft.introduction || '', vision: draft.vision || '', mission: draft.mission || '',
    objectives: (draft.objectives || []).join('\n'), email: contact.email || '', phone: contact.phone || '', address: contact.address || '',
    map_url: contact.map_url || '', office_hours: contact.office_hours || '',
    socials: (draft.socials || []).map((link) => `${link.platform}: ${link.url}`).join('\n'), logo_file_id: draft.logo_file_id || null,
  };
}

function toBody(form) {
  const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);
  const blank = (value) => value.trim() || null;
  return {
    tagline: blank(form.tagline), introduction: blank(form.introduction), vision: blank(form.vision), mission: blank(form.mission), objectives: lines(form.objectives),
    contact: { email: blank(form.email), phone: blank(form.phone), address: blank(form.address), map_url: blank(form.map_url), office_hours: blank(form.office_hours) },
    socials: lines(form.socials).map((line) => { const at = line.indexOf(':'); return { platform: line.slice(0, at).trim(), url: line.slice(at + 1).trim() }; }),
    logo_file_id: form.logo_file_id,
  };
}

/** Site profile: tagline, vision, mission, objectives, contact details and social links, saved as a draft and published explicitly. */
export default function SiteProfileEditor() {
  const site = useResource('/admin/content/site');
  if (site.loading) return <Skeleton className="h-40" />;
  if (site.error) return <ErrorState title="The site profile could not be loaded" error={site.error} onRetry={site.retry} />;
  if (!site.data) return null;
  return <SiteProfileForm key={site.data.updated_at || 'initial'} data={site.data} retry={site.retry} />;
}

function SiteProfileForm({ data, retry }) {
  const toast = useToast();
  const [form, setForm] = useState(() => toForm(data.draft));
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState('');
  const [history, setHistory] = useState(false);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function save(then) {
    const found = {};
    if (form.socials.split('\n').map((line) => line.trim()).filter(Boolean).some((line) => !SOCIAL_RE.test(line))) found.socials = 'Use one "Name: https://…" per line.';
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(then || 'save');
    try {
      await v1.patch('/admin/content/site', toBody(form));
      if (then === 'publish') await v1.post('/admin/content/site/publish');
      toast({ title: then === 'publish' ? 'Site profile published' : 'Draft saved', tone: 'success' });
      retry();
    } catch (cause) { toast({ title: 'Not saved', description: errorText(cause), tone: 'error' }); } finally { setBusy(''); }
  }
  async function unpublish() {
    setBusy('unpublish');
    try { await v1.post('/admin/content/site/unpublish'); toast({ title: 'Site profile unpublished', tone: 'success' }); retry(); }
    catch (cause) { toast({ title: 'Not unpublished', description: errorText(cause), tone: 'error' }); } finally { setBusy(''); }
  }

  return <Card className="grid gap-4 p-4" as="section" aria-label="Site profile">
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone={data.has_unpublished_changes ? 'warning' : 'success'}>{data.has_unpublished_changes ? 'Unpublished changes' : 'Published'}</Badge>
      <Button size="sm" icon={History} onClick={() => setHistory(true)}>History</Button>
    </div>
    <form className="grid gap-4 sm:grid-cols-2" noValidate onSubmit={(event) => { event.preventDefault(); save(); }}>
      <Input label="Tagline" maxLength={160} value={form.tagline} onChange={set('tagline')} fieldClassName="sm:col-span-2" />
      <Textarea label="Introduction" rows={4} maxLength={5000} value={form.introduction} onChange={set('introduction')} fieldClassName="sm:col-span-2" />
      <Textarea label="Vision" rows={3} maxLength={2000} value={form.vision} onChange={set('vision')} />
      <Textarea label="Mission" rows={3} maxLength={2000} value={form.mission} onChange={set('mission')} />
      <Textarea label="Objectives" rows={4} value={form.objectives} onChange={set('objectives')} hint="One objective per line." fieldClassName="sm:col-span-2" />
      <Input label="Contact email" type="email" maxLength={254} value={form.email} onChange={set('email')} />
      <Input label="Contact phone" maxLength={30} value={form.phone} onChange={set('phone')} />
      <Input label="Address" maxLength={500} value={form.address} onChange={set('address')} />
      <Input label="Office hours" maxLength={200} value={form.office_hours} onChange={set('office_hours')} />
      <Input label="Map link" type="url" maxLength={500} value={form.map_url} onChange={set('map_url')} hint="Must start with https://" fieldClassName="sm:col-span-2" />
      <Textarea label="Social links" rows={3} value={form.socials} onChange={set('socials')} error={errors.socials} hint="One per line, for example Instagram: https://…" fieldClassName="sm:col-span-2" />
      <ImageField label="Logo" value={form.logo_file_id} onChange={(value) => setForm((current) => ({ ...current, logo_file_id: value }))} />
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button type="submit" loading={busy === 'save'}>Save draft</Button>
        <Button variant="primary" loading={busy === 'publish'} onClick={() => save('publish')}>Save and publish</Button>
        {data.published && <Button variant="danger" loading={busy === 'unpublish'} onClick={unpublish}>Unpublish</Button>}
      </div>
    </form>
    {history && <RevisionsDialog path="/admin/content/site" name="Site profile" onClose={() => setHistory(false)} onRestored={() => { setHistory(false); retry(); }} />}
  </Card>;
}
