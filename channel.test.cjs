// Run with Node 20+. No credentials, network or browser required.
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const html=fs.readFileSync('index.html','utf8');
const segment=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
new vm.Script(segment("'use strict';\nconst SEC_RENDER","</script>"));
const source=segment('const ibChannel=','async function sendMsg()')+segment('async function sendMsg(){','async function getSummarySettingsM(')+';globalThis.cc=ibChannel';
let now=Date.now(),timerId=0;
class Clock extends Date {static now(){return now}}
const timers=new Map();
const setTimer=(f,ms=0)=>{const id=++timerId;timers.set(id,{f,time:now+ms});return id};
async function advance(ms){
 const stop=now+ms;
 for(let i=0;i<100;i++){
   await new Promise(r=>setImmediate(r));
   const next=[...timers.entries()].sort((a,b)=>a[1].time-b[1].time)[0];
   if(!next||next[1].time>stop){now=stop;return}
   timers.delete(next[0]);now=next[1].time;await next[1].f();
 }
 throw Error('timer loop');
}
const nodes=new Map(),log=[],rows=[],db=new Map(),data=new Map(),uploads=[],sent=[];
let stream=null;
let target='desktop',fail=false,serial=0,uploadFail=false;
function el(id){
 if(nodes.has(id))return nodes.get(id);
 const node={id,value:'',children:[],parentElement:{},dataset:{},listeners:{},style:{setProperty(){}},
   classList:{toggle(){},add(){},remove(){},contains:k=>k==='on-conv'},
   set innerHTML(v){this.children=[];this.html=v},get innerHTML(){return this.html||''},
   addEventListener(k,v){this.listeners[k]=v},emit(k,e={}){return this.listeners[k]?.(e)},
   focus(){doc.activeElement=this;this.emit('focus')},blur(){doc.activeElement=null;this.emit('blur')},
   setAttribute(){},removeAttribute(){},contains(v){return v===this},closest(){return null},
   getBoundingClientRect(){return {top:150,left:80,right:200,bottom:210}},
   querySelector:q=>q.startsWith('.m[')?null:el(q),remove(){},append(v){this.children.push(v)},appendChild(v){this.append(v)},
   showModal(){this.open=true},close(){this.open=false;this.onclose?.()}};
 nodes.set(id,node);return node;
}
const doc=el('document'),ta=el('cv-ta'),win=el('window');
Object.assign(doc,{body:el('body'),createElement:k=>el(k+'-'+serial++),getElementById:el});
el('cc-tools').hidden=true;
function add(text,h=false){rows.push({id:rows.length+1,ts:new Date(now).toISOString(),text,kind:h?'user':'reply',from:h?'human':'ai',meta:{}})}
const ctx={console,TextDecoderStream,AbortController,Blob,atob,crypto:require('node:crypto').webcrypto,innerWidth:390,innerHeight:800,
 MutationObserver:class{observe(){}},Date:Clock,setTimeout:setTimer,clearTimeout:id=>timers.delete(id),location:new URL('https://example.invalid/ib/'),
 document:doc,window:win,_activeCfg:null,_msgs:[],_sec:{},_activeThread:null,_cvHist:false,_IB_IMG_MAX:9,
 _convSeq:0,_pendImgs:[],_pendFiles:[],_quote:null,_pendLink:null,ta,autoGrow(){},drawConv(){},drawAttach(){},
 compressImg:async f=>'data:image/jpeg;base64,'+Buffer.from(f.name).toString('base64'),
 setQuote(m){ctx._quote=m?{name:'Me',text:m.content}:null},copyText:t=>log.push(t),
 convEl:el,buildMsgEl:m=>m,pinBottom(){},cfgName:c=>c.nickname,loadCfgs(){},navTo(){},toast:t=>log.push(t),
 openConv(cfg){ctx.cc.view(cfg);ctx._activeCfg=cfg;ctx.cc.enter();ctx._msgs=[...db.values()].filter(m=>m.friendId);ctx.cc.ready()},
 localStorage:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)},
 dbGet:async(t,k)=>db.get(k),dbPut:async(t,r)=>db.set(r.id,structuredClone(r)),
 dbDelete:async(t,k)=>db.delete(k),_dbEachByFriend:async(fid,f)=>[...db.values()].filter(v=>v.friendId===fid).forEach(f),
 dbPutAll:async(t,a)=>a.forEach(m=>db.set(m.id,structuredClone(m))),
 async fetch(url,opt){
   assert(url.startsWith('/relay/app/')&&!url.includes('token'));assert.equal(opt.cache,'no-store');assert.equal(opt.redirect,'error');
   if(opt.headers.Authorization!=='Bearer dummy')return Response.json({},{status:401});
   if(url.endsWith('stream')){
     return new Response(new ReadableStream({start(c){
       stream=c;opt.signal.addEventListener('abort',()=>c.close(),{once:true})
     }}),{headers:{'Content-Type':'text/event-stream'}})
   }
   if(url.endsWith('brain'))return Response.json({target});
   if(url.includes('upload?')){
     if(uploadFail)return Response.json({},{status:413});
     assert.equal(opt.headers['Content-Type'],'image/jpeg');uploads.push(await opt.body.text());
     return Response.json({kind:'image',url:'/uploads/'+uploads.length+'.jpeg',mime:'image/jpeg'})
   }
   if(url.endsWith('send')){
     const v=JSON.parse(opt.body);sent.push(v);add(v.text,true);const id=rows.length;
     if(fail)throw Error('connection lost');
     return Response.json({id})
   }
   assert(url.includes('/history?'));const n=Number(new URL(url,ctx.location).searchParams.get('since'));
   return Response.json({messages:rows.slice(n,n+200)})
 }};
async function pair(k='dummy'){
 ctx.cc.settings();el('input').value=k;await el('form').onsubmit({preventDefault(){}});await advance(0)
}
async function say(t){ta.value=t;ta.emit('input');await ctx.sendMsg()}
function actions(m){
 ctx.cc.actions(m,el('bubble'));
 const menu=doc.body.children.find(v=>v.id==='cc-menu');
 return Object.fromEntries(menu.children.map(b=>[b.innerHTML.split('</svg>').pop(),b.onclick]))
}
async function run(){
 vm.runInNewContext(source,ctx);
 for(let j=0;j<201;j++)add('old');
 await pair('wrong');assert.match(el('[role=alert]').textContent,/密钥/);
 target='loop';await pair();assert.match(el('[role=alert]').textContent,/Desktop/);
 target='desktop';await pair();assert.equal(ctx._msgs.length,0);
 assert(stream);
 const emit=async event=>{
   stream.enqueue(new TextEncoder().encode('data: '+JSON.stringify(event)+'\n\n'));await advance(0)
 };
 await emit({type:'typing',active:true});assert.match(el('ib-relay-bar').textContent,/正在输入/);
 await emit({type:'typing',active:false});assert.doesNotMatch(el('ib-relay-bar').textContent,/正在输入/);
 ta.focus();await say('hello');await say('world');await advance(10000);assert.equal(sent.length,0);
 ta.blur();const first=ctx._msgs[0];const menu=actions(first);
 assert.deepEqual(Object.keys(menu),['复制','修改','撤回','引用']);
 await advance(6000);assert.equal(sent.length,0);
 menu['修改']();assert.equal(ta.value,'hello');
 ta.value='discard';el('cc-cancel').onclick();assert.equal(ta.value,'');assert.equal(first.content,'hello');
 actions(first)['修改']();ta.blur();await advance(6000);assert.equal(sent.length,0);
 await say('hi');assert.equal(ctx._msgs[0].id,first.id);assert.equal(ctx._msgs[0].content,'hi');
 await say('remove');actions(ctx._msgs.at(-1))['撤回']();await advance(0);
 assert.equal(ctx._msgs.length,2);
 await advance(4999);assert.equal(sent.length,0);await advance(1);
 assert.deepEqual(sent,[{text:'hi\n\nworld'}]);assert.equal(ctx._msgs.length,2);
 const batchId=rows.at(-1).id;
 rows.at(-1).meta.reactions={ai:'❤️'};
 await emit({type:'reaction',id:batchId,reactions:{ai:'❤️'}});
 assert(!ctx._msgs[0].ccReaction);assert.equal(ctx._msgs[1].ccReaction,'❤️');
 assert.equal(db.get(ctx._msgs[1].id).ccReaction,'❤️');
 const timeEl=el('stamp');ctx.cc.paint(ctx._msgs[1],timeEl);
 assert.equal(timeEl.children[0].textContent,'❤️');
 rows.at(-1).meta.reactions={};
 await emit({type:'reaction',id:batchId,reactions:{}});
 assert(!ctx._msgs[1].ccReaction);
 assert.deepEqual(Object.keys(actions(ctx._msgs[0])),['复制','引用']);
 actions(ctx._msgs[0])['引用']();await say('quote');ta.blur();
 await Promise.all([ctx.sendMsg(),ctx.sendMsg()]);await advance(0);assert.equal(sent.length,2);assert.match(sent[1].text,/hi.*\nquote/);
 add('one\n<split>\ntwo\n<split>\nthree');await emit({id:rows.length});
 assert.equal(ctx._msgs.at(-1).content,'one');assert.match(el('ib-relay-bar').textContent,/正在输入/);
 await say('interrupt');await advance(1999);assert.equal(ctx._msgs.at(-1).content,'interrupt');
 await advance(1);assert.equal(ctx._msgs.at(-1).content,'two');await advance(2000);assert.equal(ctx._msgs.at(-1).content,'three');
 assert.doesNotMatch(el('ib-relay-bar').textContent,/正在输入/);
 ta.value='draft';ta.emit('input');await advance(5000);assert.equal(sent.length,2);
 ta.value='';ta.emit('input');await advance(0);assert.equal(sent.length,3);
 for(const id of ['cc-album','cc-camera']){
   const picker=el(id);picker.files=[{name:id}];await picker.onchange();await say('');
 }
 assert.equal(uploads.length,0);uploadFail=true;await ctx.sendMsg();assert.equal(sent.length,3);
 assert.match(log.at(-1),/上传图片.*413/);uploadFail=false;
 await ctx.sendMsg();await advance(0);assert.deepEqual(uploads,['cc-album','cc-camera']);
 assert.equal(sent[3].attachments.length,2);assert.equal(sent[3].text,'[图片1]\n\n[图片2]');
 target='loop';await say('blocked');await ctx.sendMsg();await advance(10000);assert.equal(sent.length,4);
 target='desktop';el('[data-off]').onclick();await pair();await advance(6000);assert.equal(sent.length,4);
 await ctx.sendMsg();await advance(0);assert.equal(sent.length,5);
 doc.hidden=true;doc.emit('visibilitychange');await advance(0);
 rows.find(r=>r.id===batchId).meta.reactions={ai:'👍'};
 add('background');await advance(5000);assert.notEqual(ctx._msgs.at(-1).content,'background');
 doc.hidden=false;doc.emit('visibilitychange');await advance(0);assert.equal(ctx._msgs.at(-1).content,'background');
 assert.equal(ctx._msgs[1].ccReaction,'👍');
 add('你好|||今天怎么样|||吃饭了吗');await emit({id:rows.length});
 assert.equal(ctx._msgs.at(-1).content,'你好');
 await advance(1999);assert.equal(ctx._msgs.at(-1).content,'你好');
 await advance(1);assert.equal(ctx._msgs.at(-1).content,'今天怎么样');
 await advance(2000);assert.equal(ctx._msgs.at(-1).content,'吃饭了吗');
 const literal='写成 `|||`\n```text\na|||b\n```';
 add(literal);await emit({id:rows.length});assert.equal(ctx._msgs.at(-1).content,literal);
 assert.equal(sent.length,5);
 const n=ctx._msgs.length;for(let i=0;i<202;i++)add('new'+i);
 win.emit('online');await advance(0);assert.equal(ctx._msgs.length,n+202);
 assert(!JSON.stringify([...db,...data]).includes('dummy'));
 fail=true;await say('unknown');await ctx.sendMsg();await advance(16000);
 assert.equal(sent.length,6);assert.match(log.at(-1),/未确认/);
 assert(ctx._msgs.some(v=>v.ccState==='unknown'));
 console.log('PASS: triple bars, code literals, reaction set/clear/reconnect, SSE, visibility, cancel, syntax, pairing, desktop checks, timer, focus, edits, withdrawal, quotes, split, interrupt, both photo inputs, upload error, manual flush, recovery, pagination, key isolation, no blind retry');
}
run().catch(e=>{console.error(e);process.exitCode=1});

// Solo-only navigation: legacy data survives backup but cannot become a chat.
async function solo(){
 const preserved=[{id:'group_old',name:'Old'},{id:'from_desktop',name:'Imported'}];
 const configs=[{id:'cc',provider:'cc',nickname:'CC'},{id:'api',provider:'openai',nickname:'Other'},{id:'group_old'},{id:'from_desktop'},{id:'other_group',provider:'group'},{id:'arch',archived:true}];
 const m=vm.createContext({dbGetAll:async key=>key==='groups'?preserved:configs,ibChannel:{view(){throw Error('legacy conversation opened')}}});
 new vm.Script(segment('let _cfgs=[],_archived=[],_legacyGroupIds','function provLabel')+segment('async function openConv(cfg,thread){','async function loadThreads')+';globalThis.solo={loadCfgs,openConv,_legacyGroupCfg,_legacyGroupId,configs:()=>_cfgs.map(c=>c.id),arch:()=>_archived.map(c=>c.id)}').runInContext(m);
 const s=m.solo;await s.loadCfgs();
 assert.equal(JSON.stringify(s.configs()),'["cc","api"]');assert.equal(JSON.stringify(s.arch()),'["arch"]');
 for(const c of configs.slice(2,5)){assert(s._legacyGroupCfg(c));await s.openConv(c)}
 assert(s._legacyGroupId('group_unknown'));await s.openConv({id:'pseudo',_group:{}});assert.equal(preserved.length,2);
 assert(!html.includes('id="sheet-group"'));assert(!html.includes('id="sec-chat-grp"'));assert(!html.includes("t:'群聊'"));assert(!html.includes('function genReplyGroup('));assert(!html.includes('function openGroupEdit('));
 assert.match(html,/if\(currentPage==='chat'&&_sec.chat==='grp'\)_sec.chat='list'/);
 assert.match(html,/const SYNC_STORES=\[[^\]]*'groups'/);
 console.log('PASS: solo chat, imported legacy identities, old navigation, no group editor or dispatch, backup compatibility');
}
solo().catch(e=>{console.error(e);process.exitCode=1});
