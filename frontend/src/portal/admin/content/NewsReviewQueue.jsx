import { useState } from 'react';
import { Check, CheckCheck, ExternalLink, ShieldCheck, Trash2, X } from 'lucide-react';
import { v1 } from '../../../lib/apiV1';
import { useResource } from '../../../lib/useResource';
import { formatDateTime } from '../../../site/format';
import { Badge, Button, Card, EmptyState, ErrorState, Pagination, Skeleton, useToast } from '../../../ui';
import { ConfirmDialog } from '../account-shared';
import { errorText, query } from '../api';

const NEWS = '/admin/content/news';
const PAGE_SIZE = 20;

/**
 * "Discovered — needs review": articles that the GDELT and Hacker News searches found on publishers that are not on
 * the allowlist and that were not confirmed by two allowlisted publishers. Nothing here is public until approved.
 * "Approve all eligible" publishes, after confirmation, exactly the eligible articles the administrator was shown.
 */
export default function NewsReviewQueue({ domains, onChanged }) {
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState(null);
  const [checking, setChecking] = useState(false);
  const list = useResource(`${NEWS}/items${query({ approval: 'pending', page, page_size: PAGE_SIZE })}`);
  const { retry } = list;
  const items = list.data?.items || [];
  const added = domains.data?.items || [];

  function changed() { retry(); onChanged(); }

  async function decide(item, action) {
    await v1.post(`${NEWS}/items/${encodeURIComponent(item.id)}/${action}`);
    toast({ title: action === 'approve' ? 'Article published' : 'Article rejected', description: item.title, tone: 'success' });
    changed();
  }

  async function reviewEligible() {
    setChecking(true);
    try {
      const eligible = await v1.get(`${NEWS}/review/eligible`);
      if (!eligible.total) toast({ title: 'Nothing to approve', description: 'No waiting article is eligible: each is archived, too old, from a disabled source or a blocked publisher.', tone: 'info' });
      else setPending({ kind: 'eligible', eligible });
    } catch (cause) { toast({ title: 'Eligible articles could not be loaded', description: errorText(cause), tone: 'error' }); } finally { setChecking(false); }
  }

  async function confirm() {
    const { kind, item, domain } = pending;
    if (kind === 'eligible') {
      const result = await v1.post(`${NEWS}/review/approve-eligible`, { ids: pending.eligible.items.map((entry) => entry.id) });
      toast({ title: `${result.approved} article${result.approved === 1 ? '' : 's'} published`, tone: 'success' });
    } else if (kind === 'allow') {
      const result = await v1.post(`${NEWS}/discovery/domains`, { domain: item.publisher, list: 'allow' });
      toast({ title: `${result.domain} added to the allowlist`, description: `${result.published} waiting article${result.published === 1 ? '' : 's'} published.`, tone: 'success' });
    } else if (kind === 'block') {
      await v1.post(`${NEWS}/discovery/domains`, { domain: item.publisher, list: 'block' });
      await v1.post(`${NEWS}/items/${encodeURIComponent(item.id)}/reject`);
      toast({ title: `${item.publisher} blocked`, description: 'Its later search results are dropped.', tone: 'success' });
    } else {
      await v1.del(`${NEWS}/discovery/domains/${encodeURIComponent(domain.domain)}`);
      toast({ title: `${domain.domain} removed from the ${domain.list === 'allow' ? 'allowlist' : 'blocklist'}`, tone: 'success' });
    }
    setPending(null);
    changed();
  }

  return <div className="grid gap-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <p className="m-0 max-w-3xl text-sm text-muted">The daily search finds technology news worldwide. An article is published automatically only when its publisher is on the reviewed allowlist, or when two allowlisted publishers report the same story. Everything else waits here and is not public until you approve it.</p>
      {items.length > 0 && <Button icon={CheckCheck} loading={checking} onClick={reviewEligible}>Approve all eligible</Button>}
    </div>
    {list.loading ? <Skeleton className="h-24" /> : list.error ? <ErrorState title="The review queue could not be loaded" error={list.error} onRetry={retry} />
      : !items.length ? <EmptyState icon={ShieldCheck} title="Nothing waiting for review">Discovered articles from publishers that are not on the allowlist appear here after the daily 06:00 run.</EmptyState>
        : <ul className="m-0 grid list-none gap-3 p-0" aria-label="Articles waiting for review">
          {items.map((item) => <li key={item.id}><Card className="grid gap-2 p-4">
            <div className="grid gap-1">
              <a className="inline-flex items-start gap-1 font-semibold [overflow-wrap:anywhere]" href={item.original_url} target="_blank" rel="noopener noreferrer">
                {item.title}<ExternalLink size={14} aria-hidden="true" className="mt-1 shrink-0" /><span className="sr-only"> (opens the publisher's page)</span>
              </a>
              <p className="m-0 text-xs text-subtle">{item.publisher} · {formatDateTime(item.published_at)} · {item.category_label}
                {item.confirmed_by?.length ? ` · also reported by ${item.confirmed_by.join(', ')}` : ''}</p>
              {item.summary && <p className="m-0 text-sm text-muted">{item.summary}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" icon={Check} aria-label={`Approve ${item.title}`} onClick={() => decide(item, 'approve').catch((cause) => toast({ title: 'Not published', description: errorText(cause), tone: 'error' }))}>Approve</Button>
              <Button size="sm" icon={X} aria-label={`Reject ${item.title}`} onClick={() => decide(item, 'reject').catch((cause) => toast({ title: 'Not rejected', description: errorText(cause), tone: 'error' }))}>Reject</Button>
              <Button size="sm" icon={ShieldCheck} aria-label={`Add domain to allowlist: ${item.publisher}`} onClick={() => setPending({ kind: 'allow', item })}>Add domain to allowlist</Button>
              <Button size="sm" variant="ghost" aria-label={`Block domain: ${item.publisher}`} onClick={() => setPending({ kind: 'block', item })}>Block domain</Button>
            </div>
          </Card></li>)}
        </ul>}
    <Pagination page={page} pageSize={PAGE_SIZE} total={list.data?.total || 0} onChange={setPage} label="Review queue pages" />

    {added.length > 0 && <section aria-labelledby="discovery-domains" className="grid gap-2">
      <h2 id="discovery-domains" className="m-0 text-base font-semibold">Domains you added</h2>
      <ul className="m-0 grid list-none gap-2 p-0">
        {added.map((domain) => <li key={domain.domain}><Card className="flex flex-wrap items-center gap-2 p-3">
          <Badge tone={domain.list === 'allow' ? 'success' : 'danger'}>{domain.list === 'allow' ? 'Allowed' : 'Blocked'}</Badge>
          <strong className="[overflow-wrap:anywhere]">{domain.domain}</strong>
          <span className="text-xs text-subtle">{domain.created_by_name ? `by ${domain.created_by_name}, ` : ''}{formatDateTime(domain.created_at)}</span>
          <Button className="ml-auto" size="sm" variant="ghost" icon={Trash2} aria-label={`Remove ${domain.domain}`} onClick={() => setPending({ kind: 'remove', domain })}>Remove</Button>
        </Card></li>)}
      </ul>
    </section>}

    {pending?.kind === 'eligible' && <ConfirmDialog title={`Publish ${pending.eligible.total} waiting article${pending.eligible.total === 1 ? '' : 's'}?`} confirmLabel="Publish all" danger={false} onClose={() => setPending(null)} onConfirm={confirm}>
      <p className="m-0">These articles become public on the News page and in the student portal. Articles that are archived, older than the archive window, from a disabled source or from a blocked publisher are left waiting.</p>
      <ul className="m-0 grid max-h-56 list-disc gap-1 overflow-y-auto pl-5" aria-label="Articles to publish">
        {pending.eligible.items.map((entry) => <li key={entry.id} className="[overflow-wrap:anywhere]">{entry.title} <span className="text-subtle">({entry.publisher})</span></li>)}
      </ul>
    </ConfirmDialog>}
    {pending?.kind === 'allow' && <ConfirmDialog title="Add this publisher to the allowlist?" confirmLabel="Add to allowlist" danger={false} onClose={() => setPending(null)} onConfirm={confirm}>
      <p className="m-0">Articles from <strong>{pending.item.publisher}</strong> that are waiting for review are published now, and its future articles are published automatically. Only allowlist publishers with editorial standards and a corrections policy.</p>
    </ConfirmDialog>}
    {pending?.kind === 'block' && <ConfirmDialog title="Block this publisher?" confirmLabel="Block domain" onClose={() => setPending(null)} onConfirm={confirm}>
      <p className="m-0">This article is rejected and later search results from <strong>{pending.item.publisher}</strong> are dropped.</p>
    </ConfirmDialog>}
    {pending?.kind === 'remove' && <ConfirmDialog title="Remove this domain?" confirmLabel="Remove" onClose={() => setPending(null)} onConfirm={confirm}>
      <p className="m-0"><strong>{pending.domain.domain}</strong> goes back to the default rule. Articles already published stay published.</p>
    </ConfirmDialog>}
  </div>;
}
