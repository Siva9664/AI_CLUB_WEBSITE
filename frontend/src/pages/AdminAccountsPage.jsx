import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyRound, Plus, RefreshCw, Search, ShieldCheck, UserCog } from 'lucide-react';
import DashboardShell from '../components/DashboardShell';
import DashboardSheet from '../components/DashboardSheet';
import { api } from '../lib/api';
import { scheduleAfterEffect } from '../lib/scheduleAfterEffect';
import { PERMISSIONS, isSuperAdmin } from '../../../shared/permissions';
import { useAuth } from '../context/useAuth';
import { PageHead, StateMessage } from './StudentDashboardPage';

const permissionLabels = [
  [PERMISSIONS.CONTENT_SITE,'Site content, achievements and guests'],[PERMISSIONS.CONTENT_ABOUT,'About page content'],
  [PERMISSIONS.CONTENT_GALLERY,'Gallery and media'],[PERMISSIONS.CONTENT_NEWS,'News management'],
  [PERMISSIONS.MANAGE_STUDENTS,'Student account management'],[PERMISSIONS.MANAGE_ASSESSMENTS,'Assessment management'],
  [PERMISSIONS.GRADE_ASSESSMENTS,'Assessment grading'],[PERMISSIONS.RELEASE_ASSESSMENTS,'Result release'],
  [PERMISSIONS.MODERATE_COMMUNITY,'Community moderation'],[PERMISSIONS.SEND_NOTIFICATIONS,'Send notifications'],
  [PERMISSIONS.MANAGE_SETTINGS,'Site settings'],[PERMISSIONS.READ_AUDIT,'Read audit logs'],
  [PERMISSIONS.MANAGE_ADMINS,'Admin account management'],[PERMISSIONS.SUPER_ADMIN,'Super administrator'],
];
const profiles = {
  'Website Administrator':[PERMISSIONS.CONTENT_SITE,PERMISSIONS.CONTENT_ABOUT,PERMISSIONS.CONTENT_GALLERY,PERMISSIONS.CONTENT_NEWS],
  'Academic Administrator':[PERMISSIONS.MANAGE_STUDENTS,PERMISSIONS.MANAGE_ASSESSMENTS,PERMISSIONS.GRADE_ASSESSMENTS,PERMISSIONS.RELEASE_ASSESSMENTS],
  'Community Moderator':[PERMISSIONS.MODERATE_COMMUNITY],
  'Communication Administrator':[PERMISSIONS.SEND_NOTIFICATIONS],
  'Read-only Administrator':[PERMISSIONS.READ_AUDIT],
  'Super Administrator':[PERMISSIONS.SUPER_ADMIN],
};

const emptyForm={memberId:'',name:'',email:'',status:'active',permissions:[]};
const temporaryPassword=()=>{
  const bytes=new Uint8Array(32);crypto.getRandomValues(bytes);
  return Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('');
};

export default function AdminAccountsPage({ rolesOnly=false }) {
  const {session}=useAuth();
  const allowed=isSuperAdmin(session);
  const [items,setItems]=useState([]);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState(null);
  const [search,setSearch]=useState('');
  const [editor,setEditor]=useState(null);
  const [credential,setCredential]=useState(null);
  const [resetCredential,setResetCredential]=useState(null);
  const returnFocusRef=useRef(null);

  const load=useCallback(async()=>{
    try {const data=await api('/api/admin/users');setError('');setItems((data.items||[]).filter(item=>item.role==='admin'));}
    catch(cause){setError(cause.message);}
    finally{setLoading(false);}
  },[]);
  useEffect(()=>allowed?scheduleAfterEffect(load):undefined,[allowed,load]);
  const filtered=useMemo(()=>items.filter(item=>[item.name,item.email,item.member_id,item.status].some(value=>String(value||'').toLowerCase().includes(search.trim().toLowerCase()))),[items,search]);

  function create(event){returnFocusRef.current=event.currentTarget;setEditor({id:null,form:{...emptyForm}});setCredential(null);setMessage(null);}
  function edit(event,item){returnFocusRef.current=event.currentTarget;setEditor({id:item.id,form:{memberId:item.member_id,name:item.name,email:item.email||'',status:item.status,permissions:item.permissions||[]}});setCredential(null);setMessage(null);}
  function togglePermission(permission){setEditor(current=>({...current,form:{...current.form,permissions:current.form.permissions.includes(permission)?current.form.permissions.filter(value=>value!==permission):[...current.form.permissions,permission]}}));}
  function applyProfile(profile){setEditor(current=>({...current,form:{...current.form,permissions:[...(profiles[profile]||[])]}}));}

  async function save(event){
    event.preventDefault();if(busy||!editor)return;
    setBusy(true);setMessage(null);setCredential(null);
    const body={memberId:editor.form.memberId,name:editor.form.name,email:editor.form.email||null,role:'admin',status:editor.form.status,permissions:editor.form.permissions};
    let oneTimePassword='';
    if(!editor.id){oneTimePassword=temporaryPassword();body.password=oneTimePassword;}
    try{
      await api(editor.id?`/api/admin/users/${editor.id}`:'/api/admin/users',{method:editor.id?'PUT':'POST',body:JSON.stringify(body)});
      setEditor(null);
      if(oneTimePassword)setCredential({memberId:body.memberId,password:oneTimePassword});
      setMessage({type:'success',text:editor.id?'Administrator account updated.':'Administrator created. The temporary password is displayed once below.'});
      await load();
    }catch(cause){setMessage({type:'error',text:cause.message});}
    finally{setBusy(false);}
  }

  async function resetPassword(item){
    if(!window.confirm(`Reset ${item.name}'s password and revoke all of their sessions?`))return;
    setBusy(true);setMessage(null);setResetCredential(null);
    try{
      const data=await api(`/api/admin/users/${item.id}/reset-password`,{method:'POST',body:JSON.stringify({})});
      setResetCredential({memberId:item.member_id,password:data.temporaryPassword});
      setMessage({type:'success',text:'Password reset completed. Previous sessions were revoked.'});
      await load();
    }catch(cause){setMessage({type:'error',text:cause.message});}
    finally{setBusy(false);}
  }

  async function toggleAccount(item){
    const status=item.status==='active'?'suspended':'active';
    const action=status==='active'?'reactivate':'suspend';
    if(!window.confirm(`${action[0].toUpperCase()+action.slice(1)} ${item.name}? ${status==='suspended'?'All current sessions will be revoked.':''}`))return;
    setBusy(true);setMessage(null);
    try{
      const body={memberId:item.member_id,name:item.name,email:item.email,role:'admin',status,permissions:item.permissions||[]};
      await api(`/api/admin/users/${item.id}`,{method:'PUT',body:JSON.stringify(body)});
      setMessage({type:'success',text:`Administrator ${status}.`});await load();
    }catch(cause){setMessage({type:'error',text:cause.message});}
    finally{setBusy(false);}
  }

  function profileName(perms){
    const list=perms||[];
    for(const [name,permissions] of Object.entries(profiles))if(permissions.length===list.length&&permissions.every(item=>list.includes(item)))return name;
    return list.length?'Custom permissions':'No permissions';
  }

  return <DashboardShell section={rolesOnly?'Roles and Permissions':'Admin Accounts'}>
    <PageHead eyebrow="SYSTEM ADMINISTRATION" title={rolesOnly?'Access profiles.':'Administrator accounts.'} text={rolesOnly?'Assign a predefined permission profile or review the granular permissions stored on administrator accounts.':'Manage administrator identities and access. Passwords and session tokens are never shown; temporary passwords appear once after creation or reset.'} action={!rolesOnly&&allowed&&<button className="dash-action" onClick={create}><Plus size={16}/>Create administrator</button>}/>
    {!allowed&&<StateMessage tone="error">Only an active Super Administrator can manage administrator accounts and permissions.</StateMessage>}
    {message&&<StateMessage tone={message.type==='error'?'error':'success'}>{message.text}</StateMessage>}
    {error&&<StateMessage tone="error">{error}<button className="portal-secondary-button" onClick={load}>Retry</button></StateMessage>}
    {(credential||resetCredential)&&<section className="portal-banner is-success" aria-label="One-time administrator credential"><strong>Temporary password for {(credential||resetCredential).memberId}</strong><div className="portal-credential-delivery"><code>{(credential||resetCredential).password}</code><button type="button" className="portal-secondary-button" onClick={()=>navigator.clipboard?.writeText((credential||resetCredential).password).catch(()=>{})}><KeyRound size={15}/>Copy password</button><button type="button" className="portal-secondary-button" onClick={()=>{setCredential(null);setResetCredential(null);}}>Hide</button></div><small>Share this privately. The administrator must change it at first sign-in.</small></section>}
    {rolesOnly&&<section className="dash-card dash-section"><div className="dash-section__head"><h2>Available access profiles</h2><ShieldCheck size={19}/></div><div className="admin-profile-grid">{Object.entries(profiles).map(([name,permissions])=><article key={name}><h3>{name}</h3><p>{permissions.map(permission=>permissionLabels.find(([key])=>key===permission)?.[1]).filter(Boolean).join(' · ')}</p><small>Stored as the account’s existing permission set.</small></article>)}</div><p className="portal-privacy-note">Profiles are permission presets. The current database stores permissions on each administrator account; persistent custom role records are not part of the existing schema.</p></section>}
    <section className="dash-card dash-section">
      <div className="dash-section__head"><h2>{rolesOnly?'Administrators and access':'Administrator directory'}</h2><button className="portal-secondary-button" onClick={load} disabled={!allowed||loading}><RefreshCw size={15}/>Refresh</button></div>
      <label className="portal-search"><Search size={16}/><span className="sr-only">Search administrator accounts</span><input type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Search name, email, member ID, or status"/></label>
      {loading&&allowed&&<StateMessage>Loading administrator accounts…</StateMessage>}
      {!loading&&allowed&&filtered.length===0&&!error&&<div className="portal-empty-state"><UserCog size={26}/><h3>{items.length?'No matching administrators':'No administrator accounts found'}</h3><p>Existing credentials are not changed by this page.</p></div>}
      {!loading&&allowed&&filtered.length>0&&<div className="admin-table-wrap"><table className="dash-table"><thead><tr><th>Administrator</th><th>Access profile</th><th>Status</th><th>Created</th><th>Last login</th><th>Actions</th></tr></thead><tbody>
        {filtered.map(item=><tr key={item.id}><td><strong>{item.name}</strong><small className="admin-file-subtitle">{item.email||'No email'} · {item.member_id}</small></td><td>{profileName(item.permissions)}<small className="admin-file-subtitle">{(item.permissions||[]).length} permissions</small></td><td><span className={`dash-chip ${item.status==='active'?'is-active':''}`}>{item.status}</span></td><td>{item.created_at?new Date(item.created_at).toLocaleDateString():'—'}</td><td>{item.last_login_at?new Date(item.last_login_at).toLocaleString():'Not recorded'}</td><td><div className="cms-row-actions"><button disabled={busy} onClick={event=>edit(event,item)}>Edit access</button><button disabled={busy} onClick={()=>resetPassword(item)}>Reset password</button><button className={item.status==='active'?'danger':''} disabled={busy} onClick={()=>toggleAccount(item)}>{item.status==='active'?'Suspend':'Reactivate'}</button></div></td></tr>)}
      </tbody></table></div>}
    </section>
    {editor&&<DashboardSheet title={editor.id?'Edit administrator':'Create administrator'} eyebrow="SUPER ADMINISTRATOR CONTROL" busy={busy} onClose={()=>!busy&&setEditor(null)} returnFocusRef={returnFocusRef}>
      <form onSubmit={save} autoComplete="off">
        <fieldset className="portal-form-group"><legend>Identity and account</legend><div className="portal-form-grid">
          <AdminInput label="Member ID" value={editor.form.memberId} onChange={value=>setEditor(current=>({...current,form:{...current.form,memberId:value}}))} required/>
          <AdminInput label="Full name" value={editor.form.name} onChange={value=>setEditor(current=>({...current,form:{...current.form,name:value}}))} required/>
          <AdminInput label="Email" value={editor.form.email} type="email" onChange={value=>setEditor(current=>({...current,form:{...current.form,email:value}}))} required/>
          <label className="portal-field"><span>Account status</span><select value={editor.form.status} onChange={event=>setEditor(current=>({...current,form:{...current.form,status:event.target.value}}))}><option value="active">Active</option><option value="suspended">Suspended</option><option value="inactive">Inactive</option></select></label>
        </div></fieldset>
        <fieldset className="portal-form-group"><legend>Permission profile</legend><label className="portal-field"><span>Apply a built-in profile</span><select defaultValue="" onChange={event=>event.target.value&&applyProfile(event.target.value)}><option value="">Keep current permissions</option>{Object.keys(profiles).map(name=><option key={name}>{name}</option>)}</select></label>
          <div className="admin-permission-list">{permissionLabels.map(([permission,label])=><label key={permission}><input type="checkbox" checked={editor.form.permissions.includes(permission)} onChange={()=>togglePermission(permission)}/><span>{label}</span><code>{permission}</code></label>)}</div>
        </fieldset>
        {!editor.id&&<p className="portal-reset-copy">A cryptographically random temporary password will be generated and shown once. The new account must change it before using the portal.</p>}
        <div className="portal-form-actions"><button className="portal-secondary-button" type="button" disabled={busy} onClick={()=>setEditor(null)}>Cancel</button><button className="dash-action" disabled={busy}><ShieldCheck size={15}/>{busy?'Saving…':editor.id?'Save account':'Create administrator'}</button></div>
      </form>
    </DashboardSheet>}
  </DashboardShell>;
}

function AdminInput({label,value,onChange,type='text',required=false}){return <label className="portal-field"><span>{label}</span><input type={type} value={value} onChange={event=>onChange(event.target.value)} required={required}/></label>;}
