'use strict';
/* Reuse assessment definitions without copying any student or revision data. */
const AESTCLONE=(()=>{
  const defaults=['Tratamento de Fontes','Compreensão Histórica','Comunicação em História'];
  function domainNames(data,classId){
    const configured=(data.domainConfigs||[]).filter(d=>d.classId===classId);
    if(configured.length)return configured;
    const ids=new Set(data.assessments.filter(a=>a.classId===classId&&a.type!=='Trabalho').map(a=>a.id));
    const legacy=[...new Set(data.questions.filter(q=>ids.has(q.assessmentId)).map(q=>q.domain).filter(Boolean))];
    return (!legacy.length||legacy.every(d=>defaults.includes(d))?defaults:legacy).map(name=>({name}));
  }
  function domainFor(data,source,destination,q){
    if(!q.domain)return null;
    const name=domainNames(data,source).find(d=>d.id===q.domain||d.name===q.domain)?.name||q.domain;
    if(!name||!domainNames(data,destination).some(d=>d.name===name))return null;
    return name;
  }
  function validDate(date){
    if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
    const d=new Date(date+'T00:00:00Z');
    return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===date;
  }
  function inside(date,p){return validDate(date)&&(!p.start||date>=p.start)&&(!p.end||date<=p.end)}
  function periodsFor(data,c){return data.periods.filter(p=>p.regimeId===c.regimeId).sort((a,b)=>a.order-b.order)}
  function destinationOptions(data,sourceId){
    const source=data.assessments.find(a=>a.id===sourceId);
    if(!source)throw Error('Avaliação de origem não encontrada.');
    const qs=data.questions.filter(q=>q.assessmentId===sourceId),origin=data.periods.find(p=>p.id===source.periodId);
    return data.classes.map(c=>{
      const periods=periodsFor(data,c);
      const preferred=periods.find(p=>p.id===source.periodId&&inside(source.date,p))||periods.find(p=>(p.start||p.end)&&inside(source.date,p))||periods.find(p=>p.order===origin?.order)||periods[0];
      const missing=source.type==='Trabalho'?[]:[...new Set(qs.filter(q=>!domainFor(data,source.classId,c.id,q)).map(q=>domainNames(data,source.classId).find(d=>d.id&&d.id===q.domain)?.name||q.domain||'Sem domínio'))];
      return {classId:c.id,periods,periodId:preferred?.id||'',date:preferred&&inside(source.date,preferred)?source.date:'',missing};
    });
  }
  function build(data,sourceId,destinations,newId){
    const source=data.assessments.find(a=>a.id===sourceId);
    if(!source)throw Error('Avaliação de origem não encontrada.');
    if(!Array.isArray(destinations)||!destinations.length)throw Error('Seleciona pelo menos uma turma.');
    const seen=new Set(),options=destinationOptions(data,sourceId);
    for(const d of destinations){
      const c=data.classes.find(c=>c.id===d.classId),opt=options.find(o=>o.classId===d.classId);
      if(!c||seen.has(d.classId))throw Error('Turma de destino inválida ou repetida.');
      seen.add(d.classId);
      const p=opt.periods.find(p=>p.id===d.periodId);
      if(!p)throw Error('Seleciona um período válido para '+c.name+'.');
      if(!inside(d.date,p))throw Error('Indica uma data válida dentro do período de '+c.name+'.');
      if(opt.missing.length)throw Error('Domínios em falta em '+c.name+': '+opt.missing.join(', ')+'. Configura-os antes de clonar.');
    }
    const assessments=[],questions=[];
    const qs=data.questions.filter(q=>q.assessmentId===sourceId).sort((a,b)=>a.order-b.order);
    // Whitelist definition fields; never carry grade, note, completion or sync metadata.
    for(const d of destinations){
      const id=newId();
      assessments.push({id,classId:d.classId,periodId:d.periodId,name:source.name,type:source.type,date:d.date,weight:source.weight,docId:source.docId||''});
      for(const q of qs){
        const copy={id:newId(),assessmentId:id,name:q.name,max:q.max,order:q.order};
        if(source.type==='Trabalho'){if(q.criterionWeight!==undefined)copy.criterionWeight=q.criterionWeight;}
        else{
          copy.domain=domainFor(data,source.classId,d.classId,q);
          if(Array.isArray(q.criteria))copy.criteria=q.criteria.map(c=>({id:newId(),name:c.name,weight:c.weight}));
        }
        questions.push(copy);
      }
    }
    return {assessments,questions};
  }
  return {build,destinationOptions};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=AESTCLONE;

// Browser integration. Save through the normal revision and sync flow only once.
function openCloneAssessment(sourceId){
  const source=by('assessments',sourceId);
  if(!source){toast('Avaliação não encontrada.',true);return;}
  const options=AESTCLONE.destinationOptions(db,sourceId);
  const rows=options.map((o,i)=>{
    const c=by('classes',o.classId),year=by('schoolYears',c.schoolYearId);
    const reason=!o.periods.length?'Sem períodos configurados':o.missing.length?'Domínios em falta: '+o.missing.join(', '):'';
    return '<div class="panel" style="padding:12px;margin-bottom:8px" data-clone-row="'+i+'">'+
      '<label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="cloneClass" value="'+i+'" style="width:auto" '+(reason?'disabled':'')+'><strong>'+esc(c.name)+'</strong><span class="hint">'+esc(year?.name||'')+(c.id===source.classId?' · turma de origem':'')+'</span></label>'+
      (reason?'<p class="hint">'+esc(reason)+'</p>':'<div class="formgrid" style="margin-top:8px"><div class="field"><label for="clonePeriod'+i+'">Período / semestre</label><select id="clonePeriod'+i+'" name="clonePeriod'+i+'" disabled required>'+o.periods.map(p=>'<option value="'+esc(p.id)+'" '+(p.id===o.periodId?'selected':'')+'>'+esc(p.name)+'</option>').join('')+'</select></div><div class="field"><label for="cloneDate'+i+'">Data</label><input id="cloneDate'+i+'" name="cloneDate'+i+'" type="date" value="'+esc(o.date)+'" disabled required></div></div>')+'</div>';
  }).join('');
  openModal('Clonar avaliação','<div class="note"><strong>'+esc(source.name)+'</strong> · '+esc(by('classes',source.classId)?.name||'')+' · '+questions(sourceId).length+' perguntas / critérios</div><h3>Turmas de destino</h3>'+rows+
    '<p class="hint">As cópias são independentes, sem classificações ou anotações. Os domínios e os respetivos pesos continuam a ser os da turma de destino. Se existir um Google Doc, mantém-se a ligação ao mesmo documento.</p>',f=>{
      const selected=f.getAll('cloneClass').map(i=>({classId:options[Number(i)]?.classId,periodId:f.get('clonePeriod'+i),date:f.get('cloneDate'+i)}));
      const added=AESTCLONE.build(db,sourceId,selected,uid);
      const previous=db;
      db=JSON.parse(JSON.stringify(db));
      db.assessments.push(...added.assessments);db.questions.push(...added.questions);
      if(save()===false){db=previous;return false;}
      closeModal();render();toast(added.assessments.length===1?'Avaliação clonada.':'Avaliação clonada para '+added.assessments.length+' turmas.');
      return false; // Modal's default submit must not save a second time.
    });
  const body=E('modalBody'),button=E('modalSave');
  const update=()=>{
    let count=0;
    for(const row of body.querySelectorAll('[data-clone-row]')){
      const checked=row.querySelector('input[type="checkbox"]').checked;
      if(checked)count++;
      row.querySelectorAll('select,input[type="date"]').forEach(el=>{el.disabled=!checked;});
    }
    button.textContent=count===1?'Clonar para 1 turma':'Clonar para '+count+' turmas';
    button.disabled=!count;
  };
  body.querySelectorAll('input[type="checkbox"]').forEach(el=>el.addEventListener('change',update));
  update();
}
