const API='http://localhost:4000/api/v1';
const j=(m,u,b,t)=>fetch(API+u,{method:m,headers:{'content-type':'application/json',authorization:'Bearer '+t},body:b?JSON.stringify(b):undefined}).then(r=>r.json());
(async()=>{
 const l=(await j('POST','/auth/login',{email:process.env.E,password:process.env.P})).data;
 const m=l.memberships.find(x=>x.org.slug==='delphic');
 const t=(await j('POST','/auth/switch-org',{org_id:m.org_id},l.access_token)).data.access_token;
 const people=(await j('GET','/pm/people',null,t)).data; const ids=people.slice(0,6).map(p=>p.id);
 const ps=(await j('GET','/pm/projects',null,t)).data; const by=Object.fromEntries(ps.map(p=>[p.code,p.id]));
 const T=[['CPR','Design the new dashboard layout','task','high','closed','Approved by the client and handed to development.'],['CPR','Login with company email (SSO)','task','high','closed','Live on UAT; tested with three company domains.'],['CPR','Invoice list and PDF download','task','medium','closed','Invoices open as PDF; filters by month and status work.'],['CPR','Fix: logo stretched on small screens','bug','low','resolved','Logo keeps its ratio on phones and tablets.'],['MOB','Build signed UAT APK (version 4.1)','task','high','closed','Signed APK shared with the testers.'],['PAY','Pull attendance days into salary input','task','high','closed','Attendance days now fill the salary input each month.'],['PAY','Payslip e-mail with revision history','task','medium','resolved','Payslips mail out and keep a revision trail.']];
 let i=0; for(const [c,title,type,priority,st,res] of T){const r=await j('POST',`/pm/projects/${by[c]}/tickets`,{title,type,priority,assignee_membership_id:ids[i%ids.length],due_date:`2026-11-${10+i}`},t);
  const id=r.data?.id; const u=await j('PATCH',`/pm/tickets/${id}`,{status_key:st,resolution:res},t); console.log(title,u.success,u.message||''); i++;}
})();
