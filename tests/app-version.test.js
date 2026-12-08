'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {parseManifest,createPolicy,createMonitor,attemptUpdate}=require('../app-version.js');
const manifest=(version,mode='recommended',minimumVersion=1)=>({version,mode,minimumVersion});
test('deployed manifest agrees with the installed HTML release',()=>{
  const root=path.join(__dirname,'..');
  const raw=JSON.parse(fs.readFileSync(path.join(root,'version.json'),'utf8'));
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  assert.ok(parseManifest(raw));
  assert.equal(Number(html.match(/<meta name="aestimatio-version" content="(\d+)">/)[1]),raw.version);
  assert.equal(Number(html.match(/id="sidebarAppVersion"[^>]*>Versão (\d+)<\/div>/)[1]),raw.version);
  assert.match(html,/<script src="app-version\.js\?v=\d+"><\/script>/);
});
test('recommended release reappears after 60 minutes and can be postponed again',()=>{
  let t=1000;
  const p=createPolicy(1,{now:()=>t});
  assert.equal(p.accept(manifest(1)),true);
  assert.equal(p.state().available,false);
  assert.equal(p.dismiss(),false);
  p.accept(manifest(2));assert.equal(p.state().visible,true);
  assert.equal(p.state().mandatory,false);assert.equal(p.dismiss(),true);
  t+=60*60*1000-1;
  p.accept(manifest(2));assert.equal(p.state().visible,false);
  t++;assert.equal(p.state().visible,true);
  assert.equal(p.dismiss(),true);assert.equal(p.state().visible,false);
  t+=60*60*1000;assert.equal(p.state().visible,true);
});
test('a different release immediately supersedes an active postponement',()=>{
  const p=createPolicy(1,{now:()=>1000});
  p.accept(manifest(2));p.dismiss();
  assert.equal(p.state().visible,false);
  p.accept(manifest(3));assert.equal(p.state().visible,true);
  p.dismiss();p.accept(manifest(3,'mandatory'));
  assert.equal(p.state().visible,true);assert.equal(p.dismiss(),false);
});
test('known recommendation becomes visible again even when manifest fetch fails',async()=>{
  let t=1000;
  const p=createPolicy(1,{now:()=>t});p.accept(manifest(2));p.dismiss();
  const monitor=createMonitor({policy:p,request:()=>Promise.reject(Error('offline'))});
  t+=60*60*1000;
  assert.equal(await monitor.check(),false);
  assert.equal(p.state().visible,true);
});
test('mandatory release cannot be dismissed or downgraded by stale responses',()=>{
  const p=createPolicy(1);p.accept(manifest(2));p.dismiss();
  p.accept(manifest(2,'mandatory'));assert.equal(p.state().mandatory,true);
  assert.equal(p.state().visible,true);assert.equal(p.dismiss(),false);
  assert.equal(p.accept(manifest(1)),false);
  p.accept(manifest(3));assert.equal(p.state().mandatory,true);
  assert.equal(p.state().latest,3);
  const supported=createPolicy(2);supported.accept(manifest(3,'recommended',2));
  assert.equal(supported.state().mandatory,false);
  const obsolete=createPolicy(1);obsolete.accept(manifest(3,'recommended',2));
  assert.equal(obsolete.state().mandatory,true);
});
test('invalid manifests never trigger an update',()=>{
  const p=createPolicy(1);
  for(const x of [null,{},manifest('2'),manifest(2,'other'),manifest(2,'recommended',3),manifest(0)])assert.equal(p.accept(x),false);
  assert.equal(p.state().available,false);
});
test('monitor coalesces checks and network failures never erase a mandatory state',async()=>{
  const p=createPolicy(1);let calls=0,resolve,fail=false;
  const monitor=createMonitor({policy:p,request:()=>{calls++;if(fail)throw Error('offline');return new Promise(r=>{resolve=r})}});
  const a=monitor.check(),b=monitor.check();assert.equal(a,b);
  await Promise.resolve();resolve(manifest(2,'mandatory'));
  assert.equal(await a,true);assert.equal(calls,1);
  fail=true;assert.equal(await monitor.check(),false);assert.equal(p.state().mandatory,true);
});
test('update waits for pending operations and unsaved form edits without saving or reloading',()=>{
  let busy=true,draft=false,saves=0,reloads=0;
  const opts={available:()=>true,busy:()=>busy,draft:()=>draft,saved:()=>false,save:()=>{saves++;return true},reload:()=>reloads++};
  assert.equal(attemptUpdate(opts),'pending');busy=false;draft=true;
  assert.equal(attemptUpdate(opts),'pending');assert.equal(saves,0);assert.equal(reloads,0);
});
test('update refuses storage errors and verifies actual persistence after saving',()=>{
  let persisted=false,succeed=false,reported=true,reloads=0;
  const opts={available:()=>true,busy:()=>false,draft:()=>false,saved:()=>persisted,
    save:()=>{persisted=succeed;return reported},reload:()=>reloads++};
  assert.equal(attemptUpdate(opts),'storage');assert.equal(reloads,0);
  reported=false;assert.equal(attemptUpdate(opts),'storage');
  reported=true;succeed=true;assert.equal(attemptUpdate(opts),'reloading');assert.equal(reloads,1);
});
test('already persisted data reloads without creating any backup or rewriting data',()=>{
  let reloads=0;
  const opts={available:()=>true,busy:()=>false,draft:()=>false,saved:()=>true,
    save:()=>{throw Error('unexpected save')},reload:()=>reloads++};
  assert.equal(attemptUpdate(opts),'reloading');assert.equal(reloads,1);
  assert.equal(attemptUpdate({...opts,available:()=>false}),'unavailable');
});
