'use strict';
// Opt-in browser persistence. Scripts on this origin can still use the stored key.
const Remember = (() => {
  const name = 'automatic-filament-tracker', store = 'credentials', id = 'github';
  const aad = new TextEncoder().encode(name + '/' + id);
  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      let blocked = false;
      req.onupgradeneeded = () => req.result.createObjectStore(store);
      req.onblocked = () => {
        blocked = true;
        reject(Error('Close the other tracker tabs and try again.'));
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => blocked ? req.result.close() : resolve(req.result);
    });
  }
  async function transact(mode, run) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(store, mode);
        tx.onabort = () => reject(tx.error || Error('Browser storage transaction failed.'));
        const req = run(tx.objectStore(store));
        tx.oncomplete = () => resolve(req.result);
      });
    } finally {
      db.close();
    }
  }
  async function save(token) {
    if (typeof token !== 'string' || !token.trim()) throw Error('Enter a GitHub token.');
    const key = await crypto.subtle.generateKey({name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:aad}, key, new TextEncoder().encode(token));
    await transact('readwrite', s => s.put({key, iv, cipher}, id));
  }
  async function read() {
    const record = await transact('readonly', s => s.get(id));
    if (record === undefined) return '';
    const {key, iv, cipher} = record;
    const plain = await crypto.subtle.decrypt({name:'AES-GCM', iv, additionalData:aad}, key, cipher);
    return new TextDecoder('utf-8', {fatal:true}).decode(plain);
  }
  async function clear() {
    await transact('readwrite', s => s.delete(id));
  }
  return {read, save, clear};
})();

'use strict';
window.store=(()=>{
 const base='https://api.github.com/repos/Neals404/bambu-tracker/contents/';
 let token=sessionStorage.getItem('spool-key')||'', snapshot;
 const now=()=>new Date().toISOString();
 async function request(file,body){
   const response=await fetch(base+file+(body?'':'?ref=main'),{cache:'no-store',redirect:'error',credentials:'omit',method:body?'PUT':'GET',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json',...(body?{'Content-Type':'application/json'}:{})},body:body&&JSON.stringify(body)});
   if(file==='QUEUE.md'&&[409,422].includes(response.status))throw Error('Queue changed or GitHub rejected this edit. Check the latest order and try again.');
   if(response.status===401){snapshot=null;throw Error('GitHub rejected this token. Connect again with a valid tracker token.')}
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
 let remembered=false;
 const signal='filament-tracker.connection.v1';
 function notifyTabs(){try{localStorage.setItem(signal,crypto.randomUUID())}catch{}}
 function reset(){sessionStorage.removeItem('spool-key');location.reload()}
 window.addEventListener('storage',e=>{if(e.key===signal)reset()});
 window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
 async function restore(){
   try{
     const saved=await Remember.read();
     if(saved){token=saved;remembered=true;sessionStorage.removeItem('spool-key')}
   }catch{if(!token)return false}
   return !!token
 }
 async function persist(value){
   await Remember.save(value);
   remembered=true;sessionStorage.removeItem('spool-key')
 }
 function connect(connected=!!snapshot){
   return new Promise(resolve=>{
     const d=document.createElement('dialog');
     d.style.cssText='position:fixed;inset:0;margin:auto;padding:26px;width:min(460px,93vw);max-height:90dvh;overflow:auto;background:white;color:#20232d;border:1px solid #ddd;border-radius:20px;box-shadow:0 20px 100px #18213240;font:15px/1.55 system-ui';
     const warning='Use only on a trusted device. Anyone using this browser profile can view and edit your tracker. The encrypted token and its key stay in this browser.';
     const login='<p>Enter your existing tracker token once per browser. If you need a new one, <a target="_blank" rel="noopener noreferrer" href="https://github.com/settings/personal-access-tokens/new?name=Automatic+Filament+Tracker&amp;contents=write">create a token</a> for <b>bambu-tracker</b> with Contents read and write access.</p><label>GitHub token<input required type="password" name="tracker-token" autocomplete="current-password" style="display:block;width:100%;padding:12px"></label><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="remember" style="width:18px;height:18px">Remember this browser</label><small>'+warning+'</small><button class="primary">Connect to GitHub</button>';
     const account=remembered?'<p>This browser will reconnect automatically.</p>':'<p>Connected for this tab only.</p><button class="primary">Remember this browser</button><small>'+warning+'</small>';
     d.innerHTML='<form style="display:grid;gap:14px;margin:0"><h2>'+(connected?'Connected to GitHub':'Connect GitHub')+'</h2>'+(connected?account:login)+'<div role="alert" style="color:#ad3019"></div><button type="button" id="signout">Disconnect and forget this browser</button><button type="button" id="closeSync">Close</button><div id="details"></div></form>';
     document.body.append(d);
     const details=d.querySelector('#details'),form=d.querySelector('form'),err=d.querySelector('[role=alert]');
     if(connected&&snapshot){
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
     let saving=false;
     async function run(fn){
       if(saving)return;
       saving=true;err.textContent='';
       const buttons=[...form.querySelectorAll('button,input')];
       buttons.forEach(b=>b.disabled=true);
       try{await fn()}catch(e){err.textContent=e.message}
       finally{buttons.forEach(b=>b.disabled=false);saving=false}
     }
     d.oncancel=e=>{if(saving)e.preventDefault()};
     d.querySelector('#signout').hidden=!token&&!remembered;
     d.querySelector('#signout').onclick=()=>run(async()=>{
       if(remembered)await Remember.clear();
       notifyTabs();reset()
     });
     d.querySelector('#closeSync').onclick=()=>d.close();
     form.onsubmit=e=>{
       e.preventDefault();
       run(async()=>{
         const old=token;
         try{
           const keep=connected||form.querySelector('#remember').checked;
           if(!connected)token=form.querySelector('[name="tracker-token"]').value.trim();
           if(!token)throw Error('Enter your tracker token.');
           await read('inventory');
           if(keep){
             try{await persist(token)}catch{throw Error('This browser could not save your login. Allow site storage or use this tab only.')}
           }else{
             if(remembered){await Remember.clear();remembered=false;notifyTabs()}
             sessionStorage.setItem('spool-key',token)
           }
           d.close()
         }catch(e){token=old;throw e}
       })
     };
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
 return {load,save,connect,getQueue,putQueue,restore,hasLogin:()=>!!token,remembered:()=>remembered}
})();

