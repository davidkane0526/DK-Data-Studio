'use strict';
// Tauri serves only staged renderer assets, not repository files or user files.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),dist=path.join(root,'dist'),out=path.join(dist,'tauri-web');
if(fs.existsSync(dist)&&fs.lstatSync(dist).isSymbolicLink())throw Error('Refusing a symbolic-link build directory.');
if(fs.existsSync(out)&&fs.lstatSync(out).isSymbolicLink())throw Error('Refusing a symbolic-link renderer output.');
const prep=spawnSync(process.execPath,[path.join(__dirname,'prepare-dev-start.js')],{cwd:root,stdio:'inherit'});
if(prep.status!==0)throw Error('Generate DKDS renderer assets before Tauri staging.');
fs.mkdirSync(dist,{recursive:true});
const temp=fs.mkdtempSync(path.join(dist,'tauri-web-'));
try{
  for(const folder of ['src','assets'])fs.cpSync(path.join(root,folder),path.join(temp,folder),{recursive:true});
  // The main renderer imports only these distributable SDK runtime contracts.
  // Do not serve the SDK authoring tools, schemas or source templates as web assets.
  const sdk=path.join(temp,'sdk');fs.mkdirSync(sdk);
  for(const name of ['platform-presentation-contract.js','theme-contract.js','theme-coverage-contract.js'])
    fs.copyFileSync(path.join(root,'sdk',name),path.join(sdk,name));
  const vendor=path.join(temp,'node_modules/d3/dist');fs.mkdirSync(vendor,{recursive:true});
  fs.copyFileSync(path.join(root,'node_modules/d3/dist/d3.min.js'),path.join(vendor,'d3.min.js'));
  // Keep scripts external under the preview's restrictive CSP.
  const html=path.join(temp,'src/index.html');let count=0;
  const head=fs.readFileSync(html,'utf8').replace(/<script>([\s\S]*?)<\/script>/g,(_,source)=>{
    const name='tauri-bootstrap-'+(++count)+'.js';
    fs.writeFileSync(path.join(temp,'src',name),source,'utf8');
    return '<script src="'+name+'"></script>';
  });
  if(!count||!head.includes('core/host/tauri-project-host.js'))throw Error('Tauri staging could not locate the renderer host bootstrap.');
  // Fail packaging if the bundled entry refers to a missing local script/style/icon.
  // Native window startup alone cannot detect a renderer that degraded after a 404.
  for(const [,ref] of head.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/gi)){
    if(/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(ref))continue;
    const local=path.resolve(path.dirname(html),ref.split(/[?#]/,1)[0]);
    if(!local.startsWith(temp+path.sep)||!fs.existsSync(local)||!fs.statSync(local).isFile())
      throw Error('Missing/invalid staged entry asset: '+ref);
  }
  fs.writeFileSync(html,head,'utf8');
  for(const name of ['src/generated/runtime/app.js','src/generated/plugin-index.js','src/core/host/tauri-project-host.js','src/core/host/tauri-data-host.js','src/core/host/tauri-close-host.js','src/core/host/tauri-export-host.js','src/core/host/tauri-clipboard-host.js'])
    if(!fs.statSync(path.join(temp,name)).isFile())throw Error('Missing staged renderer '+name);
  fs.rmSync(out,{recursive:true,force:true});
  fs.renameSync(temp,out);
  console.log('Staged DKDS renderer for Tauri (no native credentials, project data or Electron code).');
}finally{fs.rmSync(temp,{recursive:true,force:true});}
