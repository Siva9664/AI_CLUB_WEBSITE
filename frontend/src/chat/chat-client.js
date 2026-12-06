import { apiV1, safeUrl } from '../lib/apiV1';

export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_HISTORY = 10;

/** Only role/content pairs of earlier turns are sent — never user or page data. */
export function buildHistory(messages) {
  return messages
    .filter((item) => (item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string' && item.content && !item.error)
    .slice(-MAX_HISTORY)
    .map((item) => ({ role: item.role, content: item.content.slice(0, 2000) }));
}

export async function askClub(message, previous) {
  const text = String(message || '').trim().slice(0, MAX_MESSAGE_LENGTH);
  const history = buildHistory(previous);
  const body = history.length ? { message: text, history } : { message: text };
  const data = await apiV1('/public/chat', { method: 'POST', body });
  return {
    answer: typeof data?.answer === 'string' ? data.answer : '',
    fallback: data?.fallback === true,
    sources: Array.isArray(data?.sources)
      ? data.sources.map((source) => ({ title: String(source?.title || source?.url || 'Source'), url: safeUrl(source?.url) })).filter((source) => source.url)
      : [],
  };
}

export function chatErrorMessage(error) {
  if (error?.status === 429) return 'You are sending messages quickly. Please wait a moment and try again.';
  if (error?.status === 404) return 'The club assistant is not available yet. Please use the Contact Us page.';
  if (error?.status === 422) return 'Please rephrase your question (up to 1000 characters).';
  return error?.message || 'The assistant could not answer right now. Please try again.';
}

/**
 * The floating button is hidden where it would cover work: every administration page (table actions, cards)
 * and the examination screen.
 */
export function chatAllowedOn(pathname) {
  return !/^\/admin(\/|$)/.test(pathname) && !/^\/student\/attempts\/[^/]+\/?$/.test(pathname);
}
