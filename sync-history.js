'use strict';
/* Bounded local technical state. No independent history publication. */
(function(){
  const S=AESTSYNC, KEY='atlas_sync_errors_v2', LIMIT=20;
  const labels={storage:'Armazenamento local',network:'Ligação ou API Google',validation:'Validação de dados',concurrent:'Alteração concorrente',generic:'Falha de sincronização'};
  AtlasSyncStorage.discardObsoleteHistory(localStorage);
  function readErrors(){
    try{const rows=JSON.parse(localStorage.getItem(KEY)||'[]');return Array.isArray(rows)?rows:[]}catch(e){return []}
  }
  function clean(row){
    if(!row||!Object.hasOwn(labels,row.code)||typeof row.at!=='string'||!Number.isFinite(Date.parse(row.at))||
      typeof row.device!=='string'||!/^ATL-[A-Z0-9]{1,20}$/.test(row.device))return null;
    return {at:row.at,device:row.device,code:row.code};
  }
  function errorCode(status){
    if(/armazenamento|quota|guardar.*local/i.test(status))return 'storage';
    if(/valid|refer.ncia/i.test(status))return 'validation';
    if(/mudou|alterad|concorr/i.test(status))return 'concurrent';
    if(/api|rede|network|liga|google|drive/i.test(status))return 'network';
    return 'generic';
  }
  function latest(rows){
    const unique=new Map();
    for(const raw of rows){const row=clean(raw);if(row)unique.set(JSON.stringify(row),row)}
    return [...unique.values()].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).slice(0,LIMIT);
  }
  S.remoteTechnicalErrors=function(){
    const id=db.settings.spreadsheetId||'';
    const remote=Array.isArray(S.lastRemoteErrors)?S.lastRemoteErrors:[];
    return latest([...remote,...readErrors().filter(x=>x?.sheetId===id)]);
  };
  const oldTrack=S.track.bind(S);
  S.track=function(action){
    if(/^(Sincronização confirmada|Aplicação iniciada)$/.test(action))return;
    if(/^Alterações locais:/.test(action)){
      try{const log=JSON.parse(localStorage.getItem('atlas_sync_audit')||'[]');if(log[0]?.action===action)return}catch(e){}
    }
    oldTrack(action);
  };
  const oldStatus=S.setStatus.bind(S);
  let lastProblem='';
  S.setStatus=function(status){
    oldStatus(status);
    if(/^Sincronizado/i.test(status)){lastProblem='';return}
    const conflict=/^Conflito:/i.test(status);
    const failed=/^Por sincronizar/i.test(status);
    if(!conflict&&!failed)return;
    const code=failed?errorCode(status):'conflict';
    const signature=(db.settings.spreadsheetId||'')+'|'+code+'|'+status;
    if(signature===lastProblem)return;
    lastProblem=signature;
    if(conflict){S.track('Conflitos detetados');return}
    S.track('Erro de sincronização: '+labels[code]);
    try{
      const row={at:new Date().toISOString(),device:S.deviceId(),code,sheetId:db.settings.spreadsheetId||''};
      const previous=readErrors().filter(x=>clean(x)&&typeof x.sheetId==='string');
      localStorage.setItem(KEY,JSON.stringify([row,...previous].slice(0,LIMIT)));
    }catch(e){}
  };
  const priorSettings=settingsPage;
  settingsPage=function(){
    const rows=readErrors().map(clean).filter(Boolean).slice(0,LIMIT);
    return priorSettings()+'<section class="panel"><h2>Últimos erros técnicos ('+rows.length+'/'+LIMIT+')</h2>'+
      '<p class="hint">Apenas erros recentes neste navegador. O estado técnico é refletido na folha Atlas_Config quando há uma publicação efetiva dos dados. Não são enviados ficheiros de histórico.</p>'+
      (rows.length?'<table><thead><tr><th>Data</th><th>Erro</th><th>Dispositivo</th></tr></thead><tbody>'+
        rows.map(x=>'<tr><td>'+esc(new Date(x.at).toLocaleString('pt-PT'))+'</td><td>'+esc(labels[x.code])+'</td><td>'+esc(x.device)+'</td></tr>').join('')+'</tbody></table>':'<p class="hint">Sem erros registados.</p>')+'</section>';
  };
})();
