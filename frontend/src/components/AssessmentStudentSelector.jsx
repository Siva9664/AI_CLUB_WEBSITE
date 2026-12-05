import {useEffect,useState} from 'react';
import {api} from '../lib/api';
import { emptyAssignment } from '../lib/assessment-assignment';
import { scheduleAfterEffect } from '../lib/scheduleAfterEffect';
export default function AssessmentStudentSelector({value,onChange}){
 const [students,setStudents]=useState([]),[groups,setGroups]=useState([]),[search,setSearch]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(true),[bulkFile,setBulkFile]=useState(null),[bulkResult,setBulkResult]=useState(null);
 const [groupName,setGroupName]=useState(''),[groupBatch,setGroupBatch]=useState(''),[saving,setSaving]=useState(false);
 const data=value||emptyAssignment;
 const change=(key,v)=>onChange({...data,[key]:v});
 async function load(){try{const r=await api('/api/assessments/admin/assignment-options');setStudents(r.students);setGroups(r.groups);setError('');}catch(e){setError(e.message);}finally{setLoading(false);}}
 useEffect(()=>scheduleAfterEffect(load),[]);
 const visible=students.filter(s=>[s.name,s.member_id,s.email,s.department,s.batch,s.section,s.team,String(s.academic_year||'')].some(v=>String(v||'').toLowerCase().includes(search.trim().toLowerCase())));
 const active=students.filter(s=>s.status==='active');
 const filtered=active.filter(s=>(!data.department||s.department===data.department)&&(!data.academicYear||s.academic_year===data.academicYear)&&(!data.section||s.section===data.section)&&(!data.team||s.team===data.team)&&(!data.batch||s.batch===data.batch||groups.some(g=>g.batch===data.batch&&g.studentIds.includes(s.id)))&&(!data.groupIds.length||groups.some(g=>data.groupIds.includes(g.id)&&g.studentIds.includes(s.id))));
 const selected=new Set(data.studentIds);
 const toggle=(id,checked)=>change('studentIds',checked?[...new Set([...data.studentIds,id])]:data.studentIds.filter(s=>s!==id));
 async function createGroup(){
  if(!groupName.trim()||!data.studentIds.length||saving)return;
  setSaving(true);try{await api('/api/assessments/admin/student-groups',{method:'POST',body:JSON.stringify({name:groupName,batch:groupBatch,studentIds:data.studentIds})});setGroupName('');setGroupBatch('');await load();}catch(e){setError(e.message);}finally{setSaving(false);}
 }
 async function importStudents(){
  if(!bulkFile||saving)return;setSaving(true);setError('');setBulkResult(null);
  try{const form=new FormData();form.set('file',bulkFile);const result=await api('/api/assessments/admin/assignment-options/import',{method:'POST',body:form});change('studentIds',[...new Set([...data.studentIds,...result.studentIds])]);setBulkResult(result);setBulkFile(null);}
  catch(e){setError(e.message);}finally{setSaving(false);}
 }
 return <section className="assessment-picker"><h3>Assign assessment</h3><p>Choose the students who may access this assessment. The server saves the final roster at publication.</p>
 {error&&<p role="alert">{error}</p>}{loading&&<p>Loading student directory...</p>}
 <label className="assessment-field"><span>Assignment type</span><select value={data.mode} onChange={e=>change('mode',e.target.value)}><option value="all">All active students</option><option value="selected">Select individual students</option><option value="filters">Department, year, batch or groups</option>{data.mode==='legacy'&&<option value="legacy">Existing academic-year eligibility</option>}</select></label>
 {data.mode==='all'&&<p>{active.length} active students will be assigned.</p>}
 {data.mode==='selected'&&<>
 <label className="assessment-field"><span>Search students</span><input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Name, student ID, register number, or email"/></label>
 <div className="assessment-actions"><button type="button" className="portal-secondary-button" onClick={()=>change('studentIds',[...new Set([...data.studentIds,...visible.filter(s=>s.status==='active').map(s=>s.id)])])}>Select all matching</button><button type="button" className="portal-secondary-button" onClick={()=>change('studentIds',[])}>Deselect all</button><strong>{selected.size} selected · {filtered.length} filtered active</strong></div>
 <label className="assessment-field"><span>Import student IDs or register numbers (.csv or .xlsx)</span><input type="file" accept=".csv,.xlsx" onChange={e=>{setBulkFile(e.target.files?.[0]||null);setBulkResult(null);}}/></label>
 {bulkFile&&<button type="button" className="portal-secondary-button" disabled={saving} onClick={importStudents}>{saving?'Validating…':'Validate and add students'}</button>}
 {bulkResult&&<p role="status">Added {bulkResult.studentIds.length} active students{bulkResult.duplicates.length?` · ${bulkResult.duplicates.length} duplicate rows`:''}{bulkResult.unknown.length?` · ${bulkResult.unknown.length} unknown or inactive IDs`:''}.</p>}
 <div className="assessment-pick-list" style={{maxHeight:360,overflowY:'auto'}}>{visible.map(s=><label key={s.id}><input type="checkbox" checked={selected.has(s.id)} disabled={s.status!=='active'} onChange={e=>toggle(s.id,e.target.checked)}/><span>{s.name} · {s.member_id}<small style={{display:'block'}}>{s.email||'No email'} · {s.department||'No department'} · {s.batch||'No batch'} · {s.section||'No section'} · {s.academic_year?'Year '+s.academic_year:'No year'} · {s.status}</small></span></label>)}</div>
 {!visible.length&&<p>No matching students.</p>}
 <details><summary>Save selection as a reusable group or batch</summary><div className="assessment-form-grid"><label className="assessment-field"><span>Group name</span><input value={groupName} onChange={e=>setGroupName(e.target.value)}/></label><label className="assessment-field"><span>Batch (optional)</span><input value={groupBatch} onChange={e=>setGroupBatch(e.target.value)}/></label></div><button type="button" className="portal-secondary-button" disabled={!groupName.trim()||!selected.size||saving} onClick={createGroup}>Save student group</button></details>
 </>}
 {data.mode==='filters'&&<>
 <div className="assessment-form-grid"><label className="assessment-field"><span>Department</span><select value={data.department} onChange={e=>change('department',e.target.value)}><option value="">All departments</option>{[...new Set(students.map(s=>s.department).filter(Boolean))].sort().map(d=><option key={d}>{d}</option>)}</select></label>
 <label className="assessment-field"><span>Academic year</span><select value={data.academicYear||''} onChange={e=>change('academicYear',Number(e.target.value)||null)}><option value="">All years</option>{[1,2,3,4,5,6].map(y=><option key={y} value={y}>Year {y}</option>)}</select></label>
 <label className="assessment-field"><span>Section</span><select value={data.section||''} onChange={e=>change('section',e.target.value)}><option value="">All sections</option>{[...new Set(students.map(s=>s.section).filter(Boolean))].sort().map(section=><option key={section}>{section}</option>)}</select></label><label className="assessment-field"><span>Team</span><select value={data.team||''} onChange={e=>change('team',e.target.value)}><option value="">All teams</option>{[...new Set(students.map(s=>s.team).filter(Boolean))].sort().map(team=><option key={team}>{team}</option>)}</select></label>
 <label className="assessment-field"><span>Batch</span><select value={data.batch} onChange={e=>change('batch',e.target.value)}><option value="">All batches</option>{[...new Set([...students.map(s=>s.batch),...groups.map(g=>g.batch)].filter(Boolean))].sort().map(b=><option key={b}>{b}</option>)}</select></label></div>
 <h4>Student groups (optional)</h4><div className="assessment-pick-list">{groups.map(g=><label key={g.id}><input type="checkbox" checked={data.groupIds.includes(g.id)} onChange={e=>change('groupIds',e.target.checked?[...data.groupIds,g.id]:data.groupIds.filter(id=>id!==g.id))}/><span>{g.name} {g.batch&&'· '+g.batch} ({g.studentIds.length})</span></label>)}</div>
 <p>{filtered.length} active students match. Department, year and group/batch conditions are combined.</p>
 </>}
 </section>;
}
