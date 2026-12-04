import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Check, Edit2, Eye, ImagePlus, Plus, RefreshCw, Search, Trash2, Upload, X } from 'lucide-react';
import DashboardShell from '../components/DashboardShell';
import DashboardSheet from '../components/DashboardSheet';
import { api } from '../lib/api';
import { scheduleAfterEffect } from '../lib/scheduleAfterEffect';
import { PageHead, StateMessage } from './StudentDashboardPage';

const configs = {
  gallery: {
    endpoint:'/api/admin/gallery', title:'Gallery management', description:'Manage approved club photos stored on the server and shown on authorized gallery pages.',
    fields:[
      { key:'title', label:'Title', type:'text', required:true, maxLength:180 },
      { key:'caption', label:'Caption', type:'textarea', maxLength:1000 },
      { key:'altText', label:'Alternative text', type:'text', required:true, minLength:3, maxLength:300 },
      { key:'categoryId', label:'Album / category', type:'category' },
      { key:'status', label:'Publication', type:'status' },
      { key:'sortOrder', label:'Display order', type:'number' },
      { key:'file', label:'Image file', type:'file', accept:'image/jpeg,image/png,image/webp,image/gif,image/avif', multiple:true },
    ],
  },
  achievements: {
    endpoint:'/api/admin/achievements', title:'Achievements', description:'Manage verified individual and team achievements. Certificates stay private; only a published public achievement can expose its image.',
    fields:[
      { key:'title', label:'Achievement title', type:'text', required:true, maxLength:300 },
      { key:'description', label:'Description', type:'textarea', maxLength:5000 },
      { key:'achievementType', label:'Achievement type', type:'select', options:[['individual','Individual'],['team','Team']] },
      { key:'category', label:'Category', type:'text', maxLength:100 },
      { key:'eventName', label:'Competition or event', type:'text', maxLength:300 },
      { key:'eventDate', label:'Achievement date', type:'date' },
      { key:'awardDetails', label:'Award details', type:'textarea', maxLength:2000 },
      { key:'position', label:'Award or position', type:'text', maxLength:100 },
      { key:'studentIds', label:'Student IDs (one per line)', type:'textarea', help:'Use internal student IDs. Do not enter roll numbers, email addresses, or private certificate data.' },
      { key:'isPublic', label:'Visible on public pages', type:'checkbox' },
      { key:'status', label:'Publication', type:'status' },
      { key:'photo', label:'Achievement image', type:'file', accept:'image/jpeg,image/png,image/webp,image/gif,image/avif' },
      { key:'certificate', label:'Private supporting certificate', type:'file', accept:'application/pdf,image/jpeg,image/png,image/webp' },
    ],
  },
  guests: {
    endpoint:'/api/admin/guests', title:'Guest speakers', description:'Publish verified guest and visit details. Only use names and photographs approved for public display.',
    fields:[
      { key:'name', label:'Full name', type:'text', required:true, maxLength:200 },
      { key:'designation', label:'Designation', type:'text', maxLength:300 },
      { key:'organization', label:'Organization', type:'text', maxLength:300 },
      { key:'bio', label:'Biography', type:'textarea', maxLength:5000 },
      { key:'eventName', label:'Event title', type:'text', maxLength:300 },
      { key:'eventDate', label:'Visit date', type:'date' },
      { key:'isPublic', label:'Visible on public pages', type:'checkbox' },
      { key:'status', label:'Publication', type:'status' },
      { key:'sortOrder', label:'Display order', type:'number' },
      { key:'photo', label:'Approved guest photograph', type:'file', accept:'image/jpeg,image/png,image/webp,image/gif,image/avif' },
    ],
  },
};

const defaults = kind => Object.fromEntries(configs[kind].fields.filter(field => field.type !== 'file').map(field => [field.key,
  field.key === 'status' ? 'draft' : field.type === 'checkbox' ? true : field.type === 'number' ? 0 : field.key === 'achievementType' ? 'individual' : '',
]));

function formFrom(kind, row) {
  if (!row) return defaults(kind);
  if (kind === 'gallery') return {
    title:row.title || '', caption:row.caption || '', altText:row.alt_text || '', categoryId:row.category_id || '',
    fileId:row.file_id || '', status:row.status || 'draft', sortOrder:row.sort_order ?? 0,
  };
  if (kind === 'achievements') return {
    title:row.title || '', description:row.description || '', achievementType:row.achievement_type || 'individual',
    category:row.category || '', eventName:row.event_name || '', eventDate:dateInput(row.event_date),
    awardDetails:row.award_details || '', position:row.position || '',
    studentIds:(row.students || []).map(student => `${student.id}${student.role && student.role !== 'member' ? `, ${student.role}` : ''}`).join('\n'),
    isPublic:Boolean(row.is_public), status:row.status || 'draft', fileId:row.file_id || '', certificateFileId:row.certificate_file_id || '',
  };
  return {
    name:row.name || '', designation:row.designation || '', organization:row.organization || '', bio:row.bio || '',
    eventName:row.event_name || '', eventDate:dateInput(row.event_date), photoFileId:row.photo_file_id || '',
    isPublic:Boolean(row.is_public), status:row.status || 'draft', sortOrder:row.sort_order ?? 0,
  };
}

function dateInput(value) {
  if (!value) return '';
  const date = String(value).slice(0,10);
  return /^\d{4}-\d\d-\d\d$/.test(date) ? date : '';
}

function payloadFor(kind, form, fileIds = {}) {
  if (kind === 'gallery') return {
    title:form.title, caption:form.caption || '', altText:form.altText, categoryId:form.categoryId || null,
    fileId:fileIds.fileId || form.fileId, status:form.status, sortOrder:Number(form.sortOrder) || 0,
  };
  if (kind === 'achievements') return {
    title:form.title, description:form.description || '', achievementType:form.achievementType,
    category:form.category || '', eventName:form.eventName || '', eventDate:form.eventDate || null,
    awardDetails:form.awardDetails || '', position:form.position || '', isPublic:Boolean(form.isPublic), status:form.status,
    fileId:fileIds.fileId || form.fileId || null,
    certificateFileId:fileIds.certificateFileId || form.certificateFileId || null,
    studentIds:String(form.studentIds || '').split(/\n|,/).map(value => value.trim()).filter(Boolean).map(id => ({ id, role:'member' })),
  };
  return {
    name:form.name, designation:form.designation || '', organization:form.organization || '', bio:form.bio || '',
    eventName:form.eventName || '', eventDate:form.eventDate || null,
    photoFileId:fileIds.photoFileId || form.photoFileId || null, isPublic:Boolean(form.isPublic),
    status:form.status, sortOrder:Number(form.sortOrder) || 0,
  };
}

function titleFor(kind, row) { return kind === 'guests' ? row.name : row.title; }
function imageFor(kind, row) {
  const id = kind === 'gallery' ? row.file_id : kind === 'guests' ? row.photo_file_id : row.file_id;
  return id ? `/api/admin/files/${id}/preview` : '';
}

export default function AdminCatalogPage({ kind }) {
  const config = configs[kind];
  const [items,setItems] = useState([]);
  const [categories,setCategories] = useState([]);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const [message,setMessage] = useState(null);
  const [search,setSearch] = useState('');
  const [statusFilter,setStatusFilter] = useState('');
  const [page,setPage] = useState(0);
  const [selected,setSelected] = useState([]);
  const [editor,setEditor] = useState(null);
  const [files,setFiles] = useState({});
  const [busy,setBusy] = useState(false);
  const [progress,setProgress] = useState('');
  const [deleting,setDeleting] = useState(null);
  const [newCategory,setNewCategory] = useState('');
  const formRef = useRef(null);
  const returnFocusRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const requests = [api(config.endpoint)];
      if (kind === 'gallery') requests.push(api('/api/admin/categories'));
      const [data,categoriesData] = await Promise.all(requests);
      setError('');
      setItems(data.items || []);
      if (categoriesData) setCategories(categoriesData.items || []);
      setSelected([]);
    } catch (cause) { setError(cause.message); }
    finally { setLoading(false); }
  },[config.endpoint,kind]);

  useEffect(() => scheduleAfterEffect(load),[load]);

  const filtered = useMemo(() => items.filter(item => {
    const haystack = kind === 'guests'
      ? [item.name,item.designation,item.organization,item.event_name]
      : [item.title,item.description,item.caption,item.category,item.event_name];
    return (!statusFilter || item.status === statusFilter) && (!search.trim() || haystack.some(value => String(value || '').toLowerCase().includes(search.trim().toLowerCase())));
  }),[items,kind,search,statusFilter]);
  const pageSize = 12;
  const pageItems = filtered.slice(page * pageSize,(page + 1) * pageSize);
  const counts = useMemo(() => ({
    total:items.length, published:items.filter(item => item.status === 'published' && (item.is_public !== false)).length,
    drafts:items.filter(item => item.status === 'draft').length,
  }),[items]);

  function openCreate(event) {
    returnFocusRef.current = event?.currentTarget || null;
    setEditor({ id:null, form:defaults(kind) }); setFiles({}); setMessage(null); setProgress('');
  }
  function openEdit(event,item) {
    returnFocusRef.current = event.currentTarget;
    setEditor({ id:item.id, form:formFrom(kind,item) }); setFiles({}); setMessage(null); setProgress('');
  }
  function change(field,value) { setEditor(current => ({ ...current, form:{ ...current.form,[field]:value } })); }

  async function upload(file) {
    const body = new FormData(); body.append('file',file);
    return api('/api/admin/files',{ method:'POST', body });
  }

  async function save(event) {
    event.preventDefault();
    if (busy || !editor) return;
    const selectedFiles = files.file || [];
    if (kind === 'gallery' && !selectedFiles.length && !editor.form.fileId) {
      setMessage({ type:'error',text:'Choose an image before saving a gallery item.' }); return;
    }
    if (kind === 'gallery' && selectedFiles.length > 30) {
      setMessage({ type:'error',text:'Upload a maximum of 30 images at a time.' }); return;
    }
    setBusy(true); setMessage(null);
    try {
      if (kind === 'gallery' && selectedFiles.length > 1) {
        for (let index=0; index<selectedFiles.length; index++) {
          const file = selectedFiles[index];
          setProgress(`Uploading image ${index + 1} of ${selectedFiles.length}…`);
          const uploaded = await upload(file);
          const generated = (file.name || 'Club image').replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ').trim();
          await api(config.endpoint,{ method:'POST',body:JSON.stringify(payloadFor(kind,{
            ...editor.form, title:generated || editor.form.title, altText:generated || editor.form.altText,
          },{ fileId:uploaded.id })) });
        }
      } else {
        const fileIds = {};
        const fileFieldMap = kind === 'gallery' ? { file:'fileId' } : kind === 'achievements' ? { photo:'fileId',certificate:'certificateFileId' } : { photo:'photoFileId' };
        for (const [fileField,target] of Object.entries(fileFieldMap)) {
          const file = files[fileField]?.[0];
          if (file) { setProgress(`Uploading ${file.name}…`); fileIds[target] = (await upload(file)).id; }
        }
        setProgress('Saving record…');
        const payload = payloadFor(kind,editor.form,fileIds);
        await api(editor.id ? `${config.endpoint}/${editor.id}` : config.endpoint,{
          method:editor.id ? 'PUT' : 'POST',body:JSON.stringify(payload),
        });
      }
      setEditor(null); setFiles({}); setProgress('');
      setMessage({ type:'success',text:selectedFiles.length > 1 ? `${selectedFiles.length} gallery items saved as ${editor.form.status}.` : 'Record saved.' });
      await load();
    } catch (cause) { setMessage({ type:'error',text:cause.message }); }
    finally { setBusy(false); setProgress(''); }
  }

  async function changeStatus(item,status) {
    setBusy(true); setMessage(null);
    try {
      const form = { ...formFrom(kind,item),status };
      await api(`${config.endpoint}/${item.id}`,{ method:'PUT',body:JSON.stringify(payloadFor(kind,form)) });
      await load();
      setMessage({ type:'success',text:`“${titleFor(kind,item)}” updated.` });
    } catch (cause) { setMessage({ type:'error',text:cause.message }); }
    finally { setBusy(false); }
  }

  async function bulkStatus(status) {
    const targets = items.filter(item => selected.includes(item.id));
    if (!targets.length) return;
    setBusy(true); setMessage(null);
    try {
      for (const item of targets) {
        const form = { ...formFrom(kind,item),status };
        await api(`${config.endpoint}/${item.id}`,{ method:'PUT',body:JSON.stringify(payloadFor(kind,form)) });
      }
      await load(); setMessage({ type:'success',text:`Updated ${targets.length} selected records.` });
    } catch (cause) { setMessage({ type:'error',text:cause.message }); }
    finally { setBusy(false); }
  }

  async function remove(item) {
    if (deleting !== item.id) { setDeleting(item.id); return; }
    setBusy(true); setMessage(null);
    try {
      await api(`${config.endpoint}/${item.id}`,{ method:'DELETE' });
      setDeleting(null); await load(); setMessage({ type:'success',text:`“${titleFor(kind,item)}” deleted.` });
    } catch (cause) { setMessage({ type:'error',text:cause.message }); setDeleting(null); }
    finally { setBusy(false); }
  }

  async function addCategory(event) {
    event.preventDefault();
    const name = newCategory.trim();
    if (!name || busy) return;
    setBusy(true); setMessage(null);
    try {
      const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
      await api('/api/admin/categories',{ method:'POST',body:JSON.stringify({ name,slug,description:'' }) });
      const data = await api('/api/admin/categories'); setCategories(data.items || []);
      setNewCategory(''); setMessage({ type:'success',text:'Gallery category created.' });
    } catch (cause) { setMessage({ type:'error',text:cause.message }); }
    finally { setBusy(false); }
  }

  const selectedAll = pageItems.length > 0 && pageItems.every(item => selected.includes(item.id));
  const onField = (field,event) => {
    if (field.type === 'file') setFiles(current => ({ ...current,[field.key]:Array.from(event.target.files || []) }));
    else if (field.type === 'checkbox') change(field.key,event.target.checked);
    else change(field.key,event.target.value);
  };

  return <DashboardShell section={config.title}>
    <PageHead eyebrow="CONTENT MANAGEMENT" title={`${config.title}.`} text={config.description} action={<button className="dash-action" onClick={openCreate}><Plus size={16}/>Create record</button>} />
    {message && <StateMessage tone={message.type === 'error' ? 'error' : 'success'}>{message.text}</StateMessage>}
    {error && <StateMessage tone="error">{error} <button className="portal-secondary-button" onClick={load}>Retry</button></StateMessage>}
    <div className="portal-support-stats" aria-label={`${config.title} totals`}>
      <div><strong>{counts.total}</strong><span>Total records</span></div><div><strong>{counts.published}</strong><span>Public records</span></div><div><strong>{counts.drafts}</strong><span>Drafts</span></div>
    </div>
    {kind === 'gallery' && <section className="dash-card dash-section" aria-label="Gallery albums and categories">
      <div className="dash-section__head"><h2>Albums and categories</h2><span>{categories.length} categories</span></div>
      <form className="portal-form-actions" onSubmit={addCategory}>
        <label className="portal-field"><span>New album or category</span><input value={newCategory} onChange={event => setNewCategory(event.target.value)} maxLength={100} required /></label>
        <button className="portal-secondary-button" disabled={busy}><Plus size={15}/>Add category</button>
        {categories.map(category => <span className="dash-chip" key={category.id}>{category.name} · {category.item_count}</span>)}
      </form>
    </section>}
    <section className="dash-card dash-section">
      <div className="dash-section__head"><h2>Records</h2><button className="portal-secondary-button" disabled={loading} onClick={load}><RefreshCw size={15}/>Refresh</button></div>
      <div className="portal-directory-toolbar">
        <label className="portal-search"><Search size={16}/><span className="sr-only">Search records</span><input type="search" value={search} placeholder="Search records" onChange={event => { setPage(0);setSearch(event.target.value); }} /></label>
        <label className="portal-field portal-field--compact"><span>Status</span><select value={statusFilter} onChange={event => { setPage(0);setStatusFilter(event.target.value); }}><option value="">All statuses</option><option value="draft">Draft</option><option value="published">Published</option><option value="hidden">Hidden / archived</option></select></label>
      </div>
      {selected.length > 0 && <div className="portal-form-actions" aria-live="polite"><span>{selected.length} selected</span><button className="portal-secondary-button" disabled={busy} onClick={() => bulkStatus('published')}><Check size={15}/>Publish selected</button><button className="portal-secondary-button" disabled={busy} onClick={() => bulkStatus('hidden')}><Archive size={15}/>Hide selected</button><button className="portal-secondary-button" disabled={busy} onClick={() => setSelected([])}><X size={15}/>Clear selection</button></div>}
      {loading && <StateMessage>Loading records…</StateMessage>}
      {!loading && !error && filtered.length === 0 && <div className="portal-empty-state"><ImagePlus size={26}/><h3>{search || statusFilter ? 'No matching records' : 'No records yet'}</h3><p>{search || statusFilter ? 'Adjust the search or status filter.' : 'Add genuine, approved content when it is available.'}</p></div>}
      {!loading && filtered.length > 0 && <div className="admin-table-wrap"><table className="dash-table"><thead><tr><th><input type="checkbox" aria-label="Select page records" checked={selectedAll} onChange={event => setSelected(event.target.checked ? [...new Set([...selected,...pageItems.map(item => item.id)])] : selected.filter(id => !pageItems.some(item => item.id === id)))} /></th><th>Record</th><th>Status</th><th>Updated</th><th>Actions</th></tr></thead><tbody>
        {pageItems.map(item => <tr key={item.id}>
          <td><input type="checkbox" aria-label={`Select ${titleFor(kind,item)}`} checked={selected.includes(item.id)} onChange={event => setSelected(current => event.target.checked ? [...new Set([...current,item.id])] : current.filter(id => id !== item.id))}/></td>
          <td><div className="admin-catalog-record">{imageFor(kind,item) && <img src={imageFor(kind,item)} alt="" loading="lazy"/>}<div><strong>{titleFor(kind,item) || 'Untitled record'}</strong><small>{kind === 'guests' ? [item.designation,item.organization].filter(Boolean).join(' · ') : [item.category || item.event_name,item.event_date].filter(Boolean).join(' · ')}</small></div></div></td>
          <td><span className={`dash-chip ${item.status === 'published' && item.is_public !== false ? 'is-active' : ''}`}>{item.status}{item.is_public === false ? ' · private' : ''}</span></td>
          <td>{item.updated_at ? new Date(item.updated_at).toLocaleDateString() : '—'}</td>
          <td><div className="cms-row-actions">
            <button disabled={busy} onClick={event => openEdit(event,item)}><Edit2 size={14}/>Edit</button>
            <button disabled={busy} onClick={() => changeStatus(item,item.status === 'published' ? 'draft' : 'published')} aria-label={item.status === 'published' ? `Unpublish ${titleFor(kind,item)}` : `Publish ${titleFor(kind,item)}`}><Eye size={14}/>{item.status === 'published' ? 'Unpublish' : 'Publish'}</button>
            <button className="danger" disabled={busy} onClick={() => remove(item)}><Trash2 size={14}/>{deleting === item.id ? 'Confirm delete' : 'Delete'}</button>
            {deleting === item.id && <button disabled={busy} onClick={() => setDeleting(null)}>Cancel</button>}
          </div></td>
        </tr>)}
      </tbody></table></div>}
      {filtered.length > pageSize && <div className="portal-directory-more"><span>Showing {page * pageSize + 1}–{Math.min((page + 1) * pageSize,filtered.length)} of {filtered.length}</span><button className="portal-secondary-button" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous</button><button className="portal-secondary-button" disabled={(page + 1) * pageSize >= filtered.length} onClick={() => setPage(value => value + 1)}>Next</button></div>}
    </section>
    {editor && <DashboardSheet title={editor.id ? 'Edit record' : kind === 'gallery' ? 'Add gallery media' : 'Create record'} eyebrow={config.title.toUpperCase()} onClose={() => !busy && setEditor(null)} busy={busy} returnFocusRef={returnFocusRef}>
      <form ref={formRef} className="dash-form" onSubmit={save}>
        {config.fields.map(field => <div className="dash-form__row" key={field.key}>
          {field.type === 'checkbox' ? <label className="portal-check-field"><input type="checkbox" checked={Boolean(editor.form[field.key])} onChange={event => onField(field,event)}/><span>{field.label}</span></label> : <>
            <label htmlFor={`catalog-${kind}-${field.key}`}>{field.label}{field.required ? ' *' : ''}</label>
            {field.type === 'textarea' ? <textarea id={`catalog-${kind}-${field.key}`} value={editor.form[field.key] || ''} onChange={event => onField(field,event)} maxLength={field.maxLength} rows={field.key === 'description' || field.key === 'bio' || field.key === 'caption' ? 4 : 3} required={field.required} aria-describedby={field.help ? `catalog-help-${field.key}` : undefined}/>
            : field.type === 'select' || field.type === 'status' || field.type === 'category' ? <select id={`catalog-${kind}-${field.key}`} value={editor.form[field.key] || ''} onChange={event => onField(field,event)} required={field.required}>
              {field.type === 'category' && <option value="">Unassigned</option>}
              {field.type === 'status' && [['draft','Draft'],['published','Published'],['hidden','Hidden / archived']].map(([value,label]) => <option value={value} key={value}>{label}</option>)}
              {field.type === 'category' && categories.map(category => <option value={category.id} key={category.id}>{category.name}</option>)}
              {field.options?.map(([value,label]) => <option value={value} key={value}>{label}</option>)}
            </select>
            : field.type === 'file' ? <><input id={`catalog-${kind}-${field.key}`} type="file" accept={field.accept} multiple={field.multiple && !editor.id} onChange={event => onField(field,event)} required={field.key === 'file' && kind === 'gallery' && !editor.id && !editor.form.fileId}/><small>{field.multiple ? 'Choose up to 30 genuine image files. Bulk upload creates one draft or published entry for each file.' : 'Files are stored on the server hard disk. Upload a replacement only when needed.'}</small></>
            : <input id={`catalog-${kind}-${field.key}`} type={field.type === 'number' ? 'number' : field.type} value={editor.form[field.key] ?? ''} onChange={event => onField(field,event)} required={field.required} minLength={field.minLength} maxLength={field.maxLength} />}
            {field.help && <small id={`catalog-help-${field.key}`}>{field.help}</small>}
          </>}
        </div>)}
        {progress && <p role="status" aria-live="polite">{progress}</p>}
        <div className="dash-form__actions"><button type="button" disabled={busy} onClick={() => setEditor(null)}><X size={16}/>Cancel</button><button type="submit" className="dash-action" disabled={busy}><Upload size={16}/>{busy ? 'Saving…' : editor.id ? 'Save changes' : 'Create record'}</button></div>
      </form>
    </DashboardSheet>}
  </DashboardShell>;
}
