'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {build,destinationOptions}=require('../assessment-clone.js');
const ids=()=>{let n=0;return ()=> 'new-'+(++n)};
function fixture(){
  return {
    classes:[{id:'g',name:'10.º G',regimeId:'r1'},{id:'h',name:'10.º H',regimeId:'r2'},{id:'z',name:'11.º Z',regimeId:'r2'},{id:'np',name:'Sem períodos',regimeId:'r3'}],
    periods:[{id:'p1',regimeId:'r1',order:1,start:'2026-09-01',end:'2027-01-31'},{id:'p2',regimeId:'r2',order:1,start:'2026-09-01',end:'2027-01-31'},{id:'p3',regimeId:'r2',order:2,start:'2027-02-01',end:'2027-06-30'}],
    domainConfigs:[{id:'dg',classId:'g',name:'História',weight:100},{id:'dh',classId:'h',name:'História',weight:60},{id:'dh2',classId:'h',name:'Outro',weight:40},{id:'dz',classId:'z',name:'Outro',weight:100}],
    assessments:[{id:'a',classId:'g',periodId:'p1',name:'Teste Roma',type:'Teste',date:'2026-12-16',weight:2,docId:'doc',_revision:'a-rev',status:'completed',notes:'private'}],
    questions:[{id:'q2',assessmentId:'a',name:'2. Explica',domain:'dg',max:100,order:2,criteria:[{id:'c1',name:'Rigor',weight:6,_revision:'c-rev'},{id:'c2',name:'Clareza',weight:4}],_revision:'q-rev'},{id:'q1',assessmentId:'a',name:'1.1. Identifica',domain:'História',max:100,order:1}],
    grades:[{id:'mark',assessmentId:'a',studentId:'s',questionId:'q2',score:83,note:'private',criterionScores:{c1:52,c2:31}}],
    students:[{id:'s',classId:'g'}],stars:[{id:'star'}],deletions:[{id:'del'}]
  };
}
const dest=(classId='h',periodId='p2',date='2027-01-14')=>({classId,periodId,date});
test('clones multiple destinations including origin with independent identifiers and no private data',()=>{
  const data=fixture(),before=JSON.stringify(data);
  const added=build(data,'a',[dest(),dest('g','p1')],ids());
  assert.equal(added.assessments.length,2);
  assert.equal(added.questions.length,4);
  assert.deepEqual(added.assessments[0],{id:'new-1',classId:'h',periodId:'p2',name:'Teste Roma',type:'Teste',date:'2027-01-14',weight:2,docId:'doc'});
  assert.deepEqual(added.questions.slice(0,2).map(q=>q.name),['1.1. Identifica','2. Explica']);
  assert.deepEqual(added.questions[1].criteria.map(c=>[c.name,c.weight]),[['Rigor',6],['Clareza',4]]);
  const allIds=[...added.assessments,...added.questions,...added.questions.flatMap(q=>q.criteria||[])].map(x=>x.id);
  assert.equal(new Set(allIds).size,allIds.length);
  for(const a of added.assessments){const qs=added.questions.filter(q=>q.assessmentId===a.id);assert.equal(qs.reduce((n,q)=>n+q.max,0),200);assert.ok(qs.every(q=>q.domain==='História'));}
  assert.deepEqual(Object.keys(added).sort(),['assessments','questions']);
  added.questions[1].criteria[0].name='Alterado';
  assert.equal(added.questions[3].criteria[0].name,'Rigor');
  assert.equal(JSON.stringify(data),before);
  assert.doesNotMatch(JSON.stringify(added),/private|_revision|completed|criterionScores/);
});
test('rejects empty or repeated destinations, missing source, wrong period and invalid or out-of-period dates',()=>{
  const data=fixture(),before=JSON.stringify(data);
  for(const selection of [[],[dest(),dest()],[dest('absent')],[dest('h','p1')],[dest('h','p2','2027-02-02')],[dest('h','p2','2027-02-30')],[dest('h','p2','')],[dest(),dest('z')]]){
    assert.throws(()=>build(data,'a',selection,()=>assert.fail('Validation must precede ID allocation')));
  }
  assert.throws(()=>build(data,'missing',[dest()],ids()));
  assert.equal(JSON.stringify(data),before);
});
test('destination options respect regime, period and domains without changing existing configuration',()=>{
  const data=fixture(),before=JSON.stringify(data);
  const opts=destinationOptions(data,'a');
  assert.deepEqual(opts.find(o=>o.classId==='h').periods.map(p=>p.id),['p2','p3']);
  assert.equal(opts.find(o=>o.classId==='h').periodId,'p2');
  assert.deepEqual(opts.find(o=>o.classId==='z').missing,['História']);
  assert.deepEqual(opts.find(o=>o.classId==='np').periods,[]);
  assert.equal(JSON.stringify(data),before);
});
test('work criteria weights are copied and do not require domains',()=>{
  const data=fixture();data.assessments[0].type='Trabalho';data.questions=[{id:'w',assessmentId:'a',name:'Apresentação',max:200,order:1,criterionWeight:200}];
  const result=build(data,'a',[dest('z')],ids());
  assert.deepEqual(result.questions,[{id:'new-2',assessmentId:'new-1',name:'Apresentação',max:200,order:1,criterionWeight:200}]);
});
test('unconfigured destinations use the app defaults and may not acquire missing domains silently',()=>{
  const data=fixture();data.domainConfigs=[];data.questions.forEach(q=>q.domain='Compreensão Histórica');
  assert.equal(build(data,'a',[dest()],ids()).questions[0].domain,'Compreensão Histórica');
  data.questions[0].domain=undefined;
  assert.throws(()=>build(data,'a',[dest()],ids()),/Domínios em falta/);
});
test('modal submission commits once through normal save, or restores original db on storage failure',()=>{
  const vm=require('node:vm');
  const fs=require('node:fs');
  const script=fs.readFileSync(require.resolve('../assessment-clone.js'),'utf8');
  for(const success of [false,true]){
    const data=fixture();let submit,saves=0,closes=0,renders=0;
    const context={db:data,uid:ids(),esc:String,by:(kind,id)=>data[kind]?.find(x=>x.id===id),questions:id=>data.questions.filter(q=>q.assessmentId===id),
      openModal:(title,html,callback)=>{assert.equal(title,'Clonar avaliação');assert.match(html,/Turmas de destino/);submit=callback;},
      E:id=>id==='modalBody'?{querySelectorAll:()=>[]}:{},
      save:()=>{saves++;return success},closeModal:()=>closes++,render:()=>renders++,toast:()=>{}};
    vm.createContext(context);vm.runInContext(script,context);context.openCloneAssessment('a');
    const f={getAll:()=>['1'],get:key=>key==='clonePeriod1'?'p2':'2027-01-14'};
    assert.equal(submit(f),false);assert.equal(saves,1);
    assert.equal(context.db.assessments.length,success?2:1);
    assert.equal(context.db.grades.length,1);
    assert.equal(data.assessments.length,1);
    assert.equal(closes,success?1:0);assert.equal(renders,success?1:0);
  }
});
