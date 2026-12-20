'use strict';
// Synthetic historical envelope and a reference produced by the *shipping
// Electron disk APIs*, not by an approximation of the project schema.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const F=require('../src/core/project/format'),G=require('../src/project-importers/compatibility-gateway');
const {ProjectFileSafety}=require('../desktop/project-file-safety');
G.register(F);
const rows=65536,pulseRows=256,stamp='2026-01-02T03:04:05.000Z';
const sourceName='历史采集-样品.json',targetName='迁移-回放.dkds.json';
const external='org.dkds.fixture.nativetop';
const legacySource='C:/不需要存在的原路径/旧测量.csv';
const pulseSource='C:/不需要存在的原路径/脉冲.csv';
function build(){
  const points=Array.from({length:rows},(_,i)=>({
    v:(i<rows/2?i:rows-i)/1024,
    i:i===49157?2.5e-6:(i%23-11)*1e-9,
    index:i,sourceLine:17+i*2
  }));
  const pulse=['t,i,v',...Array.from({length:pulseRows},(_,i)=>[i/1000,(i%7-3)*1e-9,i%16<8?0.25:-0.25].join(','))].join('\n');
  return {format:F.FORMAT,schemaVersion:2,version:'3.26.0',datasets:[{name:'旧测量.csv',path:legacySource,vg:.25,points,importedAt:stamp}],
    peaks:[{id:'fixture-peak',datasetPath:legacySource,v:1,i:1e-9}],scanVisibility:[[legacySource,{forward:true,reverse:true}]],
    pulseAnalysis:{segmentationMode:'legacy',files:[{name:'脉冲.csv',path:pulseSource,text:pulse,importedAt:stamp,settings:{segmentationMode:'legacy'}}]},
    plugins:{[external]:{qa:{value:17}},'vendor.not-installed':{state:{label:'未安装插件的配置',levels:[0,-.25,.5]}}}};
}
function digest(buffer){return require('node:crypto').createHash('sha256').update(buffer).digest('hex');}
function safety(root){return new ProjectFileSafety({recoveryRoot:path.join(root,'electron-recovery'),parseBytes:bytes=>F.parseProjectBytes(bytes)});}
function read(file){return F.parseProjectBytes(fs.readFileSync(file));}
function prepare(root){
  fs.mkdirSync(root,{recursive:true});
  const old=path.join(root,sourceName),reference=path.join(root,'electron-reference.dkds.json');
  const utf16=Buffer.concat([Buffer.from([255,254]),Buffer.from(JSON.stringify(build()),'utf16le')]);
  fs.writeFileSync(old,utf16);
  fs.writeFileSync(path.join(root,'source.sha256'),digest(utf16));
  const parsed=read(old);
  assert.equal(parsed.encoding,'utf-16le');
  const fileSafety=safety(root);
  fileSafety.registerOpen(old);
  fileSafety.safeWrite(reference,F.serializeProject(parsed.project));
  const ref=read(reference).project;
  assert.equal(ref.schemaVersion,3);
  assert.equal(ref.dataModel.artifacts.find(x=>x.semanticType==='science.transport.iv').rowCount,rows);
  assert.equal(ref.dataModel.artifacts.find(x=>x.semanticType==='science.pulse.trace').rowCount,pulseRows);
  return ref;
}
function checkedValues(row){
  const picked={id:row.id,semanticType:row.semanticType,rowCount:row.rowCount,vg:row.metadata?.vg,columns:row.columns.map(({key,values})=>({key,values}))};
  return picked;
}
function compare(root){
  const old=path.join(root,sourceName),reference=path.join(root,'electron-reference.dkds.json');
  const target=path.join(root,targetName);
  assert.equal(digest(fs.readFileSync(old)),fs.readFileSync(path.join(root,'source.sha256'),'utf8'),'original UTF-16 inputs changed');
  const source=read(reference).project,converted=read(target).project;
  const raw=JSON.parse(fs.readFileSync(target,'utf8'));
  assert.equal(raw.schemaVersion,3);
  assert(!Object.hasOwn(raw,'datasets'),'migrated project must not retain historical shadow datasets');
  for(const row of source.dataModel.artifacts){
    const restored=converted.dataModel.artifacts.find(x=>x.id===row.id);
    assert(restored,`original artifact disappeared: ${row.id}`);
    assert.deepEqual(checkedValues(restored),checkedValues(row),`raw values moved for ${row.id}`);
  }
  const pulse=converted.plugins['builtin.pulse-analysis']?.workspace;
  const pulseId=source.plugins['builtin.pulse-analysis'].workspace.files[0].artifactId;
  const legacyPulse=pulse.files.find(file=>file.artifactId===pulseId);
  assert(legacyPulse,'historical pulse file lost its canonical artifact link');
  assert.equal(legacyPulse.settings.segmentationMode,'equal-count');
  assert.deepEqual(converted.plugins[external],source.plugins[external]);
  assert.deepEqual(converted.plugins['vendor.not-installed'],source.plugins['vendor.not-installed']);
  const replay=converted.dataModel.artifacts.find(x=>x.id==='qa-acquisition-replay');
  assert(replay,'missing emulator result');
  assert.deepEqual(replay.y,[41]);
  assert.deepEqual(replay.lineage.parents,[source.dataModel.artifacts.find(x=>x.semanticType==='science.transport.iv').id]);
  const returned=path.join(root,'electron-reopened.dkds.json');
  const fileSafety=safety(root);
  fileSafety.registerOpen(target);
  fileSafety.safeWrite(returned,F.serializeProject(converted));
  assert.deepEqual(read(returned).project,converted);
  console.log('Native project compatibility: old UTF-16 JSON and 65,536 I-V rows + 256 pulse rows preserved; ZIP settings + 1 simulated result survive Save As, reopen and Electron disk roundtrip.');
}
module.exports={prepare,compare};
if(require.main===module){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dkds-electron-reference-'));
  try{prepare(root);console.log('Electron project reference accepted the synthetic historical UTF-16 project and saved both original raw tables.');}
  finally{fs.rmSync(root,{recursive:true,force:true});}
}
