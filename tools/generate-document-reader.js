'use strict';
// Package the exact upstream ESM bytes without eval, transpiling, a CDN, or
// file-origin fetch permissions. Both WebView and Electron allow the local
// classic script; its data is imported on demand as same-context Blob modules.
const fs=require('node:fs'),path=require('node:path');
function buildReader(packageRoot,src){
  // Same-source previews run inside their owning product's dist/ stage.
  // Resolve from that stage, then check the exact version before reading bytes.
  let lib;
  try{lib=path.dirname(require.resolve('pdfjs-dist/package.json',{paths:[packageRoot]}));}
  catch{throw Error('Missing pdfjs-dist. Install the pinned build dependencies before packaging document search.');}
  const target=path.join(src,'generated','document-reader');
  const read=name=>fs.readFileSync(path.join(lib,name),'utf8');
  const pinned=JSON.parse(fs.readFileSync(path.join(__dirname,'../package.json'),'utf8')).devDependencies['pdfjs-dist'];
  if(!fs.existsSync(path.join(lib,'package.json'))||JSON.parse(read('package.json')).version!==pinned)
    throw Error('Missing pdfjs-dist '+pinned+'. Run npm install --include=dev in '+packageRoot+' before building document search.');
  const files={};
  for(const name of fs.readdirSync(path.join(lib,'cmaps')).sort()){
    if(name.endsWith('.bcmap'))files[name]=fs.readFileSync(path.join(lib,'cmaps',name)).toString('base64');
  }
  const payload={version:pinned,api:read('legacy/build/pdf.min.mjs'),worker:read('legacy/build/pdf.worker.min.mjs'),cmaps:files};
  fs.mkdirSync(target,{recursive:true});
  fs.writeFileSync(path.join(target,'reader.js'),'// PDF.js '+pinned+' (Apache 2.0). See LICENSE and CMap.LICENSE.\ndocument.currentScript.dkdsPdfAssets='+JSON.stringify(payload)+';\n');
  fs.writeFileSync(path.join(target,'LICENSE'),read('LICENSE'));
  fs.writeFileSync(path.join(target,'CMap.LICENSE'),read('cmaps/LICENSE'));
}
module.exports={buildReader};
if(require.main===module){
  const root=path.resolve(__dirname,'..');
  buildReader(root,path.join(root,'src'));
}
