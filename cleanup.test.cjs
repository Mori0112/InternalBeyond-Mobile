'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(__dirname+'/index.html','utf8');
const line = name => {
  const m=html.match(new RegExp('^(?:async )?function '+name+'\\([^\\n]+','m'));
  assert(m,name); return m[0];
};
const block=(start,end)=>{const i=html.indexOf(start),j=html.indexOf(end,i);assert(i>=0&&j>i,start);return html.slice(i,j)};
let count=0;
for (const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
  if (/type="(?:application\/json|text\/plain)"/.test(m[0].slice(0,m[0].indexOf('>')+1))) continue;
  new vm.Script(m[1]); count++;
}
assert(count>50);
for (const id of ['page-map','page-beyond','score-wgt','ibfc-ta']) assert(!html.includes('id="'+id+'"'),id);
for (const id of ['pf-feed','pfc-ta','pfc-send','bx-friend-feed','sb-spaceapp','ib-relay-start','page-memory','page-api','page-blog','page-letters']) assert(html.includes('id="'+id+'"'),id);
assert(!/window\.(?:IBMap|IBSerenade|_ibTrc)\s*=/.test(html));
assert(!/IBPlay\.add\(\{id:'(?:map|traces|serenade)'/.test(html));
assert(html.includes('src="server-sync.js"'));
for (const store of ['feed','apiSettings','chatMessages','memories','autoMemory','about']) {
  for (const key of ['IB_STORES','SYNC_STORES']) assert(html.match(new RegExp('const '+key+'=\\[(.*?)\\]'))[1].includes("'"+store+"'"),store);
}
let writes=0;
const db=new Map([['apiSettings',new Map([['map_trips_f', {id:'map_trips_f',trips:[{id:'old',title:'旧游记',note:'旧正文'}]}]])],['feed',new Map()]]);
const ctx=vm.createContext({
  dbGet:async (s,k)=>structuredClone(db.get(s)?.get(k)),
  dbGetAll:async s=>[...db.get(s).values()].map(x=>structuredClone(x)),
  dbPut:async(s,x)=>{writes++;db.get(s).set(x.id,structuredClone(x))},
  bxRerenderFeeds:()=>{}, esc:x=>String(x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'),
  _lkCardHtml:()=> 'normal external card',
  _wsMaskM:c=>({c,put:x=>x})
});
vm.runInContext([
  ...['_ibRetiredAttr','_ibRetiredCard','_ibRetiredRoute','_ibRetiredOp','_ibRetiredLabel','_ibRetiredScore','_ibRetiredScoreHist','_ibRetiredMapHtml','_ibRetiredLinkHtml','_ibRetiredTrip','_ibfMaster','_ibfAutoOnce','ibAutoTick'].map(line),
  block('async function ibfAll(){','var _bxReplyTo='),
  block('async function execWsOpM(cfg,op){','  if(op.type===\'tell\')')+'throw new Error("unexpected non-retired dispatch");}'
].join('\n'),ctx);
(async()=>{
  const run=x=>vm.runInContext(x,ctx);
  for (const p of ['map','beyond','score','serenade','traces']) assert.equal(run('_ibRetiredRoute('+JSON.stringify(p)+')'),'profile');
  assert.equal(run("_ibRetiredRoute('chat')"),'chat');
  for (const op of ['trip','trip_note','traces','beyond_view','beyond_inbox','score']) assert.equal((await run('execWsOpM({}, {type:'+JSON.stringify(op)+'})')).ok,false);
  assert.equal(await run('_ibfMaster()'),false);
  assert.equal(await run('_ibfAutoOnce()'),false);
  assert.equal(await run('ibAutoTick()'),false);
  assert.equal(writes,0);
  const p=await run("ibfInsertPost({type:'user'},'Space 仍可发布','all',null,null)");
  assert.equal(p.text,'Space 仍可发布');
  await run('ibfInsertComment('+JSON.stringify(p.id)+",{type:'user'},'评论',{name:'TA'})");
  assert.equal((await run('ibfAll()'))[0].comments[0].text,'评论');
  assert.equal(run("ibfVisibleTo({vis:'only',visTo:['friend']},'friend')"),true);
  assert.equal(run("ibfVisibleTo({vis:'only',visTo:['friend']},'other')"),false);
  assert.equal((await run("_ibRetiredTrip('f','old')")).note,'旧正文');
  assert.equal(await run("_ibRetiredTrip('f','missing')"),null);
  assert.equal(writes,2);
  const old={snd:{raw:{title:'旧曲',letter:'旧寄语'}},content:'前<ws_score/>后'};
  ctx.old=old;
  assert.equal(run('_ibRetiredScoreHist(old.content,old)'),'前[旧版琴谱：旧曲；旧寄语]后');
  assert.equal(old.content,'前<ws_score/>后');
  assert.equal(run("_ibRetiredLinkHtml({url:'https://example.com'})"),'normal external card');
  assert.match(run("_ibRetiredLinkHtml({url:'https://example.com/#map=13&ibmap=trip:f:old',site:'Map',title:'游记'})"),/data-t="old"/);
  assert.match(run("_ibRetiredMapHtml({mapRun:{note:{title:'旧游记',ex:'旧正文',fid:'f',id:'old'}}})"),/旧正文/);
  assert.match(run("_ibRetiredCard('<script>','<img>')"),/&lt;script&gt;/);
  console.log('PASS: '+count+' inline scripts; retired routes and dispatch; Space posts/comments/visibility; read-only legacy cards and trip; storage schema and CC entry');
})().catch(e=>{console.error(e);process.exitCode=1});
