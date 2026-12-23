'use strict';
// Release packaging only. Development, SDK export, plugin resources and the
// generated runtime remain intact. The manifest is the proof of composition.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const WINDOWS_LOCALES=Object.freeze(['en-US','en-GB','zh-CN','zh-TW']);
const WINDOWS_PROOF_ONLY=['desktop/main-modules/main-hot-product-adapter.js'];
const D3_EXCLUSIONS=Object.freeze(["!node_modules/d3/src/**/*","!node_modules/d3/dist/d3.js","!node_modules/d3/dist/*.map","!node_modules/d3-*/src/**/*","!node_modules/d3-*/dist/**/*","!node_modules/d3-*/locale/**/*"]);
function redundantD3(file){
  const rel=normalize(file);
  return /^node_modules\/d3\/(?:src\/|dist\/d3\.js$|dist\/[^/]+\.map$)/.test(rel)
    || /^node_modules\/d3-[^/]+\/(?:src|dist|locale)\//.test(rel);
}
const COMPOSITIONS=[
  {dir:'src/app',modules:'src/app/modules'},
  {dir:'src/core/ui/composition',modules:'src/core/ui/modules'},
  {dir:'src/core/plugins/kernel',modules:'src/core/plugins/kernel/modules'}
];
const BUILD_ONLY_FILES=[...COMPOSITIONS.map(row=>row.dir+'/composition.json'),'assets/dkds-icon-source.png'];
const EXCLUSIONS=[...COMPOSITIONS.map(row=>'!'+row.modules+'/**/*'),...BUILD_ONLY_FILES.map(file=>'!'+file)];
const normalize=file=>String(file).replaceAll('\\','/');
function excluded(file){
  const rel=normalize(file).replace(/\/+$/,'');
  return BUILD_ONLY_FILES.includes(rel)||COMPOSITIONS.some(row=>rel===row.modules||rel.startsWith(row.modules+'/'));
}
function walk(dir){
  const rows=[];
  function visit(current){
    for(const item of fs.readdirSync(current,{withFileTypes:true})){
      const file=path.join(current,item.name);
      if(item.isDirectory())visit(file);
      else if(item.isFile())rows.push({path:normalize(path.relative(dir,file)),size:fs.statSync(file).size});
    }
  }
  visit(dir);return rows;
}
function validate(){
  const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
  assert.deepEqual([...pkg.build.win.electronLanguages].sort(),[...WINDOWS_LOCALES].sort(),'Windows production locales must retain both supported language families and English fallback.');
  for(const pattern of [...EXCLUSIONS,...D3_EXCLUSIONS,...WINDOWS_PROOF_ONLY.map(file=>'!'+file)])assert(pkg.build.files.includes(pattern),'Missing Windows package exclusion: '+pattern);
  const {buildCompositionSource}=require('../../scripts/generate-runtime-compositions');
  for(const row of COMPOSITIONS){
    const built=buildCompositionSource(row.dir);
    const declared=new Set((built.manifest.importableModules||[]).map(item=>normalize(item.path)));
    const sources=walk(path.join(root,row.modules));
    assert(sources.length,'Empty composition source tree: '+row.modules);
    for(const file of sources){
      const rel=row.modules+'/'+file.path;
      assert(declared.has(rel),'Refusing to exclude a source not present in the generated runtime: '+rel);
    }
    assert(fs.readFileSync(path.join(root,built.output),'utf8')===built.source,'Generated runtime is stale: '+built.output);
  }
  // Check literal HTML resource paths and direct relative CommonJS imports.
  // Generated bundles use their own internal module resolver; they are not
  // filesystem imports. Dynamic references still require host smoke testing.
  for(const dir of ['src','desktop','services']){
    for(const file of walk(path.join(root,dir))){
      const rel=dir+'/'+file.path;
      if(excluded(rel)||WINDOWS_PROOF_ONLY.includes(rel)||rel.startsWith('src/generated/'))continue;
      if(!/\.(?:html|[cm]?js)$/i.test(rel))continue;
      const source=fs.readFileSync(path.join(root,rel),'utf8');
      if(!rel.endsWith('.html')){
        assert(!/\b(?:require\s*\(\s*|import\s*\(\s*|(?:from|import)\s+)['"]d3(?:-[\w-]+)?(?:\/[^'"]*)?['"]/.test(source),'Production D3 must use the complete browser bundle, not direct npm module imports: '+rel);
      }
      const matches=rel.endsWith('.html')
        ?source.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)
        :source.matchAll(/\brequire\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g);
      for(const match of matches){
        const ref=match[1].split(/[?#]/)[0];
        if(!ref||/^(?:[a-z]+:|\/\/|#)/i.test(ref))continue;
        const target=ref.startsWith('/')?ref.slice(1):path.posix.normalize(path.posix.join(path.posix.dirname(rel),ref));
        assert(!excluded(target)&&!excluded(target+'.js'),'Packaged runtime directly references excluded source: '+rel+' -> '+ref);
      }
    }
  }
  const removed=[...walk(path.join(root,'src')).map(row=>({...row,path:'src/'+row.path})),...walk(path.join(root,'assets')).map(row=>({...row,path:'assets/'+row.path}))].filter(row=>excluded(row.path));
  const bytes=removed.reduce((total,row)=>total+row.size,0);
  console.log('Production payload policy PASS: '+removed.length+' build-only files, '+bytes+' raw bytes excluded from each platform.');
  return {files:removed.length,bytes};
}
const COMMON_REQUIRED=['src/index.html','src/generated/document-reader/reader.js','src/generated/document-reader/LICENSE','src/generated/document-reader/CMap.LICENSE','src/generated/runtime/app.js','src/generated/runtime/ui-infrastructure.js','src/generated/runtime/plugin-kernel.js','src/generated/plugin-index.js','src/generated/sdk-authoring-reference.js','src/generated/dkds-sdk-export.zip','assets/dkds-icon.png','assets/dkds-mark.svg'];
function verifyInventory(rows,platform){
  const mapPath=rel=>platform==='android'?(rel.startsWith('src/')?'assets/dkds/'+rel.slice(4):'assets/dkds/'+rel):rel;
  const names=new Set(rows.map(row=>normalize(row.path)));
  for(const required of COMMON_REQUIRED){
    assert(names.has(mapPath(required)),'Packaged runtime asset missing: '+mapPath(required));
  }
  if(platform==='android'){
    for(const rel of JSON.parse(fs.readFileSync(path.join(root,'mobile/runtime-assets.json'),'utf8')).apkAssets)assert(names.has(rel),'Packaged mobile runtime asset missing: '+rel);
    for(const row of rows){
      const name=normalize(row.path);
      if(!name.startsWith('assets/dkds/'))continue;
      const local=name.slice('assets/dkds/'.length);
      assert(!excluded(local.startsWith('assets/')?local:'src/'+local),'Build-only asset present in APK: '+name);
    }
  }else{
    for(const rel of ['desktop/main.js','sdk/contract.json','sdk/python/dkds_plugin_gen.py','node_modules/d3/dist/d3.min.js'])assert(names.has(rel),'Packaged Windows runtime missing: '+rel);
    for(const row of rows){
      assert(!WINDOWS_PROOF_ONLY.includes(normalize(row.path)),'Hosted proof adapter present in production ASAR: '+row.path);
      assert(!excluded(row.path),'Build-only asset present in ASAR: '+row.path);
      assert(!redundantD3(row.path),'Redundant D3 module asset present in ASAR: '+row.path);
    }
    assert(names.has('node_modules/d3/LICENSE'),'D3 license must remain in the production application.');
    const d3=rows.find(row=>row.path==='node_modules/d3/dist/d3.min.js');
    assert.equal(d3.size,fs.statSync(path.join(root,'node_modules/d3/dist/d3.min.js')).size,'Complete browser D3 bundle must be retained.');
  }
}
function report(label,rows,group){
  const groups={};
  for(const row of rows){const key=group(row.path);const summary=groups[key]??={files:0,bytes:0};summary.files++;summary.bytes+=row.size;}
  console.log(label+': '+JSON.stringify({files:rows.length,bytes:rows.reduce((s,r)=>s+r.size,0),groups,largest:[...rows].sort((a,b)=>b.size-a.size).slice(0,12)},null,2));
}
// ASAR contains an 8-byte size pickle, then a header pickle holding JSON.
// Inspect its directory without extracting, modifying, or executing the app.
function asarEntries(file){
  const fd=fs.openSync(file,'r');
  try{
    const prefix=Buffer.alloc(8);
    assert.equal(fs.readSync(fd,prefix,0,8,0),8,'Invalid ASAR prefix');
    assert.equal(prefix.readUInt32LE(0),4,'Invalid ASAR size pickle');
    const length=prefix.readUInt32LE(4);
    assert(length>=8&&length<=fs.fstatSync(fd).size-8&&length<=64*1024*1024,'Invalid ASAR header size');
    const header=Buffer.alloc(length);
    assert.equal(fs.readSync(fd,header,0,length,8),length,'Incomplete ASAR header');
    const jsonLength=header.readUInt32LE(4);
    assert(jsonLength>0&&jsonLength<=length-8,'Invalid ASAR JSON size');
    const index=JSON.parse(header.toString('utf8',8,8+jsonLength)),rows=[];
    function visit(node,prefix=''){
      for(const [name,entry] of Object.entries(node.files||{})){
        const rel=prefix+name;
        if(entry.files)visit(entry,rel+'/');
        else rows.push({path:rel,size:Number(entry.size)||0});
      }
    }
    visit(index);return rows;
  }finally{fs.closeSync(fd);}
}
function verifyWindowsLocales(rows){
  const localeRows=rows.filter(row=>/^locales\/[^/]+\.pak$/i.test(normalize(row.path)));
  const actual=localeRows.map(row=>normalize(row.path).slice('locales/'.length,-4)).sort();
  assert.deepEqual(actual,[...WINDOWS_LOCALES].sort(),'Packaged Chromium locale inventory differs from the supported production languages.');
  assert(localeRows.every(row=>row.size>0),'Chromium locale packs must not be empty.');
  console.log('Windows production locales PASS: '+actual.join(', ')+'; '+localeRows.reduce((sum,row)=>sum+row.size,0)+' raw bytes.');
}
function verifyWindows(dist){
  const unpacked=path.join(dist,'win-unpacked');
  const rows=asarEntries(path.join(unpacked,'resources','app.asar'));
  verifyInventory(rows,'windows');
  report('Windows application ASAR raw payload',rows,name=>name.startsWith('node_modules/')?'node_modules/'+name.split('/')[1]:name.split('/')[0]);
  const installed=walk(unpacked);
  verifyWindowsLocales(installed);
  report('Windows unpacked installation files',installed,name=>name.startsWith('locales/')?'Chromium locales':name.startsWith('resources/')?'App resources':name.includes('/')?name.split('/')[0]:'Electron runtime');
}
function verifyApk(rows){
  assert(Array.isArray(rows)&&rows.every(row=>typeof row.path==='string'&&Number.isSafeInteger(row.size)&&row.size>=0),'Invalid APK inventory');
  verifyInventory(rows,'android');
  const dex=rows.filter(row=>/^classes(?:[0-9]+)?\.dex$/.test(row.path));
  const dexBytes=dex.reduce((sum,row)=>sum+row.size,0);
  assert(dex.length>0&&dexBytes>0,'APK must contain executable DEX code.');
  console.log('Android DEX payload: '+dex.length+' files, '+dexBytes+' raw bytes; reference V3.72.18: 25661740 bytes.');
  report('Android APK uncompressed entries',rows,name=>name.startsWith('assets/dkds/')?'DKDS offline web assets':name.startsWith('lib/')?'Native libraries':name.startsWith('res/')?'Android resources':name.split('/')[0]);
}
module.exports=Object.freeze({EXCLUSIONS,excluded,redundantD3,validate,verifyInventory,asarEntries,verifyWindowsLocales,verifyWindows,verifyApk});
if(require.main===module){
  if(process.argv[2]==='--apk-list')verifyApk(JSON.parse(fs.readFileSync(0,'utf8')));
  else validate();
}
