import { useEffect, useState } from 'react';
import { KeyRound, Palette, Bell } from 'lucide-react';
import { useTheme } from '../../context/useTheme';
import { apiV1 } from '../../lib/apiV1';
import { Button, Card, ErrorState, Toggle, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';

const NOTIFICATION_PREFS = [
  { key: 'email_announcements', label: 'Email me club announcements', description: 'Sent only when email delivery is enabled by the club.' },
  { key: 'community_activity', label: 'Community activity', description: 'Replies and reactions to your posts.' },
];

export default function StudentSettingsPage() {
  const { theme, setTheme } = useTheme();
  const toast = useToast();
  const [prefs, setPrefs] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    apiV1('/me/preferences').then((data) => { if (active) { setPrefs(data?.preferences || {}); setError(null); } }).catch((cause) => { if (active) setError(cause); });
    return () => { active = false; };
  }, [attempt]);

  async function save(patch) {
    try {
      const data = await apiV1('/me/preferences', { method: 'PATCH', body: patch });
      setPrefs(data?.preferences || prefs);
      toast({ title: 'Settings saved', tone: 'success' });
    } catch (cause) {
      toast({ title: 'Settings were not saved', description: cause.message, tone: 'error' });
    }
  }

  function chooseTheme(value) {
    setTheme(value);
    save({ theme: value });
  }

  return <PortalShell section="Settings">
    <PortalHeading eyebrow="Settings" title="Settings" description="Appearance, notifications and account security." />
    <div className="grid max-w-3xl gap-5">
      <Card as="section" aria-labelledby="appearance-title" className="grid gap-4 p-6">
        <h2 id="appearance-title" className="m-0 inline-flex items-center gap-2 text-lg"><Palette size={18} aria-hidden="true" className="text-link" />Appearance</h2>
        <Toggle checked={theme === 'dark'} onChange={(dark) => chooseTheme(dark ? 'dark' : 'light')} label="Dark theme" description="Saved on this device and to your account preferences." />
      </Card>
      <Card as="section" aria-labelledby="notify-title" className="grid gap-4 p-6">
        <h2 id="notify-title" className="m-0 inline-flex items-center gap-2 text-lg"><Bell size={18} aria-hidden="true" className="text-link" />Notifications</h2>
        {error ? <ErrorState title="Preferences could not be loaded" error={error} onRetry={() => setAttempt((value) => value + 1)} />
          : !prefs ? <p className="m-0 text-sm text-muted" role="status">Loading preferences…</p>
            : NOTIFICATION_PREFS.map((item) => <Toggle key={item.key} checked={Boolean(prefs.notifications?.[item.key])} onChange={(value) => save({ notifications: { [item.key]: value } })} label={item.label} description={item.description} />)}
      </Card>
      <Card as="section" aria-labelledby="security-title" className="grid justify-items-start gap-3 p-6">
        <h2 id="security-title" className="m-0 inline-flex items-center gap-2 text-lg"><KeyRound size={18} aria-hidden="true" className="text-link" />Security</h2>
        <p className="m-0 text-sm text-muted">Changing your password signs out your other sessions.</p>
        <Button to="/change-password" icon={KeyRound}>Change password</Button>
      </Card>
    </div>
  </PortalShell>;
}
