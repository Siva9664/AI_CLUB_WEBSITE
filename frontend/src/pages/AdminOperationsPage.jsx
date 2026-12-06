import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Download, FileText, RefreshCw, Search, Settings2, Trash2, Upload } from 'lucide-react';
import DashboardShell from '../components/DashboardShell';
import { api } from '../lib/api';
import { scheduleAfterEffect } from '../lib/scheduleAfterEffect';
import { PageHead, StateMessage } from './StudentDashboardPage';

const settingGroups = {
  General:[
    ['site.name','Website name','text'],['club.name','Club name','text'],['institution.name','Institution name','text'],
    ['site.description','Website description','textarea'],['site.timezone','Default timezone','text'],['site.copyright','Copyright text','text'],
  ],
  Branding:[['branding.logo','Website logo URL','url'],['branding.dashboardLogo','Dashboard logo URL','url'],['branding.favicon','Favicon URL','url'],['branding.socialImage','Social sharing image URL','url'],['branding.themeColor','Theme color (hex)','text']],
  Contact:[['contact.email','Official email','email'],['contact.phone','Contact phone','tel'],['contact.address','Office address','textarea'],['contact.availability','Contact availability','text'],['site.url','Website URL','url']],
  Social:[['social.linkedin','LinkedIn URL','url'],['social.instagram','Instagram URL','url'],['social.github','GitHub URL','url']],
  SEO:[['seo.title','Default page title','text'],['seo.description','Meta description','textarea'],['seo.openGraphTitle','Open Graph title','text'],['seo.openGraphDescription','Open Graph description','textarea'],['seo.canonicalBase','Canonical URL base','url']],
  Behavior:[['registration.enabled','Public registration available','checkbox'],['gallery.defaultVisibility','Default gallery visibility','select'],['news.enabled','News collection enabled','checkbox'],['announcement.enabled','Show announcement banner','checkbox'],['announcement.text','Announcement message','textarea'],['maintenance.enabled','Maintenance mode','checkbox']],
  'Navigation and Footer':[
    ['navigation.items','Public navigation links (JSON array)','json'],['footer.description','Footer description','textarea'],
    ['footer.quickLinks','Footer links (JSON array)','json'],['footer.contact.email','Footer contact email','email'],
    ['footer.contact.address','Footer address','textarea'],['footer.socialLinks','Footer social links (JSON array)','json'],
    ['footer.copyright','Footer copyright','text'],
  ],
};

const fileSize = size => {
  const bytes = Number(size) || 0;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

export default function AdminOperationsPage({ mode, initialTab }) {
  if (mode === 'files') return <FileManagerPage/>;
  if (mode === 'settings') return <SettingsPage initialTab={initialTab}/>;
  if (mode === 'activity') return <ActivityPage/>;
  return <SystemHealthPage/>;
}

function FileManagerPage() {
  const [items,setItems] = useState([]);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [message,setMessage] = useState(null);
  const [search,setSearch] = useState('');

  const load = useCallback(async () => {
    try { const data = await api('/api/admin/files');setError('');setItems(data.items || []); }
    catch (cause) { setError(cause.message); }
    finally { setLoading(false); }
  },[]);
  useEffect(() => scheduleAfterEffect(load),[load]);
  const filtered = items.filter(item => [item.original_name,item.associated_module,item.uploaded_by_name,item.kind].some(value => String(value || '').toLowerCase().includes(search.trim().toLowerCase())));

  async function uploadFile(file,event) {
    if (!file || busy) return;
    setBusy(true);setMessage(null);
    try {
      const body = new FormData();body.append('file',file);
      await api('/api/admin/files',{method:'POST',body});
      if (event?.target) event.target.value = '';
      setMessage({type:'success',text:'File uploaded to local server storage.'});await load();
    } catch (cause) { setMessage({type:'error',text:cause.message}); }
    finally { setBusy(false); }
  }

  async function replaceFile(id,file,event) {
    if (!file || busy) return;
    setBusy(true);setMessage(null);
    try {
      const body = new FormData();body.append('file',file);
      await api(`/api/admin/files/${id}`,{method:'PUT',body});
      if (event?.target) event.target.value = '';
      setMessage({type:'success',text:'File replaced.'});await load();
    } catch (cause) { setMessage({type:'error',text:cause.message}); }
    finally { setBusy(false); }
  }

  async function deleteFile(item) {
    if (Number(item.reference_count) > 0) { setMessage({type:'error',text:'This file is referenced by content and cannot be deleted yet.'});return; }
    if (!window.confirm(`Delete ${item.original_name}? This permanently removes the local file.`)) return;
    setBusy(true);setMessage(null);
    try { await api(`/api/admin/files/${item.id}`,{method:'DELETE'});setMessage({type:'success',text:'File deleted.'});await load(); }
    catch (cause) { setMessage({type:'error',text:cause.message}); }
    finally { setBusy(false); }
  }

  return <DashboardShell section="File Manager">
    <PageHead eyebrow="SYSTEM ADMINISTRATION" title="File manager." text="Review server-stored media and documents, their public status, and their database references." action={<label className="dash-action admin-upload-control"><Upload size={16}/>Upload file<input type="file" onChange={event=>uploadFile(event.target.files?.[0],event)} disabled={busy}/></label>}/>
    {message && <StateMessage tone={message.type === 'error' ? 'error' : 'success'}>{message.text}</StateMessage>}
    {error && <StateMessage tone="error">{error} <button className="portal-secondary-button" onClick={load}>Retry</button></StateMessage>}
    <section className="dash-card dash-section">
      <div className="dash-section__head"><h2>Stored files</h2><button className="portal-secondary-button" onClick={load} disabled={loading}><RefreshCw size={15}/>Refresh</button></div>
      <label className="portal-search"><Search size={16}/><span className="sr-only">Search files</span><input type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Search name, module, uploader, or type"/></label>
      {loading && <StateMessage>Loading stored files…</StateMessage>}
      {!loading && !error && filtered.length===0 && <div className="portal-empty-state"><FileText size={26}/><h3>{search?'No matching files':'No files uploaded'}</h3><p>Uploaded content stays on this server’s local disk.</p></div>}
      {!loading && filtered.length>0 && <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>File</th><th>Type and size</th><th>Module / references</th><th>Visibility</th><th>Uploaded</th><th>Actions</th></tr></thead><tbody>
        {filtered.map(item=><tr key={item.id}>
          <td><strong>{item.original_name}</strong><small className="admin-file-subtitle">Uploaded by {item.uploaded_by_name || 'Unknown'}</small></td>
          <td>{item.mime_type}<small className="admin-file-subtitle">{fileSize(item.size)}</small></td>
          <td>{item.associated_module || 'unassigned'}<small className="admin-file-subtitle">{Number(item.reference_count) || 0} references</small></td>
          <td>{item.is_public?'Public':'Private'}</td>
          <td>{item.created_at ? new Date(item.created_at).toLocaleDateString() : '—'}</td>
          <td><div className="cms-row-actions"><a href={`/api/admin/files/${item.id}/download`}>Download</a>{item.kind==='image'&&<a href={`/api/admin/files/${item.id}/preview`} target="_blank" rel="noreferrer">Preview</a>}<label className="admin-replace-file">Replace<input aria-label={`Replace ${item.original_name}`} type="file" onChange={event=>replaceFile(item.id,event.target.files?.[0],event)} disabled={busy}/></label><button className="danger" onClick={()=>deleteFile(item)} disabled={busy || Number(item.reference_count)>0}><Trash2 size={14}/>Delete</button></div></td>
        </tr>)}
      </tbody></table></div>}
    </section>
  </DashboardShell>;
}

function SettingsPage({initialTab}) {
  const [items,setItems] = useState({});
  const [publicFlags,setPublicFlags] = useState({});
  const [tab,setTab] = useState(initialTab || 'General');
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(null);
  const [error,setError] = useState('');
  const [message,setMessage] = useState(null);

  const load = useCallback(async () => {
    try {
      const data=await api('/api/admin/settings');
      setError('');
      const values={};const flags={};
      for (const item of data.items || []) { values[item.key]=item.value;flags[item.key]=Boolean(item.is_public); }
      setItems(values);setPublicFlags(flags);
    } catch (cause) { setError(cause.message); }
    finally { setLoading(false); }
  },[]);
  useEffect(()=>scheduleAfterEffect(load),[load]);

  function valueFor(key,type) {
    if (Object.hasOwn(items,key)) return type==='json' ? (typeof items[key]==='string' ? items[key] : JSON.stringify(items[key],null,2)) : items[key];
    if (type==='checkbox') return false;
    if (type==='json' && key==='navigation.items') return JSON.stringify([{label:'Home',to:'/'},{label:'Gallery',to:'/gallery'},{label:'News',to:'/news'},{label:'About',to:'/about'}],null,2);
    if (type==='json' && key==='footer.quickLinks') return JSON.stringify([{label:'Home',to:'/'},{label:'About',to:'/about'},{label:'Gallery',to:'/gallery'},{label:'News',to:'/news'}],null,2);
    if (type==='json' && key==='footer.socialLinks') return '[]';
    if (key==='site.timezone') return 'Asia/Kolkata';
    if (key==='gallery.defaultVisibility') return 'BOTH';
    return '';
  }

  async function saveGroup(event) {
    event.preventDefault();setMessage(null);setBusy(tab);
    try {
      for (const [key,,type] of settingGroups[tab]) {
        let value=valueFor(key,type);
        if(type==='json'){
          try{value=JSON.parse(value || '[]');}
          catch{throw new Error(`${key} must contain valid JSON.`);}
        }
        if (!Object.hasOwn(items,key) && value === '') continue;
        await api(`/api/admin/settings/${encodeURIComponent(key)}`,{
          method:'PUT',body:JSON.stringify({value,isPublic:publicFlags[key] ?? true}),
        });
      }
      setMessage({type:'success',text:`${tab} settings saved.`});await load();
    } catch (cause) { setMessage({type:'error',text:cause.message}); }
    finally { setBusy(null); }
  }

  return <DashboardShell section="Site Settings">
    <PageHead eyebrow="SYSTEM ADMINISTRATION" title="Site settings." text="Edit validated public site settings in PostgreSQL. SMTP credentials and other secrets stay in server environment configuration." />
    {message && <StateMessage tone={message.type==='error'?'error':'success'}>{message.text}</StateMessage>}
    {error && <StateMessage tone="error">{error} <button className="portal-secondary-button" onClick={load}>Retry</button></StateMessage>}
    {loading ? <StateMessage>Loading settings…</StateMessage> : <section className="dash-card dash-section">
      <div className="admin-settings-tabs" role="tablist" aria-label="Settings sections">{Object.keys(settingGroups).map(name=><button key={name} role="tab" aria-selected={tab===name} className={tab===name?'dash-action':'portal-secondary-button'} onClick={()=>setTab(name)}>{name}</button>)}</div>
      <form className="admin-settings-form" onSubmit={saveGroup}>
        {settingGroups[tab].map(([key,label,type])=><div className="admin-setting-row" key={key}>
          <label htmlFor={`setting-${key}`}>{label}</label>
          {type==='checkbox' ? <input id={`setting-${key}`} type="checkbox" checked={Boolean(valueFor(key,type))} onChange={event=>setItems(current=>({...current,[key]:event.target.checked}))}/>
            : type==='textarea' || type==='json' ? <textarea id={`setting-${key}`} value={valueFor(key,type) ?? ''} maxLength={4000} rows={type==='json'?8:3} onChange={event=>setItems(current=>({...current,[key]:event.target.value}))}/>
            : type==='select' ? <select id={`setting-${key}`} value={valueFor(key,type) ?? ''} onChange={event=>setItems(current=>({...current,[key]:event.target.value}))}><option value="BOTH">Public and students</option><option value="PUBLIC">Public</option><option value="STUDENTS_ONLY">Students only</option><option value="PRIVATE">Private</option></select>
            : <input id={`setting-${key}`} type={type} value={valueFor(key,type) ?? ''} maxLength={500} onChange={event=>setItems(current=>({...current,[key]:event.target.value}))}/>}
          <label className="admin-setting-public"><input type="checkbox" checked={publicFlags[key] ?? true} onChange={event=>setPublicFlags(current=>({...current,[key]:event.target.checked}))}/>Public API</label>
        </div>)}
        <div className="dash-form__actions"><button className="portal-secondary-button" type="button" onClick={load} disabled={Boolean(busy)}>Discard local edits</button><button className="dash-action" disabled={Boolean(busy)}><Settings2 size={16}/>{busy?'Saving…':'Save section'}</button></div>
      </form>
    </section>}
  </DashboardShell>;
}

function ActivityPage() {
  const [data,setData] = useState({items:[],total:0,page:1,limit:50});
  const [query,setQuery] = useState({search:'',action:'',actor_id:'',module:'',status:'',from:'',to:''});
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const [page,setPage] = useState(1);
  const params = useMemo(()=>{
    const values=new URLSearchParams({page:String(page),limit:'50'});
    for(const [key,value] of Object.entries(query))if(value)values.set(key,value);
    return values.toString();
  },[page,query]);
  const load = useCallback(async()=>{
    try{const result=await api(`/api/admin/activity-logs?${params}`);setError('');setData(result);}
    catch(cause){setError(cause.message);}
    finally{setLoading(false);}
  },[params]);
  useEffect(()=>scheduleAfterEffect(load),[load]);

  async function exportCsv() {
    try {
      const first=await api(`/api/admin/activity-logs?${new URLSearchParams({...query,page:'1',limit:'100'})}`);
      const all=[...(first.items||[])];
      const pages=Math.ceil((first.total||0)/100);
      for(let current=2;current<=pages;current++){
        const next=await api(`/api/admin/activity-logs?${new URLSearchParams({...query,page:String(current),limit:'100'})}`);
        all.push(...(next.items||[]));
      }
      const columns=['created_at','actor_name','actor_id','action','entity_type','entity_id','status','details'];
      const escape=value=>`"${String(value ?? '').replaceAll('"','""')}"`;
      const csv=[columns.join(','),...all.map(item=>columns.map(key=>escape(typeof item[key]==='object'?JSON.stringify(item[key]):item[key])).join(','))].join('\r\n');
      const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
      const anchor=document.createElement('a');anchor.href=url;anchor.download='ai-club-activity-logs.csv';anchor.click();URL.revokeObjectURL(url);
    } catch(cause) { setError(cause.message); }
  }

  function filterChange(key,value){setPage(1);setQuery(current=>({...current,[key]:value}));}
  const pages=Math.max(1,Math.ceil(data.total/data.limit));
  return <DashboardShell section="Activity Logs">
    <PageHead eyebrow="SYSTEM ADMINISTRATION" title="Activity logs." text="Read-only event history from the PostgreSQL audit table. Details omit credentials and session tokens." action={<button className="portal-secondary-button" onClick={exportCsv} disabled={!data.total}><Download size={16}/>Export CSV</button>}/>
    {error&&<StateMessage tone="error">{error}<button className="portal-secondary-button" onClick={load}>Retry</button></StateMessage>}
    <section className="dash-card dash-section">
      <div className="portal-audit-filters">
        <label className="portal-field"><span>Search actor, action, resource</span><input value={query.search} onChange={event=>filterChange('search',event.target.value)}/></label>
        <label className="portal-field"><span>Action</span><input value={query.action} onChange={event=>filterChange('action',event.target.value)} placeholder="Exact action name"/></label>
        <label className="portal-field"><span>Administrator ID</span><input value={query.actor_id} onChange={event=>filterChange('actor_id',event.target.value)}/></label>
        <label className="portal-field"><span>Module</span><input value={query.module} onChange={event=>filterChange('module',event.target.value)} placeholder="Exact resource type"/></label>
        <label className="portal-field"><span>Status</span><select value={query.status} onChange={event=>filterChange('status',event.target.value)}><option value="">All statuses</option><option value="success">Success</option><option value="failure">Failure</option><option value="blocked">Blocked</option></select></label>
        <label className="portal-field"><span>From</span><input type="date" value={query.from} onChange={event=>filterChange('from',event.target.value)}/></label>
        <label className="portal-field"><span>Through</span><input type="date" value={query.to} onChange={event=>filterChange('to',event.target.value)}/></label>
      </div>
      {loading&&<StateMessage>Loading audit events…</StateMessage>}
      {!loading&&!error&&data.items.length===0&&<div className="portal-empty-state"><Activity size={25}/><h3>No events found</h3><p>Try adjusting the filters.</p></div>}
      {!loading&&data.items.length>0&&<div className="admin-table-wrap"><table className="dash-table"><thead><tr><th>Time</th><th>Administrator</th><th>Action</th><th>Resource</th><th>Status</th><th>Details</th></tr></thead><tbody>
        {data.items.map(item=><tr key={item.id}><td>{item.created_at?new Date(item.created_at).toLocaleString():'—'}</td><td>{item.actor_name||'System'}<small className="admin-file-subtitle">{item.actor_id||'—'}</small></td><td><code>{item.action}</code></td><td>{item.entity_type||item.resource_type||'—'}<small className="admin-file-subtitle">{item.entity_id||item.resource_id||'—'}</small></td><td>{item.status||'success'}</td><td><details><summary>View detail</summary><pre className="admin-audit-detail">{JSON.stringify(item.details||{},null,2)}</pre></details></td></tr>)}
      </tbody></table></div>}
      {data.total>data.limit&&<div className="portal-directory-more"><span>Page {page} of {pages} · {data.total} events</span><button className="portal-secondary-button" disabled={page<=1} onClick={()=>setPage(value=>value-1)}>Previous</button><button className="portal-secondary-button" disabled={page>=pages} onClick={()=>setPage(value=>value+1)}>Next</button></div>}
    </section>
  </DashboardShell>;
}

function SystemHealthPage() {
  const [health,setHealth] = useState(null);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const load=useCallback(async()=>{
    const checks=await Promise.allSettled(['/api/health/live','/api/health/ready','/api/v1/ping'].map(path=>api(path)));
    setHealth(checks.map((result,index)=>({name:['Liveness','Database readiness','API ping'][index],path:['/api/health/live','/api/health/ready','/api/v1/ping'][index],ok:result.status==='fulfilled',data:result.status==='fulfilled'?result.value:null,error:result.status==='rejected'?result.reason.message:''})));
    if(checks.some(result=>result.status==='rejected'))setError('One or more service checks failed.');
    else setError('');
    setLoading(false);
  },[]);
  useEffect(()=>scheduleAfterEffect(load),[load]);
  return <DashboardShell section="System Health">
    <PageHead eyebrow="DASHBOARD" title="System health." text="Live checks for the running application and its native PostgreSQL connection." action={<button className="portal-secondary-button" onClick={load} disabled={loading}><RefreshCw size={15}/>Run checks</button>}/>
    {loading&&<StateMessage>Checking application and database…</StateMessage>}
    {error&&<StateMessage tone="error">{error}</StateMessage>}
    {health&&<div className="admin-health-grid">{health.map(item=><section className="dash-card admin-health-card" key={item.path}><div><span className={`dash-chip ${item.ok?'is-active':'is-error'}`}>{item.ok?'Available':'Unavailable'}</span><h2>{item.name}</h2><code>{item.path}</code></div>{item.ok?<pre>{JSON.stringify(item.data,null,2)}</pre>:<p>{item.error}</p>}</section>)}</div>}
  </DashboardShell>;
}
