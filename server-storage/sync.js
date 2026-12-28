/* IB server storage v1. Single active browser, whole-version CAS, no model calls. */
(function () {
'use strict';
const PREFIX='ib_server_', API='/ib-data', CHUNK=2*1024*1024, SAVE_INTERVAL=6*60*60*1000;
const KNOWN=['InternalBeyondDB','IB_LibCache','IB_SndVoice','IB_Gallery','IB_Media','IB_GardenBake'];
const manage=document.currentScript?.dataset.manager==='1';
const nativeTx=IDBDatabase.prototype.transaction;
const nativeSet=Storage.prototype.setItem, nativeRemove=Storage.prototype.removeItem;
const get=k=>localStorage.getItem(PREFIX+k);
const set=(k,v)=>nativeSet.call(localStorage,PREFIX+k,String(v));
const del=k=>nativeRemove.call(localStorage,PREFIX+k);
const ownDB=n=>n==='InternalBeyondDB'||n.startsWith('IB_');
const ownKey=k=>/^(?:ib_|ib\.|ibf_|gd16-)/.test(k)&&!k.startsWith(PREFIX);
let epoch=0, dirty=true, saving=false, paused=false, timer=null, lastSave=Number(get('saved'))||Date.now(), auth=get('key')||'', running=false;
const test=globalThis.__IB_STORAGE_TEST__;
let status='仅本机保存', chip=null;
function show(s){status=s;if(chip)chip.textContent=s;const e=document.getElementById('sync-status');if(e)e.textContent=s}
function changed(){epoch++;dirty=true;if(running&&!paused){show('有更改待存服务器');schedule()}}
function schedule(){clearTimeout(timer);timer=setTimeout(()=>{if(running&&!paused&&!document.hidden&&dirty)save().catch(report)},Math.max(1000,SAVE_INTERVAL-(Date.now()-lastSave)))}
function report(e){if(e.status===409){paused=true;show('设备数据有冲突 · 点此处理')}else if(e.status===401){paused=true;show('服务器登录已失效')}else show('服务器未保存 · 点此重试');if(running&&!paused){clearTimeout(timer);timer=setTimeout(()=>schedule(),60000)}}
function request(req){return new Promise((ok,no)=>{req.onsuccess=()=>ok(req.result);req.onerror=()=>no(req.error)})}
function txDone(t){return new Promise((ok,no)=>{t.addEventListener('complete',ok,{once:true});t.addEventListener('abort',()=>no(t.error||Error('事务中断')),{once:true});t.addEventListener('error',()=>no(t.error||Error('事务错误')),{once:true})})}
const bytes=s=>new TextEncoder().encode(s);
const text=b=>new TextDecoder('utf-8',{fatal:true}).decode(b);
async function hash(b){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('')}
function b64(b){let s='';for(let i=0;i<b.length;i+=32768)s+=String.fromCharCode(...b.subarray(i,i+32768));return btoa(s)}
function un64(s){return Uint8Array.from(atob(s),x=>x.charCodeAt(0))}
async function encode(v){
 if(v===null)return ['null'];
 if(v===undefined)return ['undefined'];
 if(typeof v==='string'||typeof v==='boolean')return [typeof v,v];
 if(typeof v==='number')return ['number',Number.isFinite(v)?v:String(v)];
 if(typeof v==='bigint')return ['bigint',String(v)];
 if(v instanceof Date)return ['date',v.toISOString()];
 if(v instanceof Blob)return [v instanceof File?'file':'blob',b64(new Uint8Array(await v.arrayBuffer())),v.type,v instanceof File?v.name:null,v instanceof File?v.lastModified:null];
 if(v instanceof ArrayBuffer)return ['buffer',b64(new Uint8Array(v))];
 if(ArrayBuffer.isView(v))return ['view',v.constructor.name,b64(new Uint8Array(v.buffer,v.byteOffset,v.byteLength))];
 if(Array.isArray(v))return ['array',await Promise.all(Array.from(v,encode))];
 if(v instanceof Map)return ['map',await Promise.all(Array.from(v,async ([k,x])=>[await encode(k),await encode(x)]))];
 if(v instanceof Set)return ['set',await Promise.all(Array.from(v,encode))];
 if(typeof v==='object'&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null))return ['object',await Promise.all(Object.keys(v).map(async k=>[k,await encode(v[k])]))];
 throw Error('存在尚不支持的数据类型，已暂停保存');
}
function decode(v){
 if(!Array.isArray(v))throw Error('数据格式错误');
 const [t,x,y,z,w]=v;
 switch(t){
 case 'null':return null;case 'undefined':return undefined;case 'string':case 'boolean':return x;
 case 'number':return typeof x==='number'?x:Number(x);case 'bigint':return BigInt(x);case 'date':return new Date(x);
 case 'buffer':return un64(x).buffer;
 case 'view':{const types={Int8Array,Uint8Array,Uint8ClampedArray,Int16Array,Uint16Array,Int32Array,Uint32Array,Float32Array,Float64Array,DataView};if(typeof BigInt64Array!=='undefined'){types.BigInt64Array=BigInt64Array;types.BigUint64Array=BigUint64Array}if(!Object.hasOwn(types,x))throw Error('未知二进制类型');return new types[x](un64(y).buffer)}
 case 'blob':return new Blob([un64(x)],{type:y});case 'file':return new File([un64(x)],z,{type:y,lastModified:w});
 case 'array':return x.map(decode);case 'map':return new Map(x.map(([k,a])=>[decode(k),decode(a)]));case 'set':return new Set(x.map(decode));
 case 'object':{const o={};for(const [k,a] of x)Object.defineProperty(o,k,{value:decode(a),writable:true,enumerable:true,configurable:true});return o}
 default:throw Error('未知数据格式');
 }
}
async function api(path,method='GET',body=null,binary=false){
 const headers={Authorization:'Bearer '+auth};if(body&&!binary)headers['Content-Type']='application/json';
 const r=await fetch(API+path,{method,headers,body:body?(binary?body:JSON.stringify(body)):undefined,cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(90000)});
 if(!r.ok){const e=Error('服务器请求失败 '+r.status);e.status=r.status;throw e}
 return path.startsWith('/chunks/')&&method==='GET'?new Uint8Array(await r.arrayBuffer()):r.json();
}
async function inventory(){
 if(!indexedDB.databases)throw Error('此浏览器不能完整列举数据库，请换用支持的浏览器后迁移');
 return (await indexedDB.databases()).filter(d=>d.name&&ownDB(d.name));
}
function openDB(n,v,upgrade){return new Promise((ok,no)=>{const q=v?indexedDB.open(n,v):indexedDB.open(n);let ended=false;const t=setTimeout(()=>{ended=true;no(Error('数据库被占用，请关闭其他 IB 页面'))},10000);q.onupgradeneeded=()=>{if(upgrade)upgrade(q.result,q.transaction)};q.onsuccess=()=>{clearTimeout(t);if(ended){q.result.close();return}ok(q.result)};q.onerror=()=>{clearTimeout(t);no(q.error)};q.onblocked=()=>{clearTimeout(t);ended=true;no(Error('数据库被占用，请关闭其他 IB 页面'))}})}
async function capture(){
 const start=epoch, manifest={format:1,databases:[],parts:[]}, chunks=new Map();
 async function part(id,value){const data=bytes(JSON.stringify(value)), hs=[];for(let i=0;i<data.length;i+=CHUNK){const b=data.slice(i,i+CHUNK),h=await hash(b);hs.push(h);chunks.set(h,b)}manifest.parts.push({id,chunks:hs,bytes:data.length})}
 for(const info of (await inventory()).sort((a,b)=>a.name.localeCompare(b.name))){
  const db=await openDB(info.name);try{
   const d={name:db.name,version:db.version,stores:[]};
   const names=Array.from(db.objectStoreNames).sort();
   // One readonly transaction gives a coherent view of each database.
   let reads=[];
   if(names.length){const tx=nativeTx.call(db,names,'readonly'),done=txDone(tx);for(const name of names){const st=tx.objectStore(name);d.stores.push({name,keyPath:st.keyPath,autoIncrement:st.autoIncrement,indexes:Array.from(st.indexNames).map(n=>{const ix=st.index(n);return {name:n,keyPath:ix.keyPath,unique:ix.unique,multiEntry:ix.multiEntry}})});reads.push(Promise.all([request(st.getAllKeys()),request(st.getAll())]))}reads=await Promise.all(reads);await done}
   manifest.databases.push(d);
   for(let i=0;i<names.length;i++){const [ks,vs]=reads[i];const rows=await Promise.all(vs.map(async(v,j)=>[await encode(ks[j]),await encode(v)]));await part(JSON.stringify([db.name,names[i]]),rows)}
  }finally{db.close()}
 }
 const local={};for(const k of Object.keys(localStorage).sort())if(ownKey(k))local[k]=localStorage.getItem(k);
 await part('local',local);
 if(manifest.parts.reduce((n,p)=>n+p.bytes,0)>512*1024*1024)throw Error('数据超过本版 512 MiB 上限，尚未保存服务器');
 return {manifest,chunks,epoch:start};
}
async function pending(){const p=get('pending');if(!p)return;const x=JSON.parse(p),r=await api('/commit','POST',x);set('revision',r.revision);set('manifest',JSON.stringify(x.manifest));del('pending')}
async function save(){
 if(saving||paused||!running||!auth)return;
 saving=true;try{
  show('正在保存服务器…');await pending();
  let snap;for(let i=0;i<3;i++){snap=await capture();if(epoch===snap.epoch)break;snap=null}if(!snap)throw Error('本机正在持续写入，稍后重试');const prior=get('manifest');
  const head=await api('/head');const base=Number(get('revision')||0);
  if(head.revision!==base){const e=Error('服务器已有更新，请先处理版本冲突');e.status=409;throw e}
  if(prior!==JSON.stringify(snap.manifest)){
   const missing=(await api('/missing','POST',{hashes:Array.from(snap.chunks.keys())})).missing;
   for(const h of missing)await api('/chunks/'+h,'PUT',snap.chunks.get(h),true);
   const x={base,operation:crypto.randomUUID(),manifest:snap.manifest};
   // Persist intent before commit; an ambiguous response retries the same idempotent operation.
   set('pending',JSON.stringify(x));await pending();
  }
  dirty=epoch!==snap.epoch;lastSave=Date.now();set('saved',lastSave);set('dirty',dirty?'1':'0');
  show(dirty?'有更改待存服务器':'已存服务器 '+new Date(lastSave).toLocaleTimeString('zh-CN',{hour12:false}));
  if(dirty)schedule();
 }finally{saving=false}
}
async function backupNow(){
 if(!auth||get('paired')!=='1')throw Error('请先连接服务器并完成首次上传或恢复');
 if(get('restoring'))throw Error('请先完成上次恢复');
 if(paused)throw Error('请先处理服务器连接或版本冲突');
 if(saving)throw Error('已有备份正在上传，请等待完成');
 const wasRunning=running;clearTimeout(timer);running=true;
 try{await save()}finally{running=wasRunning}
}
async function unpack(snap,fetchChunk){
 const contents=new Map();
 if(snap.manifest.format!==1)throw Error('服务器版本不兼容');
 for(const p of snap.manifest.parts){let a=[],n=0;for(const h of p.chunks){const b=await fetchChunk(h);if(await hash(b)!==h)throw Error('附件校验失败');a.push(b);n+=b.length}if(n!==p.bytes)throw Error('数据长度错误');const all=new Uint8Array(n);let i=0;for(const b of a){all.set(b,i);i+=b.length}contents.set(p.id,JSON.parse(text(all)))}
 // Decode everything before touching local data.
 const decoded=new Map();for(const [id,value] of contents)decoded.set(id,id==='local'?value:value.map(([k,v])=>[decode(k),decode(v)]));
 return {snap,contents:decoded};
}
async function readSnapshot(rev){return unpack(await api(rev?'/snapshot/'+rev:'/snapshot'),h=>api('/chunks/'+h))}
function download(name,data){const u=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),10000)}
async function exportLocal(){const c=await capture();download('IB-local-before-restore-'+Date.now()+'.json',{format:'ib-storage-export-1',manifest:c.manifest,chunks:Object.fromEntries(Array.from(c.chunks,([h,b])=>[h,b64(b)]))});return c}
function deleteDB(name){return new Promise((ok,no)=>{const q=indexedDB.deleteDatabase(name);q.onsuccess=ok;q.onerror=()=>no(q.error);q.onblocked=()=>no(Error('请关闭所有 IB 聊天页面后再恢复'))})}
async function restore(rev,archive){
 if(archive&&archive.format!=='ib-storage-export-1')throw Error('备份文件格式错误');
 const remote=archive?await unpack({revision:0,manifest:archive.manifest},h=>Promise.resolve(un64(archive.chunks[h]))):await readSnapshot(rev);
 if(!remote.contents.has('local'))throw Error('缺少本机设置');
 // Preflight names and schemas before destructive writes, then require a recovery export.
 for(const d of remote.snap.manifest.databases){if(!ownDB(d.name)||!Number.isInteger(d.version)||!Array.isArray(d.stores))throw Error('恢复清单错误');for(const s of d.stores){if(!remote.contents.has(JSON.stringify([d.name,s.name])))throw Error('恢复清单缺少数据')}}
 const local=await exportLocal();
 if(!confirm('已发起下载本机恢复前备份。请确认文件已保存。继续后，将用服务器所选版本替换本机 IB 数据。'))return;
 set('restoring','1');
 const names=new Set([...local.manifest.databases.map(d=>d.name),...remote.snap.manifest.databases.map(d=>d.name)]);
 for(const n of names)await deleteDB(n);
 for(const d of remote.snap.manifest.databases){
  const db=await openDB(d.name,d.version,(x)=>{for(const s of d.stores){const st=x.createObjectStore(s.name,{keyPath:s.keyPath,autoIncrement:s.autoIncrement});for(const ix of s.indexes)st.createIndex(ix.name,ix.keyPath,{unique:ix.unique,multiEntry:ix.multiEntry})}});
  try{if(d.stores.length){const tx=nativeTx.call(db,d.stores.map(s=>s.name),'readwrite'),done=txDone(tx);try{for(const s of d.stores){const st=tx.objectStore(s.name);for(const [k,v] of remote.contents.get(JSON.stringify([d.name,s.name]))){if(s.keyPath===null)st.put(v,k);else st.put(v)}}}catch(e){tx.abort();await done.catch(()=>{});throw e}await done}}finally{db.close()}
 }
 for(const k of Object.keys(localStorage))if(ownKey(k))nativeRemove.call(localStorage,k);
 for(const [k,v] of Object.entries(remote.contents.get('local')||{}))if(ownKey(k))nativeSet.call(localStorage,k,v);
 set('revision',remote.snap.revision);set('manifest',JSON.stringify(remote.snap.manifest));del('pending');del('restoring');set('dirty','0');set('paired',archive?'0':'1');
 show('恢复完成，可以返回聊天');
}
async function exclusive(fn){
 if(!navigator.locks)throw Error('浏览器不支持安全恢复锁，请更新浏览器');
 return navigator.locks.request('ib-server-storage-active',{mode:'exclusive',ifAvailable:true},async lock=>{if(!lock)throw Error('请先关闭其他 IB 聊天页面，再执行此操作');return fn()});
}
function observe(){
 IDBDatabase.prototype.transaction=function(...args){const t=nativeTx.apply(this,args);if(ownDB(this.name)&&args[1]==='readwrite')t.addEventListener('complete',()=>{set('dirty','1');changed()},{once:true});return t};
 Storage.prototype.setItem=function(k,v){nativeSet.call(this,k,v);if(this===localStorage&&ownKey(String(k))){set('dirty','1');changed()}};
 Storage.prototype.removeItem=function(k){nativeRemove.call(this,k);if(this===localStorage&&ownKey(String(k))){set('dirty','1');changed()}};
 const clear=Storage.prototype.clear;Storage.prototype.clear=function(){if(this!==localStorage)return clear.call(this);const keep=Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith(PREFIX)).map(k=>[k,localStorage.getItem(k)]));clear.call(this);for(const [k,v] of Object.entries(keep))nativeSet.call(this,k,v);set('dirty','1');changed()};
 indexedDB.addEventListener?.('error',()=>{});
}
async function manager(){
 const el=id=>document.getElementById(id);
 const action=async fn=>{for(const b of document.querySelectorAll('button'))b.disabled=true;try{await fn()}catch(e){show(e.message||'操作失败')}finally{for(const b of document.querySelectorAll('button'))b.disabled=false}};
 el('key').value=auth;
 el('connect').onclick=()=>action(async()=>{auth=el('key').value.trim();const h=await api('/head');set('key',auth);el('choices').hidden=false;el('server-info').textContent=h.revision?'服务器版本 '+h.revision+' · '+new Date(h.created*1000).toLocaleString('zh-CN'):'服务器还没有数据，首次迁移请选择上传本机数据';const hist=await api('/history');el('versions').replaceChildren(...hist.map(x=>{const o=document.createElement('option');o.value=x.revision;o.textContent='版本 '+x.revision+' · '+new Date(x.created*1000).toLocaleString('zh-CN');return o}));el('restore').disabled=!h.revision;show('连接成功')});
 el('import').onchange=()=>action(async()=>{const f=el('import').files[0];if(!f)return;const archive=JSON.parse(await f.text());await exclusive(()=>restore(null,archive))});
 el('export').onclick=()=>action(()=>exclusive(exportLocal));
 el('upload').onclick=()=>action(()=>exclusive(async()=>{const h=await api('/head');if(h.revision&&!confirm('将把本机完整数据保存为服务器的新版本。请确认这是你要保留的那台设备。已有服务器版本会留在版本历史中。'))return;await exportLocal();set('revision',h.revision);set('paired','1');del('manifest');del('pending');paused=false;running=true;try{await save()}finally{running=false}}));
 el('backup-now').onclick=()=>action(()=>exclusive(backupNow));
 el('restore').onclick=()=>action(()=>exclusive(()=>restore(Number(el('versions').value)||undefined)));
 el('forget').onclick=()=>{del('key');auth='';el('key').value='';show('已退出此设备的服务器连接')};
 if(get('restoring'))show('上次恢复未完成，请重新恢复，完成前不要打开聊天');
 else show(get('paired')?'此设备已配置自动保存':'首次迁移前，请关闭其他 IB 页面，再连接服务器');
 if(auth)el('connect').click();
}
async function adapter(){
 chip=document.createElement('button');chip.type='button';chip.id='ib-storage-state';chip.textContent=status;chip.title='服务器保存与恢复';
 chip.style.cssText='position:fixed;right:12px;bottom:calc(82px + env(safe-area-inset-bottom));z-index:10020;max-width:80vw;padding:6px 10px;border:1px solid #aab9ca;border-radius:14px;background:#edf3f9;color:#263b54;font:12px system-ui;box-shadow:0 2px 12px #0002';
 chip.onclick=()=>{location.href=new URL('server-storage.html',location.href).href};document.body.append(chip);
 const manual=document.createElement('button');manual.type='button';manual.id='ib-storage-backup-now';manual.textContent='立即备份到服务器';
 manual.style.cssText=chip.style.cssText.replace('82px','118px');manual.title='直接上传本机数据，不下载导出文件';
 manual.onclick=async()=>{manual.disabled=true;try{if(!running)throw Error('请先在服务器管理页完成连接，并关闭其他 IB 页面');await backupNow()}catch(e){if(e.status)report(e);else show(e.message||'备份未完成')}finally{manual.disabled=false}};document.body.append(manual);
 if(get('restoring')){show('恢复未完成 · 点此处理');location.replace(new URL('server-storage.html',location.href).href);return}
 if(!auth||get('paired')!=='1')return;
 if(!navigator.locks){show('此浏览器不支持自动服务器保存');return}
 navigator.locks.request('ib-server-storage-active',{mode:'exclusive',ifAvailable:true},async lock=>{
  if(!lock){show('另一页面正在使用 · 请关闭本页');document.body.inert=true;alert('请只保留一个 IB 聊天页面，避免本机数据同时改动。');return}
  running=true;show('正在检查服务器…');
  try{await pending();const h=await api('/head');if(h.revision!==Number(get('revision')||0)){paused=true;show('服务器有更新 · 点此恢复');return}schedule()}catch(e){report(e)}
  await new Promise(()=>{});
 }).catch(report);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&running&&!paused){schedule()}});
 window.addEventListener('online',()=>{if(running&&!paused)schedule()});
 window.addEventListener('beforeunload',e=>{if(running&&dirty){e.preventDefault();e.returnValue=''}});
 setInterval(()=>{if(running&&!paused&&!document.hidden&&dirty&&Date.now()-lastSave>=SAVE_INTERVAL)save().catch(report)},30000);
}
if(test){globalThis.IBStorageTest={encode,decode,hash,capture,readSnapshot,save,backupNow,adapter,restore,ownKey,ownDB,set,get,api,observe,config(x){auth=x.key||auth;running=true;paused=false},get state(){return {dirty,paused,status}}};return}
if(!manage)observe();
window.addEventListener('DOMContentLoaded',()=>{(manage?manager():adapter()).catch(e=>show(e.message))},{once:true});
})();

