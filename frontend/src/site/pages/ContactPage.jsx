import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock3, Mail, MapPin, Phone, Send } from 'lucide-react';
import { CLUB_NAME, INSTITUTION, LOCATION } from '../../config/brand';
import { apiV1, safeUrl } from '../../lib/apiV1';
import { Button, ErrorState, GlassPanel, Input, Skeleton, Textarea } from '../../ui';
import { contactPayload, CONTACT_LIMITS, issuesToErrors, validateContact } from '../contact-validation';
import { OutboundLink } from '../ExternalLink';
import { PageHeader } from '../Section';
import { useSite } from '../site-context';

const EMPTY = { name: '', email: '', phone: '', subject: '', message: '', website: '' };

function Detail({ icon: Icon, label, children }) {
  return <div className="relative min-h-10 min-w-0 pl-14">
    <dt className="text-xs font-semibold uppercase tracking-wider text-subtle"><span className="absolute left-0 top-0 grid h-10 w-10 place-items-center rounded-xl bg-surface-2 text-link" aria-hidden="true"><Icon size={18} /></span>{label}</dt>
    <dd className="m-0 mt-0.5 break-words text-ink">{children}</dd>
  </div>;
}

function ContactDetails() {
  const { site, loading, error, retry } = useSite();
  if (loading) return <div className="grid gap-4" aria-busy="true">{[0, 1, 2].map((key) => <Skeleton key={key} className="h-12" />)}</div>;
  if (error && error.status !== 404) return <ErrorState title="Contact details could not be loaded" error={error} onRetry={retry} />;
  const contact = site?.contact || {};
  const map = safeUrl(contact.map_url);
  const socials = (site?.socials || []).filter((item) => safeUrl(item.url) && item.platform);
  const any = contact.email || contact.phone || contact.address || contact.office_hours || map || socials.length;
  return <><dl className="m-0 grid gap-5">
    <Detail icon={MapPin} label="Institution">{INSTITUTION}<br /><span className="text-muted">{contact.address || LOCATION}</span>{map && <><br /><OutboundLink href={map} className="text-sm font-semibold text-link">Open in maps</OutboundLink></>}</Detail>
    {contact.email && <Detail icon={Mail} label="Email"><a className="text-link underline-offset-2 hover:underline" href={`mailto:${contact.email}`}>{contact.email}</a></Detail>}
    {contact.phone && <Detail icon={Phone} label="Phone"><a className="text-link underline-offset-2 hover:underline" href={`tel:${contact.phone.replace(/[^+\d]/g, '')}`}>{contact.phone}</a></Detail>}
    {contact.office_hours && <Detail icon={Clock3} label="Office hours">{contact.office_hours}</Detail>}
    {socials.length > 0 && <div><dt className="mb-2 text-xs font-semibold uppercase tracking-wider text-subtle">Follow</dt><dd className="m-0 flex flex-wrap gap-3">{socials.map((item) => <OutboundLink key={item.url} href={item.url} className="ui-btn ui-btn--sm">{item.platform}</OutboundLink>)}</dd></div>}
  </dl>
  {!any && <p className="mb-0 mt-5 text-sm text-muted">Verified contact details have not been published yet. You can still send an enquiry with the form.</p>}
  </>;
}

export default function ContactPage() {
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState({ state: 'idle', message: '' });
  const formRef = useRef(null);
  const successRef = useRef(null);

  useEffect(() => { document.title = `Contact Us — ${CLUB_NAME}`; }, []);
  useEffect(() => { if (status.state === 'success') successRef.current?.focus(); }, [status.state]);

  const set = (key) => (event) => {
    setValues((current) => ({ ...current, [key]: event.target.value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  };

  async function submit(event) {
    event.preventDefault();
    const found = validateContact(values);
    setErrors(found);
    if (Object.keys(found).length) {
      setStatus({ state: 'invalid', message: 'Please correct the highlighted fields.' });
      const first = ['name', 'email', 'phone', 'subject', 'message'].find((key) => found[key]);
      formRef.current?.querySelector(`[name="${first}"]`)?.focus();
      return;
    }
    setStatus({ state: 'sending', message: '' });
    try {
      await apiV1('/public/contact', { method: 'POST', body: contactPayload(values) });
      setValues(EMPTY);
      setStatus({ state: 'success', message: '' });
    } catch (error) {
      if (error.status === 429) {
        const wait = error.retryAfter ? ` Please try again in about ${Math.ceil(error.retryAfter / 60)} minute${error.retryAfter > 60 ? 's' : ''}.` : ' Please try again later.';
        setStatus({ state: 'error', message: `Too many enquiries have been sent from this connection.${wait}` });
      } else if (error.status === 422 || error.status === 400) {
        const mapped = issuesToErrors(error.issues);
        setErrors(mapped);
        setStatus({ state: 'error', message: Object.keys(mapped).length ? 'Please correct the highlighted fields.' : error.message });
      } else if (error.status === 404) {
        setStatus({ state: 'error', message: 'The enquiry service is not available yet. Please try again later.' });
      } else {
        setStatus({ state: 'error', message: error.message || 'Your enquiry could not be sent. Please try again.' });
      }
    }
  }

  return <>
    <PageHeader eyebrow="Contact Us" title="Get in touch" description={`Questions about ${CLUB_NAME}, collaborations or events — send us a message.`} />
    <div className="site-container grid gap-8 py-10 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <GlassPanel as="section" aria-labelledby="details-title" className="h-fit p-6 md:p-8">
        <h2 id="details-title" className="m-0 mb-6 text-xl">Contact details</h2>
        <ContactDetails />
      </GlassPanel>
      <GlassPanel as="section" aria-labelledby="form-title" className="p-6 md:p-8">
        <h2 id="form-title" className="m-0 text-xl">Send an enquiry</h2>
        <p className="mb-6 mt-1 text-sm text-muted">Fields marked <span className="text-danger" aria-hidden="true">*</span><span className="sr-only">with an asterisk</span> are required.</p>
        {status.state === 'success' ? <div ref={successRef} tabIndex={-1} role="status" className="grid justify-items-start gap-3 rounded-2xl border border-line bg-surface-2 p-6">
          <CheckCircle2 size={28} className="text-success" aria-hidden="true" />
          <h3 className="m-0 text-lg">Thank you — your enquiry has been sent.</h3>
          <p className="m-0 text-muted">The club team will reply to the email address you provided.</p>
          <Button onClick={() => setStatus({ state: 'idle', message: '' })}>Send another enquiry</Button>
        </div> : <form ref={formRef} noValidate onSubmit={submit} className="grid gap-5" aria-describedby={status.message ? 'contact-status' : undefined}>
          <div className="grid gap-5 sm:grid-cols-2">
            <Input label="Name" name="name" required autoComplete="name" maxLength={CONTACT_LIMITS.name[1]} value={values.name} onChange={set('name')} error={errors.name} />
            <Input label="Email" name="email" type="email" required autoComplete="email" inputMode="email" maxLength={CONTACT_LIMITS.email[1]} value={values.email} onChange={set('email')} error={errors.email} />
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <Input label="Phone" name="phone" type="tel" autoComplete="tel" inputMode="tel" hint="Optional" maxLength={CONTACT_LIMITS.phone[1]} value={values.phone} onChange={set('phone')} error={errors.phone} />
            <Input label="Subject" name="subject" required maxLength={CONTACT_LIMITS.subject[1]} value={values.subject} onChange={set('subject')} error={errors.subject} />
          </div>
          <Textarea label="Message" name="message" required rows={6} maxLength={CONTACT_LIMITS.message[1]} value={values.message} onChange={set('message')} error={errors.message} hint={`${values.message.trim().length} / ${CONTACT_LIMITS.message[1]} characters`} />
          {/* Honeypot: hidden from people and assistive technology; bots that fill it are rejected server-side. */}
          <div className="hp-field" aria-hidden="true">
            <label htmlFor="contact-website">Website</label>
            <input id="contact-website" name="website" type="text" tabIndex={-1} autoComplete="off" value={values.website} onChange={set('website')} />
          </div>
          {status.message && <p id="contact-status" role={status.state === 'error' ? 'alert' : 'status'} className={status.state === 'error' || status.state === 'invalid' ? 'm-0 rounded-xl border border-[color-mix(in_srgb,var(--danger)_40%,transparent)] bg-[var(--danger-soft)] px-4 py-3 text-sm font-medium text-danger' : 'm-0 text-sm text-muted'}>{status.message}</p>}
          <div><Button type="submit" variant="primary" size="lg" icon={Send} loading={status.state === 'sending'}>{status.state === 'sending' ? 'Sending…' : 'Send enquiry'}</Button></div>
        </form>}
      </GlassPanel>
    </div>
  </>;
}
