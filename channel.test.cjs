const assert = require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const html=fs.readFileSync('index.html','utf8');
const segment=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
new vm.Script(segment("'use strict';\nconst SEC_RENDER","</script>"));
const source=segment('const ibChannel=','async function sendMsg()')+segment('async function sendMsg(){','async function getSummarySettingsM(')+';globalThis.cc=ibChannel';
const nodes={},el=id=>nodes[id]??={parentElement:{},classList:{toggle(){},contains(){return true}},querySelector:el,remove(){},append(){},appendChild(){},showModal(){this.open=true},close(){this.open=false;this.onclose?.()}};
const log=[],rows=[],db=new Map(),data=new Map(),events={};
let target='desktop',fail=false,seq=0;
function add(text,h=false){rows.push({id:rows.length+1,ts:new Date().toISOString(),text,kind:h?'user':'reply',from:h?'human':'ai',meta:{}})}
const ctx={console,AbortController,setTimeout,clearTimeout,location:new URL('https://example.invalid/ib/'),
 document:{body:el('body'),createElement:el,getElementById:el},
 window:{addEventListener:(k,v)=>events[k]=v},_msgs:[],_sec:{},_activeThread:null,_cvHist:false,
 _convSeq:0,_pendImgs:[],_pendFiles:[],_quote:null,_pendLink:null,ta:el('ta'),autoGrow(){},_cvBtnModeM(){},
 convEl:el,buildMsgEl:m=>m,pinBottom(){},cfgName:c=>c.nickname,loadCfgs(){},navTo(){},toast:t=>log.push(t),
 openConv(cfg){ctx._activeCfg=cfg;ctx.cc.view(cfg);ctx._msgs=[...db.values()].filter(m=>m.friendId)},
 localStorage:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)},
 dbGet:(t,k)=>db.get(k),dbPut:async(t,r)=>db.set(r.id,r),
 async fetch(url,opt){
   assert(url.startsWith('/relay/app/')&&!url.includes('token'));assert.equal(opt.cache,'no-store');assert.equal(opt.redirect,'error');
   if(opt.headers.Authorization!=='Bearer dummy')return Response.json({},{status:401});
   if(url.endsWith('brain'))return Response.json({target});
   if(url.endsWith('send')){
     const v=JSON.parse(opt.body);assert.deepEqual(Object.keys(v),['text']);seq++;
     add(v.text,true);const id=rows.length;add('reply');
     if(fail)throw Error('connection lost');
     return Response.json({id})
   }
   assert(url.includes('/history?'));const n=Number(new URL(url,ctx.location).searchParams.get('since'));
   return Response.json({messages:rows.slice(n,n+200)})
 }};
const pause=()=>new Promise(r=>setTimeout(r,45));
async function pair(k='dummy'){
 ctx.cc.settings();el('input').value=k;await el('form').onsubmit({preventDefault(){}});await pause()
}
async function run(){
 vm.runInNewContext(source,ctx);
 for(let j=0;j<201;j++)add('old');
 await pair('wrong');assert.match(el('[role=alert]').textContent,/密钥/);
 target='loop';await pair();assert.match(el('[role=alert]').textContent,/Desktop/);
 target='desktop';await pair();assert.equal(ctx._msgs.length,0);
 ctx.ta.value='hello';await Promise.all([ctx.sendMsg(),ctx.sendMsg()]);await pause();
 assert.equal(seq,1);assert.deepEqual(ctx._msgs.map(m=>m.content),['hello','reply']);
 target='loop';ctx.ta.value='blocked';await ctx.sendMsg();assert.equal(seq,1);
 target='desktop';for(let i=0;i<202;i++)add('new'+i);
 events.online();await pause();assert.equal(ctx._msgs.length,204);
 el('[data-off]').onclick();add('reconnected');await pair();assert.equal(ctx._msgs.length,205);
 assert(!JSON.stringify([...db,...data]).includes('dummy'));
 fail=true;ctx.ta.value='test';await ctx.sendMsg();events.online();await pause();
 assert.equal(seq,2);assert.equal(ctx._msgs.length,207);
 assert.equal(new Set(ctx._msgs.map(m=>m.id)).size,207);
 assert.equal(ctx.ta.value,'test');assert.match(log.at(-1),/未确认/);
 console.log('PASS: script syntax, invalid key, loop blocked, initial baseline, double submit, text send/receive, paginated catch-up, reconnect, key isolation, lost ACK, no automatic retry');
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>el('[data-off]').onclick());
