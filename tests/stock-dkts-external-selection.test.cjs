'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const source=fs.readFileSync(path.join(__dirname,'../scripts/prove-stock-dkts-external.cjs'),'utf8');
const start=source.indexOf('function selected(dir,phase){'),end=source.indexOf('\nconst exe=',start);
assert(start>=0&&end>start);
const raw=Buffer.from('synthetic ZIP witness for exact selector unit test'),sha=b=>createHash('sha256').update(b).digest('hex'),SHA=sha(raw),ID='com.dkts.keithley-4200',dir=path.resolve('synthetic-stock-app-local-profile'),parent=path.join(dir,'plugin-installed',ID),original=path.join(parent,SHA+'.dkplugin'),revisions=path.join(parent,'.revisions'),revision=path.join(revisions,SHA+'.dkplugin'),selector=path.join(parent,'.next-start');
function fixture({selected=false}={}){
 const nodes=new Map(),logs=[];
 const directory=(p,link=false)=>nodes.set(p,{kind:'directory',link});
 const file=(p,bytes,link=false)=>nodes.set(p,{kind:'file',bytes,link});
 const get=p=>{if(!nodes.has(p))throw Object.assign(Error('not found'),{code:'ENOENT'});return nodes.get(p);};
 [dir,path.join(dir,'plugin-installed'),parent].forEach(p=>directory(p));file(original,raw);
 if(selected){directory(revisions);file(revision,raw);file(selector,Buffer.from(SHA));}
 const mock={
  lstatSync(p){const n=get(p);return {isSymbolicLink:()=>!!n.link,isFile:()=>n.kind==='file',isDirectory:()=>n.kind==='directory',size:n.bytes?.length||0};},
  realpathSync:{native:p=>get(p).redirect||p},
  readFileSync(p,encoding){const n=get(p);assert.equal(n.kind,'file');return encoding?n.bytes.toString(encoding):n.bytes;},
  readdirSync(p){get(p);return [...nodes.keys()].filter(x=>path.dirname(x)===p).map(x=>path.basename(x));}
 };
 const verify=vm.runInNewContext(source.slice(start,end)+'; selected',{fs:mock,path,assert,sha,SHA,ID,BYTES:raw.length,process,console:{log:s=>logs.push(s)}});
 return {run:(phase='after-install')=>verify(dir,phase),nodes,logs,file,directory};
}
test('native New plan has one original ZIP with no selector, survives normal restart witness',()=>{
 const f=fixture();f.run();f.run('after-close');f.run('after-restart');
 assert.deepEqual(f.logs,['STOCK_DKTS_SELECTION=after-install:original','STOCK_DKTS_SELECTION=after-close:original','STOCK_DKTS_SELECTION=after-restart:original']);
 const bad=fixture();bad.file(path.join(parent,'a'.repeat(64)+'.dkplugin'),raw);
 assert.throws(()=>bad.run(),/original ZIP differs/);
});
test('existing selector must be exact and address actual immutable revision, never fall back to original',()=>{
 const f=fixture({selected:true});f.run('after-restart');assert.deepEqual(f.logs,['STOCK_DKTS_SELECTION=after-restart:revision']);
 f.nodes.delete(revision);assert.throws(()=>f.run(),/not found/);
 const wrong=fixture({selected:true});wrong.file(selector,Buffer.from('a'.repeat(64)));assert.throws(()=>wrong.run(),/selector differs/);
 const padded=fixture({selected:true});padded.file(selector,Buffer.from(SHA+'\n'));assert.throws(()=>padded.run(),/selector size differs/);
});
test('reject nonordinary or aliased directory/selector/ZIP and changed archive bytes',()=>{
 for(const target of [dir,parent,selector,revision]){
  const f=fixture({selected:true});f.nodes.get(target).link=true;assert.throws(()=>f.run(),/ordinary/);
 }
 const alias=fixture();alias.nodes.get(parent).redirect=path.join(dir,'different');assert.throws(()=>alias.run(),/path changed/);
 const broken=fixture();broken.nodes.get(original).bytes=Buffer.alloc(raw.length,1);assert.throws(()=>broken.run());
 const wrongLength=fixture();wrongLength.file(original,Buffer.alloc(raw.length+1));assert.throws(()=>wrongLength.run());
 assert.throws(()=>fixture().run('random phase'),/Unknown stock selection proof phase/);
});
