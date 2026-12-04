// Admin Content Management — covers all content_entries: Home, About, Vision, Mission,
// Faculty, Leadership, Announcements, Events, Contact, Social links, Stats, etc.
import { Edit2, Eye, EyeOff, Plus, Save, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import DashboardShell from '../components/DashboardShell';
import DashboardSheet from '../components/DashboardSheet';
import { api } from '../lib/api';
import { scheduleAfterEffect } from '../lib/scheduleAfterEffect';
import { PageHead, StateMessage } from './StudentDashboardPage';

const PAGE_OPTIONS = [
  { key: 'home',     label: 'Home' },
  { key: 'about',    label: 'About / Vision / Mission' },
  { key: 'events',   label: 'Events' },
  { key: 'gallery',  label: 'Gallery' },
  { key: 'news',     label: 'News' },
  { key: 'guests',   label: 'Our Guests' },
  { key: 'achievements', label: 'Achievements' },
];

const SECTION_OPTIONS = [
  'hero','about','vision','mission','faculty','leadership','announcement',
  'event','projects','contact','social','stats','team','partner','highlight','feature',
];

const emptyForm = {
  type: 'page-section',
  pageKey: 'home',
  sectionKey: 'hero',
  title: '',
  excerpt: '',
  body: '',
  payload: '{}',
  status: 'draft',
  sortOrder: 0,
};

function payloadObj(str) {
  try { return JSON.parse(str); } catch { return {}; }
}

export default function AdminContentPage({ pageKey:lockedPageKey=null, contentType=null, sectionKey:lockedSectionKey=null, pageTitle=null, previewOnly=false }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState(null);
  const [filterPage, setFilterPage] = useState(lockedPageKey || 'all');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const panelTrigger = useRef(null);
  const uid = useId();

  const load = useCallback(async () => {
    try {
      const data = await api('/api/admin/content');
      setItems(data.items);
      setError('');
    } catch (cause) { setError(cause.message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => scheduleAfterEffect(load), [load]);

  function change(field, value) { setForm(c => ({ ...c, [field]: value })); }
  function beginCreate() {
    setEditingId(null);
    setForm({ ...emptyForm, ...(lockedPageKey ? { pageKey:lockedPageKey } : {}), ...(contentType ? { type:contentType } : {}), ...(lockedSectionKey ? { sectionKey:lockedSectionKey } : {}) });
    setShowForm(true); setMessage(null);
  }
  function beginEdit(item) {
    setEditingId(item.id);
    setForm({
      type: item.type,
      pageKey: item.page_key,
      sectionKey: item.section_key,
      title: item.title,
      excerpt: item.excerpt || '',
      body: item.body || '',
      payload: JSON.stringify(item.payload || {}, null, 2),
      status: item.status,
      sortOrder: item.sort_order ?? 0,
    });
    setShowForm(true); setMessage(null);
  }
  function closeForm() { setShowForm(false); setEditingId(null); setForm(emptyForm); }

  async function save(event) {
    event.preventDefault();
    setSubmitting(true); setMessage(null);
    try {
      const body = {
        type: form.type,
        pageKey: form.pageKey,
        sectionKey: form.sectionKey,
        title: form.title,
        excerpt: form.excerpt,
        body: form.body,
        payload: payloadObj(form.payload),
        status: form.status,
        sortOrder: Number(form.sortOrder) || 0,
      };
      await api(editingId ? `/api/admin/content/${editingId}` : '/api/admin/content', {
        method: editingId ? 'PUT' : 'POST',
        body: JSON.stringify(body),
      });
      closeForm();
      setMessage({ type: 'success', text: editingId ? 'Content entry updated.' : 'Content entry created.' });
      await load();
    } catch (cause) { setMessage({ type: 'error', text: cause.message }); }
    finally { setSubmitting(false); }
  }

  async function toggleStatus(item) {
    const next = item.status === 'published' ? 'draft' : 'published';
    try {
      await api(`/api/admin/content/${item.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          type: item.type, pageKey: item.page_key, sectionKey: item.section_key,
          title: item.title, excerpt: item.excerpt, body: item.body,
          payload: item.payload, status: next, sortOrder: item.sort_order ?? 0,
        }),
      });
      setItems(curr => curr.map(i => i.id === item.id ? { ...i, status: next } : i));
    } catch (cause) { setMessage({ type: 'error', text: cause.message }); }
  }

  async function remove(item) {
    if (deleting === item.id) {
      try {
        await api(`/api/admin/content/${item.id}`, { method: 'DELETE' });
        setItems(curr => curr.filter(i => i.id !== item.id));
        setDeleting(null);
        setMessage({ type: 'success', text: 'Content entry deleted.' });
      } catch (cause) { setMessage({ type: 'error', text: cause.message }); setDeleting(null); }
    } else {
      setDeleting(item.id);
      setTimeout(() => setDeleting(d => d === item.id ? null : d), 4000);
    }
  }

  const filtered = items.filter(item => (filterPage === 'all' || item.page_key === filterPage) && (!contentType || item.type === contentType) && (!lockedSectionKey || item.section_key === lockedSectionKey));

  return (
    <DashboardShell section="Content Management">
      <PageHead
        eyebrow="ADMINISTRATION"
        title={`${pageTitle || 'Website content'}.`}
        text={previewOnly ? 'Preview the currently published public website in a separate view.' : 'Manage database-backed public content. Drafts remain unpublished until you publish them.'}
        action={
          !previewOnly && <button className="dash-action" ref={panelTrigger} onClick={beginCreate}>
            <Plus size={16} /> New entry
          </button>
        }
      />
      {previewOnly && <section className="dash-card dash-section"><div className="dash-section__head"><h2>Published website</h2><a className="portal-secondary-button" href="/" target="_blank" rel="noreferrer">Open public site</a></div><iframe className="admin-site-preview" title="Published AI Club website preview" src="/" loading="lazy"/></section>}
      {message && (
        <StateMessage tone={message.type === 'error' ? 'error' : 'success'}>
          {message.text}
        </StateMessage>
      )}

      {/* Filter by page */}
      {!previewOnly && !lockedPageKey && <div className="dash-tabs" role="tablist" aria-label="Filter by page">
        <button
          role="tab"
          aria-selected={filterPage === 'all'}
          className={filterPage === 'all' ? 'active' : ''}
          onClick={() => setFilterPage('all')}
        >All</button>
        {PAGE_OPTIONS.map(p => (
          <button
            key={p.key}
            role="tab"
            aria-selected={filterPage === p.key}
            className={filterPage === p.key ? 'active' : ''}
            onClick={() => setFilterPage(p.key)}
          >{p.label}</button>
        ))}
      </div>}

      {error && <StateMessage tone="error">{error}</StateMessage>}
      {loading && <StateMessage>Loading content…</StateMessage>}

      {!previewOnly && !loading && !error && filtered.length === 0 && (
        <StateMessage>
          No content entries yet for this page. Create the first one to populate the public website.
        </StateMessage>
      )}

      {!previewOnly && !loading && filtered.length > 0 && (
        <section className="dash-card dash-section" aria-label="Content entries">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Title</th>
                <th>Page / Section</th>
                <th>Status</th>
                <th>Sort</th>
                <th>Updated</th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(item => (
                <tr key={item.id}>
                  <td>{item.title}</td>
                  <td><code>{item.page_key}/{item.section_key}</code></td>
                  <td>
                    <span className={`dash-chip ${item.status === 'published' ? 'is-active' : ''}`}>
                      {item.status}
                    </span>
                  </td>
                  <td>{item.sort_order}</td>
                  <td>{item.updated_at ? new Date(item.updated_at).toLocaleDateString() : '—'}</td>
                  <td className="admin-table__actions">
                    <button
                      className="portal-icon-button"
                      aria-label={item.status === 'published' ? 'Unpublish' : 'Publish'}
                      onClick={() => toggleStatus(item)}
                      title={item.status === 'published' ? 'Unpublish' : 'Publish'}
                    >
                      {item.status === 'published' ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                    <button
                      className="portal-icon-button"
                      aria-label={`Edit ${item.title}`}
                      onClick={() => beginEdit(item)}
                    >
                      <Edit2 size={16} />
                    </button>
                    <button
                      className={`portal-icon-button${deleting === item.id ? ' is-danger' : ''}`}
                      aria-label={deleting === item.id ? 'Confirm delete' : `Delete ${item.title}`}
                      onClick={() => remove(item)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {showForm && !previewOnly && (
        <DashboardSheet
          title={editingId ? 'Edit content entry' : 'New content entry'}
          returnFocusRef={panelTrigger}
          onClose={closeForm}
        >
          <form onSubmit={save} className="dash-form">
            <div className="dash-form__row">
              <label htmlFor={`${uid}-page`}>Page</label>
              <select id={`${uid}-page`} value={form.pageKey} onChange={e => change('pageKey', e.target.value)} required>
                {(lockedPageKey ? PAGE_OPTIONS.filter(page => page.key === lockedPageKey) : PAGE_OPTIONS).map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
              </select>
            </div>
            <div className="dash-form__row">
              <label htmlFor={`${uid}-section`}>Section key</label>
              <input
                id={`${uid}-section`}
                list={`${uid}-section-list`}
                value={form.sectionKey}
                onChange={e => change('sectionKey', e.target.value)}
                placeholder="e.g. hero, about, vision"
                required
              />
              <datalist id={`${uid}-section-list`}>
                {SECTION_OPTIONS.filter(section => !lockedSectionKey || section === lockedSectionKey).map(s => <option key={s} value={s} />)}
              </datalist>
            </div>
            <div className="dash-form__row">
              <label htmlFor={`${uid}-type`}>Entry type</label>
              <select id={`${uid}-type`} value={form.type} onChange={e => change('type', e.target.value)} required>
                {contentType ? <option value={contentType}>{contentType}</option> : <option value="page-section">Page section</option>}
                {!contentType && <>
                <option value="article">Article</option>
                <option value="announcement">Announcement</option>
                <option value="event">Event</option>
                <option value="gallery">Gallery</option>
                <option value="news">News</option>
                </>}
              </select>
            </div>
            <div className="dash-form__row">
              <label htmlFor={`${uid}-title`}>Title</label>
              <input id={`${uid}-title`} value={form.title} onChange={e => change('title', e.target.value)} required maxLength={240} />
            </div>
            <div className="dash-form__row">
              <label htmlFor={`${uid}-excerpt`}>Excerpt</label>
              <input id={`${uid}-excerpt`} value={form.excerpt} onChange={e => change('excerpt', e.target.value)} maxLength={1000} />
            </div>
            <div className="dash-form__row">
              <label htmlFor={`${uid}-body`}>Body (markdown)</label>
              <textarea
                id={`${uid}-body`}
                value={form.body}
                onChange={e => change('body', e.target.value)}
                rows={6}
                maxLength={50000}
              />
            </div>
            <div className="dash-form__row">
              <label htmlFor={`${uid}-payload`}>Extra data (JSON)</label>
              <textarea
                id={`${uid}-payload`}
                value={form.payload}
                onChange={e => change('payload', e.target.value)}
                rows={4}
                placeholder="{}"
                spellCheck="false"
              />
            </div>
            <div className="dash-form__row">
              <label htmlFor={`${uid}-status`}>Status</label>
              <select id={`${uid}-status`} value={form.status} onChange={e => change('status', e.target.value)}>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="hidden">Hidden</option>
              </select>
            </div>
            <div className="dash-form__row">
              <label htmlFor={`${uid}-sort`}>Sort order</label>
              <input id={`${uid}-sort`} type="number" value={form.sortOrder} onChange={e => change('sortOrder', e.target.value)} />
            </div>
            <div className="dash-form__actions">
              <button type="button" onClick={closeForm} disabled={submitting}>
                <X size={16} /> Cancel
              </button>
              <button type="submit" className="dash-action" disabled={submitting}>
                <Save size={16} /> {submitting ? 'Saving…' : 'Save entry'}
              </button>
            </div>
          </form>
        </DashboardSheet>
      )}
    </DashboardShell>
  );
}
