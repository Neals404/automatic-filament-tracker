'use strict';
window.store=(()=>{
 const base='https://api.github.com/repos/Neals404/bambu-tracker/contents/';
 let token=sessionStorage.getItem('spool-key')||'', snapshot;
 const now=()=>new Date().toISOString();
 async function request(file,body){
   const response=await fetch(base+file+(body?'':'?ref=main'),{cache:'no-store',redirect:'error',credentials:'omit',method:body?'PUT':'GET',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json',...(body?{'Content-Type':'application/json'}:{})},body:body&&JSON.stringify(body)});
   if(file==='QUEUE.md'&&[409,422].includes(response.status))throw Error('Queue changed or GitHub rejected this edit. Check the latest order and try again.');
   if(!response.ok)throw Error(([409,422].includes(response.status)?'Stock changed or GitHub rejected the edit. Refresh before retrying.':'GitHub '+response.status+'. Check your tracker token and repository access.'));
   return response.json()
 }
 async function read(name){
   let r=await request(name+'.json');
   if(r.encoding!=='base64'){
     const res=await fetch(base+name+'.json?ref=main',{cache:'no-store',redirect:'error',credentials:'omit',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github.raw+json'}});
     if(!res.ok)throw Error('Cannot load the full tracker file.');
     const data=await res.json();
     if((await request(name+'.json')).sha!==r.sha)throw Error('Tracker changed. Refresh and retry.');
     return {sha:r.sha,data}
   }
   return {sha:r.sha,data:JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(r.content),c=>c.charCodeAt(0))))}
 }
 function encode(value){
   return encodeText(JSON.stringify(value,null,2)+'\n')
 }
 function encodeText(text){
   let bytes=new TextEncoder().encode(text),s='';
   for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
   return btoa(s)
 }
 async function load(){
   if(!token)await connect();
   if(!token)throw Error('Open GitHub sync to connect your private stock.');
   const [inv,hist,sync]=await Promise.all(['inventory','print-history','sync'].map(read));
   const raw=inv.data;
   if(raw.version!==2)throw Error('Expected tracker inventory version 2.');
   const report=calculate(raw,hist.data),rev=inv.sha+'-'+hist.sha;
   snapshot={raw,report,rev,sha:inv.sha,sync:sync.data};
   const seen=new Map();
   for(const j of Object.values(hist.data)){
     const location=String(j.printer).trim()==='R&D'?'rnd':String(j.printer).trim()==="Neal's Bambu printer"?'neal':null;
     if(!location||!Array.isArray(j.materials))continue;
     for(const m of j.materials){
       const material=String(m?.filamentType||'').trim(),hex='#'+String(m?.targetColor||'').replace(/^#/,'').slice(0,6).toUpperCase();
       if(material&&/^#[A-F0-9]{6}$/.test(hex))seen.set(JSON.stringify([location,material,hex]),{location,material,hex});
     }
   }
   return {rev,presets:[...seen.values()],mode:'GitHub' ,items:structuredClone(report.items),review:[...(raw.pending||[]),...report.review],events:[...raw.events,...report.events].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)),sync:sync.data}
 }
 async function save(prev,items,event,dismiss){
   const fresh=await load();
   if(fresh.rev!==prev.rev)throw Error('Stock or print history changed. Refresh and retry.');
   const {raw,report,sha}=snapshot,at=now();
   const next={...raw,items:items.map(i=>{
     const old=raw.items.find(o=>o.id===i.id);
     if(!['neal','rnd'].includes(i.location)||!i.material.trim()||!i.color.trim()||!/^#[0-9a-f]{6}$/i.test(i.hex)||!Number.isFinite(i.grams)||i.grams<0)throw Error('Check location, material, colour and grams.');
     const same=old&&old.location===i.location&&old.material===i.material&&old.hex===i.hex;
     return {...i,since:same?old.since:at}
   }),events:[{...event,at},...fresh.events],pending:fresh.review.filter(r=>r.id!==dismiss),
   ignored:[...new Set([...raw.ignored,...report.applied_ids,...fresh.review.map(r=>r.id)])]};
   await request('inventory.json',{message:'Update filament inventory',branch:'main',sha,content:encode(next)});
   return load()
 }
 function connect(){
   return new Promise(resolve=>{
     const d=document.createElement('dialog');
     d.style.cssText='position:fixed;inset:0;margin:auto;padding:26px;width:min(450px,93vw);max-height:90dvh;overflow:auto;background:white;color:#20232d;border:1px solid #ddd;border-radius:20px;box-shadow:0 20px 100px #18213240;font:15px/1.55 system-ui';
     d.innerHTML='<form style="display:grid;gap:15px"><strong style="font-size:23px">Connect GitHub</strong><div id="details"></div><div>Connect your private tracker to edit stock across devices. Create a <a style="color:#1648be;text-decoration:underline" target="_blank" rel="noopener noreferrer" href="https://github.com/settings/personal-access-tokens/new?name=Automatic+Filament+Tracker&amp;contents=write">fine-grained GitHub token</a>. Select only <b>bambu-tracker</b> and give <b>Contents</b> read and write access.</div><label>GitHub token<input required type="password" name="tracker-token" autocomplete="current-password" placeholder="github_pat_…" style="display:block;padding:12px;width:100%;border:1px solid #bbb;border-radius:9px"></label><small>Sent directly to GitHub. Stored in this browser tab for the session. Your password manager can fill it next time. Never paste it into chat.</small><div role="alert" style="color:#ad3019"></div><button style="background:#2455da;color:white;border-radius:10px;padding:12px">Connect to GitHub</button><button type="button" id="signout">Disconnect this tab</button><button type="button" id="closeSync">Close</button></form>';
     document.body.append(d);
     const details=d.querySelector('#details'),form=d.querySelector('form'),err=d.querySelector('[role=alert]');
     if(snapshot){
       const s=snapshot.sync;
       details.textContent='Last laptop sync '+new Date(s.checked_utc).toLocaleString()+' · '+s.jobs_saved+' jobs. '+(s.warnings||[]).join(' ');
       for(const r of [...(snapshot.raw.pending||[]),...snapshot.report.review]){
         const p=document.createElement('p'),btn=document.createElement('button');
         p.textContent=r.location+' · '+r.text+' ';
         btn.textContent='Mark handled';btn.type='button';btn.style.color='#1648be';
         btn.onclick=async()=>{if(!confirm('Close this review without deducting grams? Record actual usage separately.'))return;
           btn.disabled=true;try{const state=await load();await save(state,state.items,{location:r.location,text:'Closed print review '+r.id},r.id);d.close();location.reload()}catch(e){err.textContent=e.message;btn.disabled=false}};
         p.append(btn);details.append(p);
       }
     }
     d.querySelector('#signout').hidden=!token;
     d.querySelector('#signout').onclick=()=>{sessionStorage.removeItem('spool-key');location.reload()};
     d.querySelector('#closeSync').onclick=()=>d.close();
     form.onsubmit=async e=>{e.preventDefault();const old=token;token=form.querySelector('input').value.trim();if(!token){token=old;return}
       try{await read('inventory');sessionStorage.setItem('spool-key',token);d.close()}catch(ex){token=old;err.textContent=ex.message}};
     d.onclose=()=>{d.remove();resolve()};d.showModal()
   })
 }
 async function getQueue(){
   const r=await request('QUEUE.md');
   if(r.encoding!=='base64')throw Error('Cannot read the print queue.');
   return {sha:r.sha,text:new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(r.content),c=>c.charCodeAt(0)))}
 }
 async function putQueue(sha,text){
   const r=await request('QUEUE.md',{message:'Update print queue',branch:'main',sha,content:encodeText(text)});
   return {sha:r.content.sha,text}
 }
 return {load,save,connect,getQueue,putQueue}
})();
