const API='http://localhost:4000/api/v1';
const j=(m,u,b,t)=>fetch(API+u,{method:m,headers:{'content-type':'application/json',authorization:'Bearer '+t},body:b?JSON.stringify(b):undefined}).then(r=>r.json());
(async()=>{
 const l=(await j('POST','/auth/login',{email:process.env.E,password:process.env.P})).data;
 const sw=async(slug,o)=> (await j('POST','/auth/switch-org',{org_id:(o||l.memberships.find(x=>x.org.slug===slug).org_id)},l.access_token)).data;
 const t=(await sw('acconcy')).access_token; const ax=(m,u,b)=>j(m,'/acconcy'+u,b,t);
 const ex=(await ax('GET','/funds')).data; if(ex&&ex.length){console.log('funds exist');}
 else{
  const f=(await ax('POST','/funds',{name:'Acconcy Growth Fund I',code:'AGF-I',vintage_year:2026,target_size:50000000,management_fee_pct:2,carry_pct:20})); console.log('fund',f.success,f.message||''); const id=f.data.id;
  for(const [n,ty,c] of [['Mehta Family Office','family_office',15000000],['R. Kapoor','individual',8000000],['Nova Capital LLP','institution',12000000],['S. Iyer','individual',5000000]]){const r=await ax('POST',`/funds/${id}/investors`,{name:n,investor_type:ty,commitment:c,committed_on:'2026-08-15'});console.log('inv',n,r.success,r.message||'')}
  console.log('call',(await ax('POST',`/funds/${id}/calls`,{date:'2026-09-01',amount:16000000,notes:'First close'})).success);
  const cos=[['AgriGrid Technologies','Agri-tech',2500000,12],['FinPay Labs','Fintech',3000000,9],['MedCart Health','Health-tech',2200000,8]];
  const made=[];
  for(const [n,sec,amt,eq] of cos){const c=await ax('POST','/investees',{name:n,sector:sec,contact_name:'Founder',stage:'discussion'}); const cid=c.data.id; const r=await ax('POST',`/investees/${cid}/fund`,{investment_date:'2026-09-20',amount:amt,equity_pct:eq,current_value:Math.round(amt*1.18),fund_id:id}); console.log('fund co',n,r.success,r.message||''); made.push(r.data)}
  console.log('dist',(await ax('POST',`/funds/${id}/distributions`,{date:'2026-11-20',amount:600000,notes:'Part exit proceeds'})).success);
  // workspaces
  for(const [i,m] of made.entries()){ if(!m?.portfolio_org_id){console.log('no ws');continue}
   const pt=(await sw(null,m.portfolio_org_id)).access_token; const pf=(b)=>j('POST','/portfolio/entries',b,pt);
   const rev=[[420000,260000],[480000,280000],[560000,310000],[640000,340000]][i%4];
   for(const [k,mo] of ['2026-08-01','2026-09-01','2026-10-01','2026-11-01'].entries()){const rr=await pf({period:'month',period_start:mo,revenue:Math.round(rev[0]*(1+k*0.12)),expense:Math.round(rev[1]*(1+k*0.05)),category:'Operations'}); if(!rr.success)console.log('entry',rr.message)}
   await j('POST','/portfolio/locks/2026-09',null,pt); await j('POST','/portfolio/locks/2026-10',null,pt);
  }
 }
})();
