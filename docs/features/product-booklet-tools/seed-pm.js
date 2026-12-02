const API='http://localhost:4000/api/v1';
const j=(m,u,b,t)=>fetch(API+u,{method:m,headers:{'content-type':'application/json',authorization:'Bearer '+t},body:b?JSON.stringify(b):undefined}).then(r=>r.json());
(async()=>{
 const l=(await j('POST','/auth/login',{email:process.env.E,password:process.env.P})).data;
 const m=l.memberships.find(x=>x.org.slug==='delphic');
 const t=(await j('POST','/auth/switch-org',{org_id:m.org_id},l.access_token)).data.access_token;
 const people=(await j('GET','/pm/people',null,t)).data; console.log('people',people.length, JSON.stringify(people[0]));
 const ex=(await j('GET','/pm/projects',null,t)).data; if(ex && ex.length){console.log('projects exist',ex.length);return;}
 const ids=people.slice(0,6).map(p=>p.id);
 const mk=async(name,code,desc,status,start,end)=>{const r=await j('POST','/pm/projects',{name,code,description:desc,status,start_date:start,end_date:end,owner_membership_id:ids[0],member_ids:ids},t);console.log(name,r.success,r.message||'');return r.data.id};
 const P1=await mk('Client Portal Revamp','CPR','New customer portal with live project status, invoices and document sharing.','active','2026-10-01','2027-02-28');
 const P2=await mk('Mobile App Release 4.1','MOB','Release plan for the next mobile app version: build, QA and store rollout.','active','2026-11-01','2027-01-31');
 const P3=await mk('Payroll Automation','PAY','Automate monthly payroll inputs from attendance and leave.','active','2026-09-15','2026-12-31');
 const T=[
  [P1,'Design the new dashboard layout','task','high','closed'],[P1,'Login with company email (SSO)','task','high','closed'],[P1,'Invoice list and PDF download','task','medium','closed'],
  [P1,'Project status timeline for clients','task','high','in_progress'],[P1,'Document sharing with expiry links','task','medium','in_progress'],[P1,'Fix: logo stretched on small screens','bug','low','resolved'],
  [P1,'Notification e-mails for new invoices','task','medium','open'],[P1,'Client feedback form after each milestone','task','low','open'],
  [P2,'Build signed UAT APK (version 4.1)','task','high','closed'],[P2,'Regression test: shows and entertainment','task','high','in_progress'],[P2,'Fix: push token not refreshed after login','bug','urgent','blocked'],
  [P2,'Store listing screenshots and notes','task','medium','open'],[P2,'Release notes for ship and shore','task','medium','open'],
  [P3,'Pull attendance days into salary input','task','high','closed'],[P3,'Overtime hours from approved timesheets','task','medium','in_progress'],[P3,'Payslip e-mail with revision history','task','medium','resolved'],[P3,'Bank payout file for the new bank','task','high','open'],
 ];
 let i=0; for(const [p,title,type,priority,st] of T){const r=await j('POST',`/pm/projects/${p}/tickets`,{title,type,priority,status_key:st,assignee_membership_id:ids[i%ids.length],due_date:`2026-12-${String(5+(i*2)%24).padStart(2,'0')}`},t);if(!r.success)console.log('ticket fail',title,JSON.stringify(r).slice(0,150));i++;}
 console.log('done');
})();
