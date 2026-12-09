// Labels shared by the public, student and administrator report screens.

export const REPORT_KINDS = Object.freeze({
  daily: 'Daily report',
  weekly: 'Weekly report',
  monthly: 'Monthly report',
  category: 'Category report',
  research: 'Research and innovation',
});

export const REPORT_KIND_FILTERS = [{ value: '', label: 'All reports' }, ...Object.entries(REPORT_KINDS).map(([value, label]) => ({ value, label }))];

export const EVIDENCE = Object.freeze({
  'peer-reviewed': { label: 'Peer-reviewed research', tone: 'success' },
  preprint: { label: 'Preprint (not peer reviewed)', tone: 'warning' },
  announcement: { label: 'Official announcement', tone: 'info' },
  news: { label: 'News report', tone: 'neutral' },
  editorial: { label: 'Editorial and opinion', tone: 'violet' },
  event: { label: 'Event listing', tone: 'cyan' },
  club: { label: 'SIET AI Club', tone: 'cyan' },
});

export const REPORT_STATUS = Object.freeze({
  draft: { label: 'Draft', tone: 'neutral' },
  in_review: { label: 'In review', tone: 'info' },
  approved: { label: 'Approved', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  published: { label: 'Published', tone: 'success' },
  unpublished: { label: 'Unpublished', tone: 'warning' },
  archived: { label: 'Archived', tone: 'neutral' },
});

export const METHOD_NOTE = Object.freeze({
  digest: 'Headline digest: assembled automatically from the published articles of the period. Summaries are the publishers\' own, where they permit one; otherwise only the headline and a link are given.',
  narrative: 'AI-assisted narrative: written from the cited articles\' permitted summaries, checked so that every statement cites its sources, and approved by a club editor before publication.',
});

export function reportPath(slug, portal = false) {
  return `${portal ? '/student' : ''}/news/reports/${encodeURIComponent(slug)}`;
}

export function articlePath(id, portal = false) {
  return `${portal ? '/student' : ''}/news/article/${encodeURIComponent(id)}`;
}
