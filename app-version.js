'use strict';
/* Release policy is served by the same static deployment as the application.
   The policy is independent of Google Drive and never writes an audit event. */
(function(root){
  const validVersion=n=>Number.isSafeInteger(n)&&n>0;
  function parseManifest(raw){
    if(!raw||!validVersion(raw.version)||!validVersion(raw.minimumVersion)||
      raw.minimumVersion>raw.version||!['recommended','mandatory'].includes(raw.mode))return null;
    return {version:raw.version,minimumVersion:raw.mode==='mandatory'?raw.version:raw.minimumVersion,mode:raw.mode};
  }
  const SNOOZE_MS=60*60*1000;
  function createPolicy(current,{now=Date.now}={}){
    if(!validVersion(current))throw Error('Invalid installed release');
    let latest=current,minimum=current,dismissed=0,dismissedUntil=0;
    return {
      accept(raw){
        const m=parseManifest(raw);
        if(!m||m.version<latest)return false;
        latest=m.version;minimum=Math.max(minimum,m.minimumVersion);
        return true;
      },
      state(){return {current,latest,mandatory:current<minimum,available:latest>current,
        visible:latest>current&&(current<minimum||dismissed!==latest||now()>=dismissedUntil)}},
      dismiss(){if(current<minimum||latest<=current)return false;dismissed=latest;dismissedUntil=now()+SNOOZE_MS;return true}
    };
  }
  function createMonitor({policy,request,onChange=()=>{}}){
    let inFlight=null;
    return {check(){
      if(inFlight)return inFlight;
      inFlight=Promise.resolve().then(request).then(raw=>{
        const accepted=policy.accept(raw);
        if(accepted)onChange(policy.state());
        return accepted;
      }).catch(()=>false).finally(()=>{inFlight=null});
      return inFlight;
    }};
  }
  /* Explicit user request only. Never reload if an edit or operation is pending,
     or if the actual in-memory database cannot be verified in persistent storage. */
  function attemptUpdate({available,busy,draft,saved,save,reload}){
    if(!available())return 'unavailable';
    if(busy()||draft())return 'pending';
    try{
      if(!saved()&&(!save()||!saved()))return 'storage';
      if(busy()||draft()||!saved())return 'pending';
    }catch(e){return 'storage'}
    reload();return 'reloading';
  }
  const api={parseManifest,createPolicy,createMonitor,attemptUpdate};
  if(typeof module==='object'&&module.exports){module.exports=api;return}
  root.AestimatioVersion=api;
  if(typeof document==='undefined')return;
  const current=Number(document.querySelector('meta[name="aestimatio-version"]')?.content);
  if(!validVersion(current))return;
  const policy=createPolicy(current);
  let pendingOperations=0;
  let reloading=false;
  const app=E('app'),mainModal=E('modal');
  const panel=document.createElement('section');
  panel.id='appVersionBanner';panel.hidden=true;
  panel.setAttribute('role','status');
  panel.style.cssText='position:fixed;right:12px;top:12px;z-index:10000;max-width:min(420px,calc(100vw - 24px));padding:16px;background:#fff;border:1px solid #9aacc8;border-radius:12px;box-shadow:0 6px 24px #12213d33;color:#1b2941';
  const lock=document.createElement('dialog');
  lock.id='appVersionLock';
  lock.style.cssText='width:min(460px,calc(100vw - 32px));padding:24px;border:1px solid #9aacc8;border-radius:14px;color:#1b2941';
  lock.setAttribute('aria-labelledby','appVersionLockTitle');
  lock.innerHTML='<h2 id="appVersionLockTitle">Atualização obrigatória</h2><p id="appVersionLockInfo"></p><p id="appVersionLockError" role="status"></p><div class="flex"><button type="button" class="btn primary" data-update>Guardar e atualizar</button><button type="button" class="btn" data-export>Exportar JSON</button></div>';
  panel.innerHTML='<strong id="appVersionBannerTitle"></strong><p id="appVersionBannerInfo"></p><p id="appVersionBannerError"></p><div class="flex"><button type="button" class="btn primary" data-update>Atualizar agora</button><button type="button" class="btn" data-later>Mais tarde (1 hora)</button><button type="button" class="btn" data-export>Exportar JSON</button></div>';
  document.body.append(panel,lock);
  lock.addEventListener('cancel',e=>e.preventDefault());
  function settingsDraft(){
    return ['cfgMethod','cfgMax','cfgBonus','cfgClient','cfgSheet'].some(id=>{
      const el=E(id);if(!el)return false;
      if(el.tagName==='SELECT'){
        const original=Array.from(el.options).find(o=>o.defaultSelected)||el.options[0];
        return original&&el.value!==original.value;
      }
      return el.value!==el.defaultValue;
    });
  }
  function editing(){
    return Boolean(mainModal?.open||settingsDraft()||
      document.activeElement?.matches?.('input:not([type=button]):not([type=submit]),textarea,select,[contenteditable="true"]'));
  }
  function busy(){return Boolean(pendingOperations||AESTSYNC.busy||AESTSYNC.suspendRevision||/^A autenticar/i.test(AESTSYNC.state))}
  function saved(){
    try{return !localSaveError&&localStorage.getItem(STORE)===JSON.stringify(db)}catch(e){return false}
  }
  function setText(id,value){const el=E(id);if(el&&el.textContent!==value)el.textContent=value}
  function reconcile(){
    const s=policy.state();
    if(!s.visible||reloading){panel.hidden=true;return}
    const pending=busy()||editing();
    panel.hidden=lock.open;
    setText('appVersionBannerTitle',s.mandatory?'Atualização obrigatória':'Nova versão recomendada');
    setText('appVersionBannerInfo','Versão '+s.latest+' disponível. '+(s.mandatory&&pending?'Termina e guarda a edição/operação em curso. A versão antiga será bloqueada.':'Atualiza sem perder os dados guardados.'));
    panel.querySelector('[data-later]').hidden=s.mandatory;
    if(s.mandatory&&!pending&&!lock.open){
      panel.hidden=true;
      setText('appVersionLockInfo','A versão '+s.latest+' é necessária para continuar. Os dados locais serão verificados antes de atualizar.');
      // A native modal makes the rest of the document inert, including keyboard navigation.
      lock.showModal();
    }
  }
  function update(){
    // Commit a classification input's normal change/blur handler before checking storage.
    if(document.activeElement?.matches?.('input,textarea,select,[contenteditable="true"]'))document.activeElement.blur();
    const result=attemptUpdate({
      available:()=>policy.state().available,busy,draft:editing,saved,save:()=>save()!==false,
      reload:()=>{
        reloading=true;
        const url=new URL(location.href);
        url.searchParams.set('aestimatio_version',String(policy.state().latest));
        url.searchParams.set('aestimatio_reload',String(Date.now()));
        location.replace(url.href);
      }
    });
    const msg=result==='pending'?'Termina e guarda a edição ou aguarda a conclusão da operação.':
      result==='storage'?'Não foi possível confirmar os dados guardados. Exporta JSON e tenta novamente. A página não será recarregada.':'';
    setText('appVersionBannerError',msg);setText('appVersionLockError',msg);
    reconcile();
  }
  for(const node of [panel,lock]){
    node.querySelector('[data-update]').addEventListener('click',update);
    node.querySelector('[data-export]').addEventListener('click',()=>exportJSON());
  }
  panel.querySelector('[data-later]').addEventListener('click',()=>{policy.dismiss();reconcile()});
  // A mandatory release stops new synchronization/resolution work immediately;
  // an already running operation may finish before the lock appears.
  for(const method of ['sync','resolveSelected','showResolver']){
    const original=AESTSYNC[method].bind(AESTSYNC);
    AESTSYNC[method]=function(...args){
      if(policy.state().mandatory)return Promise.resolve(false);
      return original(...args);
    };
  }
  const previousImport=importJSON;
  importJSON=async function(...args){
    if(policy.state().mandatory){reconcile();return false}
    pendingOperations++;try{return await previousImport(...args)}finally{pendingOperations--;reconcile()}
  };
  const previousDiscover=discoverDatabase;
  discoverDatabase=async function(...args){
    pendingOperations++;try{return await previousDiscover(...args)}finally{pendingOperations--;reconcile()}
  };
  const monitor=createMonitor({policy,request:async()=>{
    const url=new URL('version.json',location.href);
    const response=await fetch(url.href,{cache:'no-store',credentials:'same-origin'});
    if(!response.ok)throw Error('Version check failed');
    return response.json();
  },onChange:reconcile});
  const oldSettings=settingsPage;
  settingsPage=function(){
    return oldSettings()+'<section class="panel"><h2>Versão da aplicação</h2><p>Versão instalada: <strong>'+current+'</strong></p><button class="btn" type="button" onclick="AestimatioVersion.checkNow()">Verificar atualização</button><p id="appVersionCheckResult" role="status" class="hint"></p></section>';
  };
  root.AestimatioVersion.checkNow=async function(){
    const ok=await monitor.check();
    const s=policy.state();
    setText('appVersionCheckResult',!ok?'Não foi possível verificar a versão.':s.available?'Existe uma atualização disponível.':'Estás a utilizar a versão atual.');
    reconcile();
  };
  window.addEventListener('beforeunload',event=>{
    if(!reloading&&(!saved()||editing()||busy())){event.preventDefault();event.returnValue=''}
  });
  // Re-evaluate the known release locally even if the manifest request fails.
  const check=()=>{if(!document.hidden){reconcile();monitor.check()}};
  window.addEventListener('focus',check);
  document.addEventListener('visibilitychange',check);
  document.addEventListener('focusout',()=>{if(policy.state().mandatory)setTimeout(reconcile,0)});
  mainModal?.addEventListener('close',reconcile);
  setInterval(check,60000);
  setInterval(()=>{if(policy.state().mandatory&&!lock.open)reconcile()},500);
  monitor.check();
  if(view==='settings')render();
})(typeof globalThis!=='undefined'?globalThis:this);
