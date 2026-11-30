import { useState } from 'react';
import { api } from '../lib/api';
import DashboardSheet from './DashboardSheet';

const endpoint='/api/admin/students';
function downloadCredentials(encoded) {
  const bytes=Uint8Array.from(atob(encoded), c=>c.charCodeAt(0));
  const url=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  const a=document.createElement('a');
  a.href=url;a.download='new-student-credentials.xlsx';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export default function StudentBulkUpload({onClose,onCreated,returnFocusRef}) {
  const [file,setFile]=useState(null);
  const [preview,setPreview]=useState(null);
  const [credentials,setCredentials]=useState('');
  const [created,setCreated]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [issues,setIssues]=useState([]);
  async function run(mode){
    if(!file||busy)return;
    setBusy(true);setError('');setIssues([]);
    try {
      const data=new FormData();data.append('file',file);
      const result=await api(endpoint+'/import/'+mode,{method:'POST',body:data});
      if(mode==='preview')setPreview(result);
      else{
        setCredentials(result.credentialsXlsx);setCreated(result.count);
        setPreview(null);setFile(null);await onCreated();
      }
    }catch(cause){setError(cause.message);setIssues(Array.isArray(cause.issues)?cause.issues:[]);setPreview(null);}
    finally{setBusy(false);}
  }
  return <DashboardSheet title="Bulk student accounts" eyebrow="STUDENT MANAGEMENT" onClose={onClose} busy={busy} returnFocusRef={returnFocusRef}>
    {created ? <>
      <div className="portal-banner is-success" role="status">{created} student accounts created.</div>
      <p>Download the initial credentials now. Keep the spreadsheet private and share each student's credentials individually. Permanent passwords are never exported.</p>
      <div className="portal-form-actions">
        <button className="portal-secondary-button" onClick={()=>downloadCredentials(credentials)}>Download credentials Excel</button>
        <button className="dash-action" onClick={onClose}>Done</button>
      </div>
    </> : <>
      <p>Upload up to 500 students. Member ID is the login ID. A random temporary password is generated for every account and delivered in a private credentials workbook after creation. Students must change it at first sign-in.</p>
      <p>Required columns: Student Name, Member ID, Email ID. Academic Roll Number, Department, and Academic Year (1–6) are optional. Legacy Register Number headers remain accepted. Format identifiers as text to retain leading zeros.</p>
      <a className="portal-secondary-button" href={endpoint+'/import-template'} download>Download Excel template</a>
      <label className="portal-field"><span>Excel or CSV file</span><input type="file" accept=".xlsx,.csv" disabled={busy} onChange={e=>{setFile(e.target.files?.[0]||null);setPreview(null);setIssues([]);setError('');}}/></label>
      {error&&<div className="portal-banner is-error" role="alert">{error}{issues.length>0&&<ul>{issues.map((i,n)=><li key={n}>Row {i.row}: {i.message}</li>)}</ul>}</div>}
      {preview&&<section><h3>{preview.count} valid students</h3><p>No accounts have been created yet.</p><div style={{maxHeight:240,overflow:'auto'}}><table className="dash-table"><thead><tr><th>Name</th><th>Register number</th><th>Email</th></tr></thead><tbody>{preview.items.map(i=><tr key={i.memberId}><td data-label="Name">{i.name}</td><td data-label="Register number">{i.memberId}</td><td data-label="Email">{i.email}</td></tr>)}</tbody></table></div></section>}
      <div className="portal-form-actions"><button className="portal-secondary-button" disabled={busy} onClick={onClose}>Cancel</button><button className="portal-secondary-button" disabled={!file||busy} onClick={()=>run('preview')}>Validate &amp; preview</button>{preview&&<button className="dash-action" disabled={busy} onClick={()=>run('create')}>Create {preview.count} accounts</button>}</div>
    </>}
  </DashboardSheet>;
}
