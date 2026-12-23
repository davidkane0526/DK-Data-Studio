'use strict';
// Tauri serves only staged renderer assets, not repository files or user files.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {stageBuiltinWindowCatalog}=require('./tauri-window-catalog.cjs');
const {stageBuiltinPluginExports}=require('./tauri-plugin-export.cjs');
const stageLanQr=require('./stage-tauri-lan-qr.cjs');
const root=path.resolve(__dirname,'..'),dist=path.join(root,'dist'),out=path.join(dist,'tauri-web');
const minimalMainHot=process.env.DKDS_MAIN_HOT_FIXTURE_MINIMAL==='1';
const mainHotConnectivity=process.env.DKDS_MAIN_HOT_CONNECTIVITY_PROOF==='1';
const signedMainHot=process.env.DKDS_MAIN_HOT_SIGNED_PROOF==='1';
const officialMainHot=process.env.DKDS_TAURI_OFFICIAL_HOT_MAIN==='1';
if(officialMainHot&&minimalMainHot)throw Error('Product official hot-update renderer cannot use a minimal fixture catalog');
if(signedMainHot&&(!minimalMainHot||!mainHotConnectivity))throw Error('Signed main proof needs isolated actual offline provider fixture');
if(mainHotConnectivity&&!minimalMainHot)throw Error('Connectivity proof requires isolated minimal main fixture');
if(minimalMainHot&&(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.DKDS_TAURI_TOP_PREVIEW!=='1'))throw Error('Main hot fixture requires isolated hosted Windows TOP build');
const mainHotBridge=path.join(root,'src/core/host/tauri-main-hot-update-host.js');
const officialMainBridge=path.join(root,'src/core/host/tauri-main-hot-official-host.js');
if(fs.existsSync(dist)&&fs.lstatSync(dist).isSymbolicLink())throw Error('Refusing a symbolic-link build directory.');
if(fs.existsSync(out)&&fs.lstatSync(out).isSymbolicLink())throw Error('Refusing a symbolic-link renderer output.');
const prep=spawnSync(process.execPath,[path.join(__dirname,'prepare-dev-start.js')],{cwd:root,stdio:'inherit'});
if(prep.status!==0)throw Error('Generate DKDS renderer assets before Tauri staging.');
// The SDK depends on authored contracts/docs, not just whether an old ZIP exists.
const sdkBuild=spawnSync(process.execPath,[path.join(__dirname,'generate-sdk-authoring-reference.js')],{cwd:root,stdio:'inherit'});
if(sdkBuild.status!==0)throw Error('Generate a current SDK export before Tauri staging.');
const sdkArchive=path.join(root,'src/generated/dkds-sdk-export.zip');
const sdkBytes=fs.readFileSync(sdkArchive);
if(sdkBytes.length<30||sdkBytes.length>16*1024*1024||sdkBytes.readUInt32LE(0)!==0x04034b50)
  throw Error('Invalid DKDS SDK export ZIP.');
const sdkDigest=createHash('sha256').update(sdkBytes).digest('hex');
fs.mkdirSync(dist,{recursive:true});
const temp=fs.mkdtempSync(path.join(dist,'tauri-web-'));
try{
  // The native shell embeds the ZIP. The renderer must not ship a second,
  // browser-downloadable copy as an accidental fallback.
  for(const folder of ['src','assets'])fs.cpSync(path.join(root,folder),path.join(temp,folder),{
    recursive:true,filter:source=>source!==sdkArchive&&(minimalMainHot||source!==mainHotBridge)&&(officialMainHot||source!==officialMainBridge)
  });
  // The main renderer imports only these distributable SDK runtime contracts.
  // Do not serve the SDK authoring tools, schemas or source templates as web assets.
  const sdk=path.join(temp,'sdk');fs.mkdirSync(sdk);
  for(const name of ['platform-presentation-contract.js','theme-contract.js','theme-coverage-contract.js'])
    fs.copyFileSync(path.join(root,'sdk',name),path.join(sdk,name));
  const vendor=path.join(temp,'node_modules/d3/dist');fs.mkdirSync(vendor,{recursive:true});
  fs.copyFileSync(path.join(root,'node_modules/d3/dist/d3.min.js'),path.join(vendor,'d3.min.js'));
  stageLanQr(root,path.join(temp,'src/core/host/tauri-lan-qr.js'));
  const authoringCodec=require('./tauri-js-authoring-codec.cjs');
  fs.writeFileSync(path.join(temp,'src/core/host/tauri-js-authoring-codec.js'),authoringCodec.source(root),{flag:'wx'});
  // Check both bundled renderer entry points. The plugin-window entry is not
  // activated by staging; its native bootstrap and command ACL are separate.
  for(const [entry,requiredScript] of [
    ['src/index.html','core/host/tauri-project-host.js'],
    ['src/plugin-window/index.html','./runtime.js']
  ]){
    const html=path.join(temp,entry),dir=path.dirname(html);
    let count=0;
    let markup=fs.readFileSync(html,'utf8')
      // The Electron entry has its own meta CSP. The packaged Tauri host supplies
      // its CSP to both pages; do not copy the Electron exceptions to its entry.
      .replace(/<meta\s+http-equiv="Content-Security-Policy"[^>]*>/gi,'')
      .replace(/<script>([\s\S]*?)<\/script>/g,(_,source)=>{
        const name='tauri-bootstrap-'+(++count)+'.js';
        fs.writeFileSync(path.join(dir,name),source,'utf8');
        return '<script src="'+name+'"></script>';
      });
    if(!count||!markup.includes('src="'+requiredScript+'"'))
      throw Error('Tauri staging could not locate the renderer bootstrap: '+entry);
    for(const [,ref] of markup.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/gi)){
      if(/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(ref))continue;
      const local=path.resolve(dir,ref.split(/[?#]/,1)[0]);
      if(!local.startsWith(temp+path.sep)||!fs.existsSync(local)||!fs.statSync(local).isFile())
        throw Error('Missing/invalid staged entry asset: '+entry+' → '+ref);
    }
    if(entry==='src/index.html'){
      // Hint the heaviest required assets without changing classic-script order
      // or pulling optional plugin modules into the startup path.
      const coldAssets=['../node_modules/d3/dist/d3.min.js','generated/runtime/ui-infrastructure.js',
        'generated/runtime/plugin-kernel.js','generated/runtime/app.js'];
      const hints=coldAssets.map(name=>'<link rel="preload" as="script" href="'+name+'" />').join('\n');
      const anchor='<script src="core/plugins/package-check-runtime.js"></script>';
      if(!markup.includes(anchor))throw Error('Missing canonical package check before JS authoring.');
      markup=markup.replace(anchor,anchor+'\n  <script src="core/host/tauri-js-authoring-codec.js"></script>\n  <script src="core/host/tauri-js-authoring-ui.js"></script>');
      markup=markup.replace('</head>',hints+'\n</head>').replace('<script src="core/host/tauri-lan-web-host.js"></script>','<script src="core/host/tauri-lan-qr.js"></script>\n  $&');
    }
    if(entry==='src/index.html'&&officialMainHot){
      const anchor='<script src="core/host/tauri-plugin-stage-host.js"></script>';
      if(!markup.includes(anchor)||!fs.statSync(path.join(temp,'src/core/host/tauri-main-hot-official-host.js')).isFile())throw Error('Missing official native main product bridge.');
      markup=markup.replace(anchor,anchor+'\n  <script src="core/host/tauri-main-hot-official-host.js"></script>');
    }
    if(entry==='src/index.html'&&minimalMainHot){
      const anchor='<script src="core/host/tauri-plugin-stage-host.js"></script>';
      if(!markup.includes(anchor)||!fs.statSync(path.join(temp,'src/core/host/tauri-main-hot-update-host.js')).isFile())throw Error('Missing isolated main fixture bridge.');
      markup=markup.replace(anchor,anchor+'\n  <script src="core/host/tauri-main-hot-update-host.js"></script>');
      if(signedMainHot)markup=markup.replace(/<html\b/i,'<html data-dkds-main-hot-signed="1"');
    }
    if(entry==='src/index.html'&&process.env.DKDS_TAURI_TOP_PREVIEW==='1')
      markup=markup.replace(/<html\b/i,'<html data-dkds-tauri-top="enabled"');
    fs.writeFileSync(html,markup,'utf8');
  }
  for(const name of ['src/generated/runtime/app.js','src/generated/plugin-index.js','src/core/host/tauri-project-host.js','src/core/host/tauri-data-host.js','src/core/host/tauri-close-host.js','src/core/host/tauri-preview-update-host.js','src/core/host/tauri-main-window-chrome.js','src/core/host/tauri-export-host.js','src/core/host/tauri-clipboard-host.js','src/core/host/tauri-appearance-host.js','src/core/host/tauri-interface-layout-host.js'])
    if(!fs.statSync(path.join(temp,name)).isFile())throw Error('Missing staged renderer '+name);
  // Deliberately minimal hosted fixture only: every active executable must
  // explicitly cooperate. Do not suppress real builtin leases in a normal build.
  if(minimalMainHot){
    // Include the actual audited connectivity provider only for the separate
    // zero-resource native proof; all other synthetic proofs remain empty.
    const rows=mainHotConnectivity?require('./generate-plugin-index').buildPluginIndexSource().plugins.filter(row=>row.id==='builtin.connectivity-center'||(signedMainHot&&row.id==='com.dkts.keithley-4200')):[];
    if(mainHotConnectivity&&(rows.length!==(signedMainHot?2:1)||rows.find(row=>row.id==='builtin.connectivity-center')?.manifest.version!=='1.2.12'))throw Error('Exact connectivity fixture provider version missing');
    if(signedMainHot&&rows.find(row=>row.id==='com.dkts.keithley-4200')?.manifest.version!=='0.8.264')throw Error('Actual DKTS .264 baseline missing');
    if(signedMainHot){
      // Only the isolated hosted staged copy gains a direct native catalog
      // path. Ordinary product stage-host code is never changed. The native
      // command validates the actual current window/document/ticket.
      const target=path.join(temp,'src/core/host/tauri-plugin-stage-host.js');
      let source=fs.readFileSync(target,'utf8');
      const first='  async function listOfficial(){\n';
      const second="preflight,loadScript,list:listExternal";
      if(source.split(first).length!==2||source.split(second).length!==2)throw Error('Hosted signed catalog seam changed');
      const scope="const c=win.DKDSTauriMainHotUpdateHost?.currentMainHotUpdateCandidate?.();";
      const active="['restore','rollback'].includes(c?.phase)";
      source=source.replace(first,"  async function listOfficial(){\n    "+scope+"if("+active+")return rememberOfficial(await invoke('main_hot_product_rpc',{op:'catalog',request:{owner:c.owner}}));\n");
      source=source.replace(second,"preflight,loadScript,list:()=>{"+scope+"return "+active+"?invoke('main_hot_product_rpc',{op:'external-catalog',request:{owner:c.owner}}):invoke('plugin_zip_list');}");
      fs.writeFileSync(target,source,'utf8');
    }
    const entries=rows.map(row=>row.entry);
    const meta={schema:1,appVersion:String(JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version),count:rows.length,catalogDigest:createHash('sha256').update(JSON.stringify(rows)).digest('hex')};
    fs.writeFileSync(path.join(temp,'src/generated/plugin-index.js'),'// Hosted minimal main-hot fixture, not a product catalog\nObject.defineProperty(window,"DKDS_EXTERNAL_UPGRADES",{value:Object.freeze([])});\nwindow.DKDS_BUILTIN_PLUGIN_INDEX_META=Object.freeze('+JSON.stringify(meta)+');\nwindow.DKDS_BUILTIN_PLUGINS='+JSON.stringify(rows)+';window.DKDS_BUILTIN_PLUGIN_ENTRIES='+JSON.stringify(entries)+';\n');
  }
  stageBuiltinWindowCatalog(root,temp,dist);
  stageBuiltinPluginExports(root,temp,dist);
  const seal=path.join(temp,'tauri-sdk-export.sha256');
  fs.writeFileSync(seal,sdkDigest+'\n',{flag:'wx'});
  fs.renameSync(seal,path.join(dist,'tauri-sdk-export.sha256'));
  fs.rmSync(out,{recursive:true,force:true});
  fs.renameSync(temp,out);
  console.log('Staged DKDS renderer for Tauri (no native credentials, project data or Electron code).');
}finally{fs.rmSync(temp,{recursive:true,force:true});}
