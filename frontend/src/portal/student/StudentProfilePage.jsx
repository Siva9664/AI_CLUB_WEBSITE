import { useRef, useState } from 'react';
import { Camera, Code2, Link2, Save, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { apiV1 } from '../../lib/apiV1';
import { useResource } from '../../lib/useResource';
import { formatDate } from '../../site/format';
import { Avatar, Badge, Button, Card, ErrorState, Input, Skeleton, Textarea, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { parseSkills } from './profile-skills';

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const LINKS = [
  { key: 'github_url', label: 'GitHub', placeholder: 'https://github.com/username' },
  { key: 'linkedin_url', label: 'LinkedIn', placeholder: 'https://www.linkedin.com/in/username' },
  { key: 'hackerrank_url', label: 'HackerRank', placeholder: 'https://www.hackerrank.com/profile/username' },
];
const IDENTITY = [
  ['member_id', 'Member ID'], ['academic_roll_number', 'Register number'], ['email', 'Email'], ['department', 'Department'],
  ['academic_year', 'Year'], ['batch', 'Batch'], ['section', 'Section'], ['group', 'Group'],
];

function issuesToFields(issues) {
  const fields = {};
  for (const issue of Array.isArray(issues) ? issues : []) {
    const key = [...(issue.location || issue.loc || [])].reverse().find((part) => typeof part === 'string' && part !== 'body');
    if (key && !fields[key]) fields[key] = issue.message || 'Check this field.';
  }
  return fields;
}

function ProfileForm({ profile, onSaved }) {
  const toast = useToast();
  const editable = profile.editable || {};
  const [values, setValues] = useState(() => ({
    bio: editable.bio || '', skills: (editable.skills || []).join(', '),
    github_url: editable.github_url || '', linkedin_url: editable.linkedin_url || '', hackerrank_url: editable.hackerrank_url || '',
  }));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const set = (key) => (event) => { setValues((current) => ({ ...current, [key]: event.target.value })); setErrors((current) => ({ ...current, [key]: undefined })); };

  async function save(event) {
    event.preventDefault();
    const skills = parseSkills(values.skills);
    const body = { bio: values.bio.trim(), skills };
    for (const { key } of LINKS) body[key] = values[key].trim() || null;
    setSaving(true);
    try {
      const data = await apiV1('/me/profile', { method: 'PATCH', body });
      toast({ title: 'Profile saved', tone: 'success' });
      onSaved(data.profile);
    } catch (error) {
      setErrors(issuesToFields(error.issues));
      toast({ title: 'Profile not saved', description: error.message, tone: 'error' });
    } finally { setSaving(false); }
  }

  return <form onSubmit={save} noValidate className="grid gap-5">
    <Textarea label="Bio" name="bio" rows={5} maxLength={2000} value={values.bio} onChange={set('bio')} error={errors.bio} hint={`${values.bio.length} / 2000 characters`} />
    <Input label="Skills" name="skills" icon={Code2} value={values.skills} onChange={set('skills')} error={errors.skills} hint="Separate skills with commas (up to 20)." />
    <div className="grid gap-5 md:grid-cols-3">
      {LINKS.map((link) => <Input key={link.key} label={link.label} name={link.key} type="url" inputMode="url" icon={Link2} placeholder={link.placeholder} value={values[link.key]} onChange={set(link.key)} error={errors[link.key]} />)}
    </div>
    <div><Button type="submit" variant="primary" icon={Save} loading={saving}>{saving ? 'Saving…' : 'Save profile'}</Button></div>
  </form>;
}

function PhotoControls({ profile, onChanged }) {
  const toast = useToast();
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  async function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) { toast({ title: 'Choose a PNG, JPEG, WebP or GIF image', tone: 'error' }); return; }
    if (file.size > MAX_PHOTO_BYTES) { toast({ title: 'Profile photos must be 10 MB or smaller', tone: 'error' }); return; }
    const form = new FormData();
    form.append('file', file);
    setBusy(true);
    try {
      await apiV1('/me/avatar', { method: 'PUT', body: form });
      toast({ title: 'Photo updated', tone: 'success' });
      onChanged();
    } catch (error) { toast({ title: 'Photo not updated', description: error.message, tone: 'error' }); }
    finally { setBusy(false); }
  }
  async function remove() {
    setBusy(true);
    try { await apiV1('/me/avatar', { method: 'DELETE' }); toast({ title: 'Photo removed', tone: 'success' }); onChanged(); }
    catch (error) { toast({ title: 'Photo not removed', description: error.message, tone: 'error' }); }
    finally { setBusy(false); }
  }
  return <div className="flex flex-wrap gap-2">
    <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={upload} />
    <Button size="sm" icon={Camera} loading={busy} onClick={() => input.current?.click()}>{profile.avatar_url ? 'Change photo' : 'Upload photo'}</Button>
    {profile.avatar_url && <Button size="sm" variant="ghost" icon={Trash2} disabled={busy} onClick={remove}>Remove</Button>}
  </div>;
}

export default function StudentProfilePage() {
  const { refreshSession } = useAuth();
  const { data, error, loading, retry } = useResource('/me/profile');
  const [saved, setSaved] = useState(null);
  const profile = saved || data?.profile;
  const identity = profile?.identity || {};
  const canEdit = (profile?.editable_fields || []).length > 0;
  return <PortalShell section="Profile">
    <PortalHeading eyebrow="Profile" title="Your profile" description="Your official details are managed by the club administrators. You can edit your bio, skills, links and photo." />
    {loading && <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]"><Skeleton className="h-72" /><Skeleton className="h-96" /></div>}
    {error && <ErrorState title="Your profile could not be loaded" error={error} onRetry={retry} />}
    {profile && <div className="grid min-w-0 gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <Card as="section" aria-labelledby="identity-title" className="grid h-fit min-w-0 gap-4 p-5">
        <div className="flex min-w-0 items-center gap-4">
          <Avatar name={identity.name} src={profile.avatar_url} size={72} />
          <div className="min-w-0">
            <h2 id="identity-title" className="m-0 truncate text-lg">{identity.name}</h2>
            {identity.member_since && <p className="m-0 text-xs text-subtle">Member since {formatDate(identity.member_since)}</p>}
          </div>
        </div>
        {canEdit && <PhotoControls profile={profile} onChanged={() => { setSaved(null); retry(); refreshSession?.(); }} />}
        <dl className="m-0 grid gap-2 text-sm">
          {IDENTITY.filter(([key]) => identity[key] !== null && identity[key] !== undefined && identity[key] !== '').map(([key, label]) => <div key={key} className="flex min-w-0 justify-between gap-3">
            <dt className="text-muted">{label}</dt><dd className="m-0 min-w-0 text-right font-medium [overflow-wrap:anywhere]">{String(identity[key])}</dd>
          </div>)}
        </dl>
        <p className="m-0 text-xs text-subtle"><Badge>Managed by administrators</Badge> Ask an administrator to correct these details.</p>
      </Card>
      <Card as="section" aria-labelledby="about-title" className="min-w-0 p-5 sm:p-6">
        <h2 id="about-title" className="m-0 mb-5 text-lg">About you</h2>
        {canEdit ? <ProfileForm key={profile.updated_at || 'initial'} profile={profile} onSaved={setSaved} /> : <p className="m-0 text-muted">Profile editing is available to student accounts.</p>}
      </Card>
    </div>}
  </PortalShell>;
}
