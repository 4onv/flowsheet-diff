import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import app from './diff.js';
const {compare}=app;
const read=f=>readFileSync(new URL(f,import.meta.url),'utf8').trim().replaceAll('\r','');
const left=read('base.json'),right=read('revision.json');
const unit=(name,inlet)=>({name,type:'Stream',inlet});
const sheet=(...process)=>JSON.stringify({process});
const change=fn=>{const x=JSON.parse(left);fn(x);return compare(left,JSON.stringify(x))};

test('synthetic revision isolates a change in the compressor and a rewire despite insertion',()=>{
  const r=compare(left,right);
  assert.deepEqual(r.changes.map(c=>c.kind),['Setting','Connection','Added','Model','Model']);
  const [pressure,inlet]=r.changes;
  assert.equal(pressure.before.value,20);
  assert.equal(pressure.after.value,25);
  assert.equal(inlet.before.pointer,'/process/2/inlet');
  assert.equal(inlet.after.pointer,'/process/3/inlet');
  assert.deepEqual(r.impact[0],{name:'K1',before:['E1'],after:['V1','E1']});
});
test('independent pressure, efficiency, flow, temperature and composition edits are visible',()=>{
  for(const fn of [x=>x.process[1].properties.outletPressure=25,
    x=>x.process[1].properties.isentropicEfficiency=.8,
    x=>x.process[0].properties.flowRate[0]=200000,x=>x.fluid.pressure=8,
    x=>x.fluid.temperature=330,x=>x.fluid.components.propane=.2,
    x=>x.process[2].properties.outletTemperature=280]){
    assert.equal(change(fn).changes.length,1);
  }
});
test('rename is removal plus addition and leaves a visible dangling inlet',()=>{
  const r=change(x=>x.process[1].name='K2');
  assert.deepEqual(r.changes.map(c=>c.kind),['Removed','Added']);
  assert.equal(r.warnings.before.length,0);
  assert.equal(r.warnings.after[0].ref,'K1.outlet');
});
test('order of retained units is distinct from value changes',()=>{
  const r=change(x=>x.process.reverse());
  assert.equal(r.changes.length,1);
  assert.equal(r.changes[0].kind,'Order');
  assert.equal(change(x=>x.process.unshift(unit('First'))).changes.length,1);
});
test('ignore object key order, whitespace, BOM and equivalent decimals',()=>{
  const a='{"process":[],"x":[{"y":1,"z":12.3}]}';
  const b='\uFEFF { "x": [ { "z": 123e-1, "y":1.0 } ], "process":[] }';
  assert.equal(compare(a,b).hasChanges,false);
});
test('unit and value tuples stay together without assuming conversions',()=>{
  const r=change(x=>x.process[0].properties.flowRate=[100,'t/hr']);
  assert.deepEqual(r.changes[0].after.value,[100,'t/hr']);
  assert.deepEqual(r.changes[0].before.value,[100000,'kg/hr']);
});
test('repeated keys including escapes, duplicate equipment and numeric loss fail closed',()=>{
  for(const raw of ['{"process":[],"p\\u0072ocess":[]}',sheet(unit('x'),unit('x')),
    '{"process":[],"a":{"b":0,"b":1}}','{"process":[],"x":9007199254740993}',
    '{"process":[],"x":1e-500}','{"process":[],"x":1.00000000000000001}'])
    assert.throws(()=>compare(left,raw),/Revision/);
});
test('type edits, null versus absent, JSON Pointer escapes and unusual keys',()=>{
  const r=change(x=>{x.process[1].type='Pump';x['a/b~c']=null});
  assert.equal(r.changes[0].kind,'Type');
  assert.equal(r.changes[1].before,null);
  assert.deepEqual(r.changes[1].after,{pointer:'/a~1b~0c',value:null});
  const odd=compare(sheet(),'{"process":[],"__proto__":{"x":1},"constructor":false}');
  assert.equal(odd.changes.length,2);
  assert.equal({}.x,undefined);
});
test('cycles and repeated links stop and never include the selected equipment itself',()=>{
  const r=compare(sheet(),sheet(unit('A','C'),unit('B',['A','A']),unit('C','B.port')));
  assert.deepEqual(r.impact[0].after,['B','C']);
});
test('ambiguous dotted names and unsupported references prevent guessed links',()=>{
  const f=sheet(unit('A'),unit('A.B'),unit('C','A.B.out'),unit('D',{source:'A'}));
  const r=compare(sheet(),f);
  assert.deepEqual(r.warnings.after.map(x=>x.reason),['Ambiguous inlet','Unsupported inlet format']);
  assert.deepEqual(r.impact[0].after,[]);
});
test('reject wrong root, bad names, oversized data and excessive nesting',()=>{
  for(const x of ['null','{','[]','{"state":{}}',sheet(unit(' ')),sheet({name:'A'}),
    ' '.repeat(500001),'['.repeat(33)+']'.repeat(33),sheet(...Array.from({length:501},(_,i)=>unit(String(i))))])
    assert.throws(()=>compare(x,left),/Base/);
});
test('CLI review, check and input-error exits',()=>{
  const run=(...args)=>spawnSync(process.execPath,['diff.js',...args],{encoding:'utf8'});
  assert.equal(run('base.json','revision.json').status,0);
  assert.equal(run('base.json','base.json','--check').status,0);
  const r=run('--check','--json','base.json','revision.json');
  assert.equal(r.status,1);
  assert.deepEqual(JSON.parse(r.stdout),compare(left,right));
  for(const args of [[],['base.json','diff.js'],['base.json','revision.json','--oops']]){
    const result=run(...args);assert.equal(result.status,2);assert.equal(result.stdout,'');
  }
});
test('the offline demo matches the CLI inputs',()=>{
  for(const f of [left,right])assert.ok(read('index.html').includes(f));
});
