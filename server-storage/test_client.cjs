// npm install --prefix /tmp/ib-storage-tests fake-indexeddb@6.2.4 --ignore-scripts
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const fdb=require(process.env.FAKE_INDEXEDDB_PATH||'fake-indexeddb');
Object.assign(globalThis,{indexedDB:fdb.indexedDB,IDBDatabase:fdb.IDBDatabase});
class Storage{
 constructor(){Object.defineProperty(this,'data',{value:new Map()})}
 getItem(k){return this.data.has(k)?this.data.get(k):null}
 setItem(k,v){this.data.set(k,String(v));Object.defineProperty(this,k,{value:String(v),writable:true,configurable:true,enumerable:true})}
 removeItem(k){this.data.delete(k);delete this[k]}
 clear(){for(const k of this.data.keys())delete this[k];this.data.clear()}
}
Object.assign(globalThis,{Storage,localStorage:new Storage(),window:globalThis,__IB_STORAGE_TEST__:true});
let onConnect;
let downloads=0;const mounted=[],dataControls=[];
globalThis.addEventListener=()=>{};
globalThis.document={addEventListener(){},hidden:false,body:{append(){throw Error('Backup controls must not float over chat')}},currentScript:{dataset:{}},getElementById(id){return id==='btn-chatimp'?{after(x){dataControls.push(x)}}:null},createElement(){return {click(){downloads++},append(...xs){mounted.push(...xs)},style:{}}}};
globalThis.confirm=()=>true;
const browserFetch=globalThis.fetch;
let base='',loseAck=false,failFetch=false,bytesUploaded=0;
globalThis.fetch=async(url,opts)=>{
 if(failFetch)throw Error('network offline');
 const res=await browserFetch(base+url.replace('/ib-data',''),opts);
 if(opts.method==='PUT')bytesUploaded+=opts.body.byteLength;
 if(loseAck&&url.endsWith('/commit')&&res.ok){loseAck=false;await res.json();throw Error('ack lost')}
 return res;
};
require('./sync.js');
const api=globalThis.IBStorageTest;
function req(q){return new Promise((ok,no)=>{q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)})}
function done(t){return new Promise((ok,no)=>{t.oncomplete=ok;t.onabort=()=>no(t.error);t.onerror=()=>no(t.error)})}
async function dbOpen(name,version,upgrade){return new Promise((ok,no)=>{const q=indexedDB.open(name,version);q.onupgradeneeded=()=>upgrade?.(q.result);q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)})}
async function main(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ib-storage-')),key='test-key-not-a-real-credential-'.repeat(3);fs.writeFileSync(path.join(root,'key'),key);
 const net=require('node:net'),s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));base='http://127.0.0.1:'+port;
 const child=cp.spawn('python3',[path.join(__dirname,'server.py'),'--data',path.join(root,'data'),'--token-file',path.join(root,'key'),'--origin','https://ib.test','--port',String(port)],{stdio:['ignore','ignore','pipe']});let stderr='';child.stderr.on('data',b=>stderr+=b);
 try{
  for(let i=0;i<60;i++){try{await browserFetch(base+'/head');break}catch{await new Promise(r=>setTimeout(r,30))}}
  api.config({key});
  const weird={normal:'中文😀',empty:null,undef:undefined,nan:NaN,inf:Infinity,big:99n,date:new Date('2026-01-01Z'),view:new Int16Array([1,-2]),blob:new Blob(['photo'],{type:'image/png'}),file:new File(['voice'],'voice.wav',{type:'audio/wav',lastModified:123}),map:new Map([[1,new Set(['a'])]]),array:[1,undefined]};
  const decoded=api.decode(await api.encode(weird));assert.equal(decoded.normal,weird.normal);assert.equal(decoded.big,99n);assert(Number.isNaN(decoded.nan));assert.equal(await decoded.blob.text(),'photo');assert.deepEqual(Array.from(decoded.view),[1,-2]);assert.equal(decoded.file.name,'voice.wav');assert.deepEqual(decoded.map.get(1),new Set(['a']));
  let db=await dbOpen('InternalBeyondDB',16,d=>{const st=d.createObjectStore('chatMessages',{keyPath:'id'});st.createIndex('byFriend','friendId');d.createObjectStore('settings',{keyPath:'id'})});
  let t=db.transaction(['chatMessages','settings'],'readwrite');t.objectStore('chatMessages').put({id:'m1',friendId:'cc',text:'hello',payload:weird});t.objectStore('settings').put({id:'main',theme:'glass'});await done(t);db.close();
  db=await dbOpen('IB_Media',1,d=>d.createObjectStore('media',{keyPath:'id'}));t=db.transaction('media','readwrite');t.objectStore('media').put({id:'photo',blob:new Blob([new Uint8Array(2*1024*1024+7)],{type:'image/jpeg'})});await done(t);db.close();
  localStorage.setItem('ib_m_theme','infernal');localStorage.setItem('ib.tidal.since.v1','42');localStorage.setItem('ibf_rr','2');localStorage.setItem('gd16-glass','1');localStorage.setItem('unrelated','never-upload');api.set('key',key);api.set('paired','1');
  const capture=await api.capture();const local=JSON.parse(new TextDecoder().decode(capture.chunks.get(capture.manifest.parts.find(p=>p.id==='local').chunks[0])));assert.equal(local['ib.tidal.since.v1'],'42');assert(!Object.keys(local).some(k=>k.startsWith('ib_server_')));assert(!('unrelated' in local));
  assert(capture.manifest.parts.some(p=>p.chunks.length>1));
  loseAck=true;await assert.rejects(api.save(),/ack lost/);assert(api.get('pending'));assert.equal((await api.api('/head')).revision,1);
  await api.save();assert.equal(api.get('revision'),'1');assert.equal(api.get('pending'),null);const uploaded=bytesUploaded;await api.save();assert.equal(bytesUploaded,uploaded);assert.equal((await api.api('/head')).revision,1);
  failFetch=true;await assert.rejects(api.save(),/offline/);assert.equal(api.get('revision'),'1');failFetch=false;
  db=await dbOpen('InternalBeyondDB');t=db.transaction('chatMessages','readwrite');t.objectStore('chatMessages').put({id:'m2',text:'newer'});await done(t);db.close();await api.save();assert.equal(api.get('revision'),'2');
  api.set('revision','1');await assert.rejects(api.save(),e=>e.status===409);assert.equal((await api.api('/head')).revision,2);api.set('revision','2');
  // Manual backup works immediately, skips file export, and keeps version checks.
  const vm=require('node:vm');let clock=1000,delay,fire,calls=0;
  class Clock extends Date{static now(){return clock}}
  const source=fs.readFileSync(path.join(__dirname,'sync.js'),'utf8');
  assert(source.includes('SAVE_INTERVAL=6*60*60*1000'));
  const tc=vm.createContext({Date:Clock,SAVE_INTERVAL:21600000,lastSave:clock,running:true,paused:false,dirty:true,document:{hidden:false},timer:null,clearTimeout(){},setTimeout(f,d){delay=d;fire=f;return 1},save(){calls++;return Promise.resolve()},report(){}});
  vm.runInContext(source.split('\n').find(l=>l.startsWith('function schedule()')),tc);
  vm.runInContext('schedule()',tc);assert.equal(delay,21600000);
  clock+=3600000;vm.runInContext('schedule()',tc);assert.equal(delay,18000000);
  clock+=18000000;vm.runInContext('schedule()',tc);assert.equal(delay,1000);
  tc.document.hidden=true;fire();assert.equal(calls,0);tc.document.hidden=false;fire();assert.equal(calls,1);
  Object.defineProperty(globalThis,'navigator',{value:{locks:{request(name,opt,cb){void cb({});return Promise.resolve()}}},configurable:true});
  await api.adapter();await new Promise(r=>setTimeout(r,30));
  const button=mounted.find(x=>x.id==='ib-storage-backup-now');assert(button);assert.equal(button.textContent,'立即备份到服务器');
  assert.equal(dataControls.length,1);assert.equal(dataControls[0].id,'ib-storage-controls');assert.equal(button.className,'btn wide');
  assert(mounted.find(x=>x.id==='ib-storage-state'));assert(!button.style.cssText.includes('fixed'));
  db=await dbOpen('InternalBeyondDB');t=db.transaction('chatMessages','readwrite');t.objectStore('chatMessages').put({id:'manual',text:'manual save'});await done(t);db.close();
  const beforeDownloads=downloads;await button.onclick();assert.equal(downloads,beforeDownloads);assert.equal(api.get('revision'),'3');assert.equal(button.disabled,false);
  await button.onclick();assert.equal(api.get('revision'),'3');
  api.set('revision','2');await assert.rejects(api.backupNow(),e=>e.status===409);assert.equal((await api.api('/head')).revision,3);api.set('revision','3');
  // Download the committed chunks, validate bytes, and replace all databases with v1.
  await api.restore(1);db=await dbOpen('InternalBeyondDB');t=db.transaction('chatMessages');const rows=await req(t.objectStore('chatMessages').getAll());assert.equal(rows.length,1);assert.equal(rows[0].id,'m1');assert.equal(await rows[0].payload.blob.text(),'photo');assert(t.objectStore('chatMessages').indexNames.contains('byFriend'));db.close();
  db=await dbOpen('IB_Media');t=db.transaction('media');const img=await req(t.objectStore('media').get('photo'));assert.equal(img.blob.size,2*1024*1024+7);db.close();assert.equal(localStorage.getItem('unrelated'),'never-upload');assert.equal(api.get('key'),key);
  // Full local export can itself be restored after a partial/failed server restore.
  const c=await api.capture();const archive={format:'ib-storage-export-1',manifest:c.manifest,chunks:Object.fromEntries(Array.from(c.chunks,([h,b])=>[h,Buffer.from(b).toString('base64')]))};await api.restore(null,archive);assert.equal(api.get('paired'),'0');assert.equal(api.get('restoring'),null);
  // Commit notifications fire only after a write transaction completes.
  api.observe();api.config({key});db=await dbOpen('InternalBeyondDB');t=db.transaction('chatMessages','readwrite');t.objectStore('chatMessages').put({id:'m3'});await done(t);await new Promise(r=>setImmediate(r));assert.equal(api.get('dirty'),'1');db.close();
  console.log('PASS: binary/file/typed-value codec, complete IndexedDB capture, schema/index restore, multipart media, namespace isolation, no credential upload, deduplicated save, lost-ack retry, offline state, stale-device conflict, local recovery export, transaction tracking, six-hour timer, manual button without export, manual stale-device rejection');
 }finally{child.kill();await new Promise(r=>child.once('exit',r));fs.rmSync(root,{recursive:true,force:true});if(stderr)console.error(stderr)}
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)});

