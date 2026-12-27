'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../src'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const grant='g'.repeat(32),sourceKey='a'.repeat(64);

function fixture({url='http://tauri.localhost/src/index.html',name='测量.csv',text='',cancel=false,fail=false,legacy=false}={}){
  const calls=[],statuses=[],sessions=new Set(),bytes=Buffer.from(text);
  let counter=0,legacyPicks=0,projectOpens=0,firstPreview='';
  const invoke=async (nameCommand,args)=>{
    calls.push({command:nameCommand,request:args?.request});
    const req=args?.request;
    if(nameCommand==='data_pick_files'){
      assert.equal(req,undefined);
      if(fail)throw Error('native picker failure');
      return cancel?[]:[{grant,sourceKey,name,size:bytes.length}];
    }
    if(nameCommand==='data_read_open'){
      assert.deepEqual(Object.keys(req),['grant']);assert.equal(req.grant,grant);
      const token=String(++counter).padStart(32,'0');sessions.add(token);
      return {token,name,size:bytes.length,maxChunkBytes:512*1024};
    }
    if(nameCommand==='data_read_chunk'){
      assert.deepEqual(Object.keys(req),['token','offset','length']);
      assert.ok(sessions.has(req.token));assert.ok(req.length<=512*1024);
      const part=bytes.subarray(req.offset,req.offset+req.length);
      return {size:bytes.length,base64:part.toString('base64'),eof:req.offset+part.length===bytes.length};
    }
    if(nameCommand==='data_read_close')return sessions.delete(req.token);
    if(nameCommand==='data_release_pick'){assert.equal(req.grant,grant);return true;}
    throw Error('Unexpected native command: '+nameCommand);
  };
  const window={__TAURI__:{core:{invoke}},location:new URL(url),DKDSPlugins:{}};
  if(legacy)window.electronAPI={openDataFiles:async()=>{legacyPicks++;return [];}};
  const document={querySelector:()=>null};
  const context=vm.createContext({window,document,console,atob,TextDecoder,TextEncoder,AbortController,DOMException,Uint8Array,ArrayBuffer,structuredClone});
  const run=p=>vm.runInContext(read(p),context,{filename:p});
  for(const p of ['core/project/format.js','project-importers/compatibility-gateway.js','core/host/tauri-data-host.js','core/host/io-runtime.js'])run(p);
  context.module={exports:{}};
  run('app/modules/import-stream-runtime.js');
  const stream=context.module.exports;
  context.module={exports:{}};
  run('app/modules/import-host-files.js');
  const hostFiles=context.module.exports;
  const state={importDraft:{files:[],activePath:null,targets:[],scope:null}};
  const nodes=new Map();
  function $(id){
    if(id==='#importFileList'||id==='#importTargetOptions')return null;
    if(!nodes.has(id))nodes.set(id,{classList:{toggle(){}}});
    return nodes.get(id);
  }
  const provider={
    id:'fixture-parser',name:'Fixture',
    defaultOptions:()=>({encoding:'auto'}),
    inspect:({text})=>{firstPreview=text;return {headers:['电压','电流'],rowCount:text.split('\n').length-1};},
    createStreamParser(){
      let count=0,tail='';
      return {pushLines(lines){count+=lines.length;tail=lines.at(-1)||tail;},finish:meta=>({count,tail,meta})};
    }
  };
  const foundation={chooseImportProvider:()=>provider, providerForImportItem:()=>provider,
    importActiveItem:()=>null, importScope:()=>null,setStatus:value=>statuses.push(value)};
  // Load the real, scoped modules exactly as the bundled renderer does. An
  // unexpected dependency must fail here, not as a later destructuring error.
  const loadScoped=file=>{
    context.module={exports:{}};
    vm.runInContext('(function(module,exports){\n'+read(file)+'\n})(module,module.exports);',context,{filename:file});
    return context.module.exports;
  };
  const modules={
    './context':{$,state},'./import-stream-runtime':stream,'./import-host-files':hostFiles,'./foundation':foundation,
    './import-directory-runtime':loadScoped('app/modules/import-directory-runtime.js'),
    './import-target-projection':loadScoped('app/modules/import-target-projection.js')
  };
  context.require=name=>{
    assert.ok(Object.hasOwn(modules,name),'Unmapped production workbench dependency: '+name);
    return modules[name];
  };
  context.module={exports:{}};
  run('app/modules/import-workbench.js');
  const app=context.module.exports.configure({projects:{openProjectPayload(){projectOpens++;}}});
  return {app,stream,state,window,provider,calls,statuses,sessions,bytes,
    projectOpens:()=>projectOpens,legacyPicks:()=>legacyPicks,preview:()=>firstPreview};
}

test('the real workbench selects through Tauri, previews decoded bytes, and reopens to stream the full data',async()=>{
  const rowCount=94000;
  const f=fixture({text:'电压,电流\r\n'+'1,0.00001\r\n'.repeat(rowCount-1)+'9,0.3\r\n',legacy:true});
  assert.equal(await f.app.openFilesAuto({keepWorkbench:true}),true);
  const [item]=f.state.importDraft.files;
  assert.equal(f.legacyPicks(),0);
  assert.equal(item.path,'tauri-data://'+sourceKey+'/%E6%B5%8B%E9%87%8F.csv');
  assert.equal(item.size,f.bytes.length);
  assert.equal(item.detectedEncoding,'utf-8');
  assert.equal(item.previewOnly,true);
  assert.equal(item.previewBytes,384*1024);
  assert.ok(f.preview().startsWith('电压,电流\r\n'));
  assert.equal(f.sessions.size,0);
  const result=await f.stream.parseItem({item,provider:f.provider,signal:new AbortController().signal,
    readFull:()=>{throw Error('Must use the existing streaming branch');}});
  assert.equal(result.count,rowCount+1);
  assert.equal(result.tail,'9,0.3');
  assert.equal(result.meta.bytesRead,f.bytes.length);
  assert.equal(result.meta.truncated,false);
  assert.equal(f.sessions.size,0);
  assert.equal(f.calls.filter(c=>c.command==='data_read_open').length,2);
  assert.equal(f.calls.filter(c=>c.command==='data_read_close').length,2);
  assert.ok(f.calls.every(c=>!Object.hasOwn(c.request||{},'path')));
  assert.ok(!JSON.stringify(f.state.importDraft.files).includes(grant));
  assert.equal(await f.window.DKDSIO.releaseSelectedDataFile(item.path),true);
  const n=f.calls.length;
  await assert.rejects(f.window.DKDSIO.readDataText({path:item.path}),/重新选择/);
  assert.equal(f.calls.length,n);
});

test('unpicked renderer paths and non-app origins cannot create native file opens; no Electron alias is installed',async()=>{
  const active=fixture();
  assert.equal(active.window.electronAPI,undefined);
  await assert.rejects(active.window.DKDSIO.readDataText({path:'C:/synthetic/other.csv'}),/重新选择/);
  await assert.rejects(active.window.DKDSTauriDataHost.readDataChunk({token:'x'.repeat(32),offset:0,length:512*1024+1}),/范围/);
  assert.deepEqual(active.calls,[]);
  for(const url of ['http://localhost/src/index.html','https://tauri.localhost.invalid/src/index.html','https://tauri.localhost/elsewhere/index.html']){
    const f=fixture({url,legacy:true});
    assert.equal(f.window.DKDSTauriDataHost,undefined);
    assert.equal(await f.app.openFilesAuto({keepWorkbench:true}),false);
    assert.equal(f.legacyPicks(),1);
    assert.deepEqual(f.calls,[]);
  }
});

test('native chooser cancellation and native errors do not fall back to the browser',async()=>{
  for(const mode of [{cancel:true},{fail:true}]){
    const f=fixture({...mode,legacy:true});
    assert.equal(await f.app.openFilesAuto({keepWorkbench:true}),false);
    assert.equal(f.state.importDraft.fileDialogOpen,false);
    assert.equal(f.legacyPicks(),0);
    assert.deepEqual(f.calls,[{command:'data_pick_files',request:undefined}]);
    assert.equal(f.statuses.length,mode.fail?1:0);
  }
});

test('a selected legacy JSON project does not acquire Tauri project authority via data import',async()=>{
  const f=fixture({name:'archive.json',text:JSON.stringify({
    format:'dk-data-studio-project',schemaVersion:3,dataModel:{schema:2,artifacts:[]},plugins:{},host:{}
  })});
  assert.equal(await f.app.openFilesAuto({keepWorkbench:true}),true);
  assert.equal(f.projectOpens(),0);
  assert.equal(f.state.importDraft.files.length,0);
  assert.match(f.statuses[0],/打开 DKDS 工程/);
  assert.equal(f.calls.at(-1).command,'data_release_pick');
  assert.equal(f.sessions.size,0);
});
