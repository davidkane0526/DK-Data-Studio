'use strict';
// Build a classic-script adapter just for local Tauri authoring. These are the
// actual standalone SDK source auditor, schema and canonical STORE writer.
const fs=require('node:fs'),path=require('node:path'),{Script}=require('node:vm');
const graph={
 'zip-records.mjs':[],
 'bounded-input.mjs':[],
 'store-core.mjs':[
  "import { zipEntry, zipEnd } from './zip-records.mjs';",
  "import { capturePinned, MAX_INPUT_BYTES } from './bounded-input.mjs';"
 ]
};
function source(root){
 const sdk=path.join(root,'sdk');
 const modules=Object.entries(graph).map(([file,expected])=>{
  const body=fs.readFileSync(path.join(sdk,'format2',file),'utf8').split(/\r?\n/);
  const imports=body.filter(line=>/^\s*import\b/.test(line));
  if(imports.join('\n')!==expected.join('\n'))throw Error('Review fixed JS authoring codec closure: '+file);
  return body.filter(line=>!imports.includes(line)).join('\n').replace(/^export (?=(?:async )?function |const )/gm,'');
 });
 const auditor=fs.readFileSync(path.join(sdk,'source-contract.js'),'utf8');
 if(/\brequire\s*\(/.test(auditor))throw Error('Review SDK source auditor dependencies.');
 const schema=JSON.parse(fs.readFileSync(path.join(sdk,'plugin-manifest.schema.json'),'utf8'));
 const script=`(()=>{
'use strict';
const w=window,{hostname,pathname,protocol}=w.location;
if(pathname!=='/src/index.html'||typeof w.__TAURI__?.core?.invoke!=='function'||
 !((hostname==='tauri.localhost'&&['http:','https:'].includes(protocol))||(hostname==='localhost'&&protocol==='tauri:')))return;
${modules.join('\n')}
const schema=freeze(${JSON.stringify(schema)});
const audit=(()=>{const module={exports:{}};
${auditor}
return module.exports.inspectPluginSource;
})();
const encoder=new TextEncoder();
async function pack(draft){
 if(!draft||draft.schema!==1||!draft.manifest||!draft.files||Array.isArray(draft.files)||
    typeof draft.files!=='object'||typeof w.DKDSPackageCheck?.sha256Hex!=='function')throw Error('Expected DKDS SDK authoring model.');
 // This initial draft route is a new single-script extension, never a bundled
 // replacement, activity, background task, format shim or arbitrary process.
 const manifest=draft.manifest, keys=Object.keys(draft.files);
 if(manifest.pluginType!=='extension'||keys.length!==1||keys[0]!==manifest.entry||
    !manifest.id?.startsWith('generated.')||!/^[-a-z0-9_]+[.]js$/.test(manifest.entry)||
    typeof draft.files[keys[0]]!=='string'||draft.files[keys[0]].length>262144||
    encoder.encode(draft.files[keys[0]]).byteLength>262144||
    ['tasks','workspace','window','platformPresentation','algorithmProvider','algorithmProvides','pluginDependencies'].some(key=>Object.hasOwn(manifest,key)))
   throw Error('Expected a bounded new generated.* single-script JavaScript extension.');
 const result=audit(draft.files[keys[0]],{apiVersion:manifest.apiVersion,requiresCore:manifest.requiresCore});
 if(!result.ok)throw Error('Plugin source contract failed: '+result.issues.slice(0,8).map(row=>row.message).join(' '));
 const bytes=await writeStore({manifest,files:draft.files},schema,w.DKDSPackageCheck.sha256Hex);
 if(bytes.length>512*1024)throw Error('JavaScript authoring package exceeds its 512 KiB bound.');
 return bytes;
}
Object.defineProperty(w,'DKDSTauriJsAuthoringCodec',{value:Object.freeze({pack})});
})();`;
 new Script(script,{filename:'Tauri canonical JS authoring codec (syntax only)'});
 return script;
}
module.exports={source};
