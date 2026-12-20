'use strict';
// Bundle only the established QR library's browser entry and its dependencies.
// No package install, runtime eval, local file access, or external service.
const fs=require('node:fs'),path=require('node:path');
module.exports=function stageQr(root,destination){
  const allowed=['qrcode','dijkstrajs'].map(name=>fs.realpathSync(path.join(root,'node_modules',name))+path.sep);
  const files=[],ids=new Map();
  function add(file){
    if(!path.isAbsolute(file))throw Error('Non-browser QR dependency: '+file);
    file=fs.realpathSync(file);
    if(!allowed.some(prefix=>file.startsWith(prefix)))throw Error('Non-browser QR dependency: '+file);
    if(ids.has(file))return ids.get(file);
    const id=files.length;ids.set(file,id);files.push(null);
    const source=fs.readFileSync(file,'utf8');
    const rewritten=source.replace(/\brequire\((['"])([^'"]+)\1\)/g,(_,q,spec)=>{
      const target=require.resolve(spec,{paths:[path.dirname(file)]});
      return '__load('+add(target)+')';
    });
    files[id]='function(module,exports,__load){\n'+rewritten+'\n}';
    return id;
  }
  const entry=add(path.join(allowed[0],'lib/browser.js'));
  fs.writeFileSync(destination,`(()=>{const m=[${files.join(',\n')}],c=[];const load=i=>{if(c[i])return c[i].exports;const x=c[i]={exports:{}};m[i](x,x.exports,load);return x.exports;};Object.defineProperty(window,'DKDSTauriLanQr',{value:Object.freeze(load(${entry}))});})();\n`);
};
