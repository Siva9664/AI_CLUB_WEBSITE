import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Bot, ExternalLink, Loader2, MessageSquareText, Send, X } from 'lucide-react';
import { Badge, cx, useFocusTrap } from '../ui';
import { chatAllowedOn, askClub, chatErrorMessage, MAX_MESSAGE_LENGTH } from './chat-client';

export const OPEN_CHAT_EVENT = 'aiclub:open-chat';

function Source({ source }) {
  if (source.url.startsWith('/')) return <Link to={source.url} className="chat-source">{source.title}</Link>;
  return <a href={source.url} target="_blank" rel="noopener noreferrer" className="chat-source">{source.title}<ExternalLink size={12} aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span></a>;
}

function ChatPanel({ onClose, messages, setMessages }) {
  const panelRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const id = useId();
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  useFocusTrap(panelRef, { onEscape: onClose, initialFocusRef: inputRef, lockScroll: false });

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages, pending]);

  async function send(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || pending) return;
    const earlier = messages;
    setMessages((items) => [...items, { role: 'user', content: text }]);
    setDraft('');
    setPending(true);
    try {
      const reply = await askClub(text, earlier);
      setMessages((items) => [...items, { role: 'assistant', content: reply.answer || 'No answer is available for that question yet.', sources: reply.sources, fallback: reply.fallback }]);
    } catch (error) {
      setMessages((items) => [...items, { role: 'assistant', content: chatErrorMessage(error), error: true }]);
    } finally {
      setPending(false);
      inputRef.current?.focus();
    }
  }

  return <div ref={panelRef} role="dialog" aria-modal="false" aria-labelledby={`${id}-title`} className="chat-panel ui-glass" tabIndex={-1}>
    <div className="flex items-center gap-3 border-b border-line px-4 py-3">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-surface-2 text-link" aria-hidden="true"><Bot size={18} /></span>
      <div className="min-w-0 flex-1">
        <h2 id={`${id}-title`} className="m-0 text-base">Club assistant</h2>
        <p className="m-0 text-xs text-subtle">Answers come from published club information.</p>
      </div>
      <button type="button" className="ui-icon-btn ui-icon-btn--sm" onClick={onClose} aria-label="Close club assistant"><X size={16} aria-hidden="true" /></button>
    </div>
    <div ref={listRef} className="chat-log" role="log" aria-live="polite" aria-relevant="additions">
      {messages.length === 0 && <p className="m-0 rounded-xl bg-surface-2 p-3 text-sm text-muted">Ask about the club, its activities, the gallery or how to get in touch.</p>}
      {messages.map((message, index) => <div key={index} className={cx('chat-msg', message.role === 'user' ? 'chat-msg--user' : 'chat-msg--bot', message.error && 'chat-msg--error')}>
        <span className="sr-only">{message.role === 'user' ? 'You said:' : 'Assistant:'}</span>
        {message.fallback && <Badge tone="violet" className="mb-1.5">FAQ mode</Badge>}
        <p className="m-0 whitespace-pre-line">{message.content}</p>
        {message.sources?.length > 0 && <div className="mt-2 grid gap-1"><span className="text-xs font-semibold text-subtle">Sources</span><ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">{message.sources.map((source) => <li key={source.url}><Source source={source} /></li>)}</ul></div>}
      </div>)}
      {pending && <div className="chat-msg chat-msg--bot inline-flex items-center gap-2 text-muted" role="status"><Loader2 size={15} className="animate-spin" aria-hidden="true" />Thinking…</div>}
    </div>
    <form onSubmit={send} className="flex items-end gap-2 border-t border-line p-3">
      <label htmlFor={`${id}-input`} className="sr-only">Your question</label>
      <textarea ref={inputRef} id={`${id}-input`} rows={1} value={draft} maxLength={MAX_MESSAGE_LENGTH} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) send(event); }} placeholder="Ask a question…" className="ui-input min-h-11 resize-none py-2.5" />
      <button type="submit" className="ui-btn ui-btn--primary h-11 w-11 flex-none p-0" disabled={!draft.trim() || pending} aria-label="Send question"><Send size={17} aria-hidden="true" /></button>
    </form>
  </div>;
}

/** Floating club-information assistant (POST /api/v1/public/chat). */
export default function ChatWidget() {
  const { pathname } = useLocation();
  return chatAllowedOn(pathname) ? <ChatAssistant /> : null;
}

function ChatAssistant() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const launcherRef = useRef(null);
  const location = useLocation();
  const [handledKey, setHandledKey] = useState(null);
  if (location.state?.openChat && handledKey !== location.key) { setHandledKey(location.key); setOpen(true); }

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_CHAT_EVENT, show);
    return () => window.removeEventListener(OPEN_CHAT_EVENT, show);
  }, []);

  return <>
    {open && <ChatPanel onClose={() => { setOpen(false); launcherRef.current?.focus(); }} messages={messages} setMessages={setMessages} />}
    <button ref={launcherRef} type="button" className="chat-launcher" aria-label={open ? 'Close club assistant' : 'Open club assistant'} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      {open ? <X size={22} aria-hidden="true" /> : <MessageSquareText size={22} aria-hidden="true" />}
    </button>
  </>;
}
