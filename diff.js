'use strict';
const FlowsheetDiff=(()=>{
  const limit=500000;
  const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  const escape=s=>s.replaceAll('~','~0').replaceAll('/','~1');
  const links=['inlet','inlets'];
  // Compare decimal spellings without rounding through binary64 first.
  function decimal(token){
    const [mantissa,e='0']=token.toLowerCase().split('e');
    const [whole,fraction='']=mantissa.replace('-','').split('.');
    const digits=(whole+fraction).replace(/^0+/,'');
    if(!digits)return '0';
    const stripped=digits.replace(/0+$/,'');
    return (token.startsWith('-')?'-':'')+stripped+'e'+(Number(e)-fraction.length+digits.length-stripped.length);
  }
  function parse(text,side){
    const fail=message=>{throw Error(side+' — '+message)};
    if(typeof text!=='string'||new TextEncoder().encode(text).length>limit)fail('Use a JSON file up to 500 kB.');
    const raw=text.replace(/^\uFEFF/,'');
    let data;
    try{data=JSON.parse(raw)}catch{fail('Invalid JSON. Check quotes, commas and brackets.')}
    // JSON.parse alone loses repeated keys and can collapse distinct numeric revisions.
    const stack=[];
    for(const m of raw.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]|-?\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?/g)){
      const t=m[0];
      if(t==='{'||t==='['){
        stack.push(new Set());
        if(stack.length>32)fail('Maximum nesting depth is 32.');
      }else if(t==='}'||t===']')stack.pop();
      else if(t.startsWith('"')){
        let i=m.index+t.length;
        while(i<raw.length&&/\s/.test(raw[i]))i++;
        if(raw[i]===':'){
          const key=JSON.parse(t),level=stack.at(-1);
          if(key.length>180)fail('Keys may contain at most 180 characters.');
          if(level.has(key))fail('Duplicate JSON key '+JSON.stringify(key)+'.');
          level.add(key);
        }
      }else{
        const n=Number(t);
        if(t.length>100||!Number.isFinite(n)||decimal(t)!==decimal(String(n)))
          fail('A number cannot round-trip as JSON. Reduce precision or use a string.');
      }
    }
    if(!object(data)||!Array.isArray(data.process)||data.process.length>500)
      fail('Expected a top-level process array of at most 500 units.');
    const units=new Map();
    data.process.forEach((u,index)=>{
      if(!object(u)||typeof u.name!=='string'||!u.name.trim()||u.name!==u.name.trim()||
          u.name.length>100||/[\u0000-\u001f\u007f]/.test(u.name)||typeof u.type!=='string'||!u.type.trim())
        fail('Check name and type at /process/'+index+'. Names must be trimmed and at most 100 characters.');
      if(units.has(u.name))fail('Duplicate equipment name '+JSON.stringify(u.name)+'.');
      units.set(u.name,{unit:u,path:'/process/'+index});
    });
    return {data,units};
  }
  function graph(units){
    const edges=new Map([...units.keys()].map(name=>[name,new Set()]));
    const warnings=[];
    for(const [name,{unit}] of units)for(const key of links){
      if(!Object.hasOwn(unit,key))continue;
      const refs=Array.isArray(unit[key])?unit[key]:[unit[key]];
      for(const ref of refs){
        if(typeof ref!=='string'||ref.length>220){
          warnings.push({name,key,reason:'Unsupported inlet format'});continue;
        }
        const matches=[];
        if(units.has(ref))matches.push(ref);
        for(let i=ref.indexOf('.');i>=0;i=ref.indexOf('.',i+1)){
          const candidate=ref.slice(0,i);
          if(units.has(candidate)&&i<ref.length-1)matches.push(candidate);
        }
        if(matches.length===1)edges.get(matches[0]).add(name);
        else warnings.push({name,key,ref,reason:matches.length?'Ambiguous inlet':'Unresolved inlet'});
      }
    }
    return {edges,warnings};
  }
  function downstream(edges,start){
    const queue=[start],seen=new Set(queue),found=[];
    for(const source of queue)for(const next of edges.get(source)||[]){
      if(seen.has(next))continue;
      seen.add(next);queue.push(next);found.push(next);
    }
    return found;
  }
  function equal(a,b){
    if(a===b)return true;
    if(Array.isArray(a)&&Array.isArray(b))return a.length===b.length&&a.every((x,i)=>equal(x,b[i]));
    return object(a)&&object(b)&&Object.keys(a).length===Object.keys(b).length&&
      Object.keys(a).every(k=>Object.hasOwn(b,k)&&equal(a[k],b[k]));
  }
  function compare(left,right){
    const a=parse(left,'Base'),b=parse(right,'Revision');
    const ga=graph(a.units),gb=graph(b.units);
    const changes=[],impact=new Map();
    function add(kind,name,path,x,y,oldPath,newPath){
      if(changes.length>=2500)throw Error('More than 2,500 differences. Split the review into smaller revisions.');
      const side=(value,pointer)=>value===undefined?null:{pointer,value};
      changes.push({kind,name,path,before:side(x,oldPath),after:side(y,newPath)});
      if(name!==null&&!impact.has(name))impact.set(name,{name,
        before:downstream(ga.edges,name),after:downstream(gb.edges,name)});
    }
    function walk(name,x,y,pa,pb,path=''){
      const keys=[...new Set([...Object.keys(x),...Object.keys(y)])].sort();
      for(const key of keys){
        if(name===null&&!path&&key==='process')continue;
        const before=Object.hasOwn(x,key)?x[key]:undefined;
        const after=Object.hasOwn(y,key)?y[key]:undefined;
        const suffix='/'+escape(key),field=path+suffix;
        if(object(before)&&object(after))walk(name,before,after,pa+suffix,pb+suffix,field);
        else if(!equal(before,after)){
          const kind=name===null?'Model':links.includes(field.slice(1))?'Connection':field==='/type'?'Type':'Setting';
          add(kind,name,field,before,after,pa+suffix,pb+suffix);
        }
      }
    }
    for(const [name,old] of a.units){
      const next=b.units.get(name);
      if(!next)add('Removed',name,'',old.unit,undefined,old.path,null);
      else walk(name,old.unit,next.unit,old.path,next.path);
    }
    for(const [name,next] of b.units)if(!a.units.has(name))
      add('Added',name,'',undefined,next.unit,null,next.path);
    walk(null,a.data,b.data,'','');
    const first=[...a.units.keys()].filter(x=>b.units.has(x));
    const last=[...b.units.keys()].filter(x=>a.units.has(x));
    if(!equal(first,last))add('Order',null,'/process',first,last,'/process','/process');
    return {schemaVersion:1,hasChanges:changes.length>0,baseCount:a.units.size,revisionCount:b.units.size,
      changes,impact:[...impact.values()],warnings:{before:ga.warnings,after:gb.warnings}};
  }
  function summary(r){
    const out=[r.changes.length+' changes. '+r.baseCount+' → '+r.revisionCount+' units.'];
    for(const c of r.changes){
      const show=s=>s?JSON.stringify(s.value):'(absent)';
      out.push([c.kind,c.name===null?'model':JSON.stringify(c.name),JSON.stringify(c.path),
        show(c.before),'→',show(c.after)].join(' '));
    }
    for(const key of ['before','after'])for(const warning of r.warnings[key])out.push(key+' warning '+JSON.stringify(warning));
    return out.join('\n');
  }
  return {compare,summary,limit};
})();
if(typeof module!=='undefined'&&module.exports){
  module.exports=FlowsheetDiff;
  if(require.main===module){
    try{
      const fs=require('node:fs'),args=process.argv.slice(2);
      const files=args.filter(x=>!x.startsWith('--'));
      if(files.length!==2||args.some(x=>x.startsWith('--')&&!['--check','--json'].includes(x)))
        throw Error('Usage: node diff.js BASE.json REVISION.json [--json] [--check]');
      const read=file=>{
        const stat=fs.statSync(file);
        if(!stat.isFile()||stat.size>FlowsheetDiff.limit)throw Error('Use regular files up to 500 kB.');
        return new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file));
      };
      const r=FlowsheetDiff.compare(...files.map(read));
      process.stdout.write((args.includes('--json')?JSON.stringify(r,null,2):FlowsheetDiff.summary(r))+'\n');
      if(args.includes('--check')&&r.hasChanges)process.exitCode=1;
    }catch(e){console.error(e.message);process.exitCode=2}
  }
}
