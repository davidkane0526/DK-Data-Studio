'use strict';
// Build an unsigned, exact-byte CSS envelope for the dedicated Tauri signing
// workflow. The signer and native verifier are separate; never upload unsigned.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const CORE=Object.freeze(['src/styles/structure/connectivity-panels.css',
  'src/styles/platform/native-client-shell.css','src/styles/theme/component-appearance.css']);
const PRODUCTS=Object.freeze({
  dkds:Object.freeze({identity:'com.dk.datastudio.tauripreview',repository:'davidkane0526/DK-Data-Studio',files:CORE}),
  dkts:Object.freeze({identity:'studio.dk.test.tauripreview',repository:'davidkane0526/DK-Test-Studio',
    files:Object.freeze([...CORE,'src/plugins/dkts-4200a/ui-shell.css'])})
});
const VERSION=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const BUILD=/^a[1-9]\d{0,19}$/;
function readExact(root,relative,max){
  let resolved=root;
  const names=relative.split('/');
  for(let i=0;i<names.length;i++){
    resolved=path.join(resolved,names[i]);
    const stat=fs.lstatSync(resolved);
    if(stat.isSymbolicLink()||(i===names.length-1?!stat.isFile():!stat.isDirectory()))
      throw Error('Invalid staged UI resource: '+relative);
    if(i===names.length-1&&(stat.size<1||stat.size>max))throw Error('UI resource size outside limit: '+relative);
  }
  const bytes=fs.readFileSync(resolved);
  if(!bytes.length||bytes.length>max)throw Error('UI resource size outside limit: '+relative);
  return bytes;
}
function build({stage,product,appVersion,coreVersion,buildId}){
  const spec=Object.hasOwn(PRODUCTS,product)?PRODUCTS[product]:null;
  if(!spec||typeof stage!=='string'||!VERSION.test(appVersion||'')||!VERSION.test(coreVersion||'')||
      !BUILD.test(buildId||'')||BigInt(buildId.slice(1))>18446744073709551615n)
    throw Error('Invalid Tauri UI target or build identity');
  const root=path.resolve(stage);
  if(!fs.lstatSync(root).isDirectory()||fs.realpathSync(root)!==root)throw Error('UI staging directory is not canonical');
  const pkg=JSON.parse(readExact(root,'package.json',1024*1024).toString('utf8'));
  // The signed Tauri overlay assigns its own app version, independent of
  // package.json. The publisher must pass the currently released Tauri version,
  // not the Electron or package version. Validate staged product/Core here.
  if(product==='dkts'){
    if(pkg.name!=='dk-test-studio-host'||pkg.sdkExportIdentity?.appName!=='DK Test Studio'||pkg.sdkExportIdentity?.coreVersion!==coreVersion)
      throw Error('DKTS staged product/Core version differs from requested target');
  }else if(pkg.name!=='dk-data-studio'||pkg.version!==coreVersion){
    throw Error('DKDS staged product/Core version differs from requested target');
  }
  const files=spec.files.map(name=>{
    const bytes=readExact(root,name,150000);
    // Reject malformed UTF-8, rather than silently normalizing signed bytes.
    new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    return {path:name,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),base64:bytes.toString('base64')};
  });
  const body=Buffer.from(JSON.stringify({schema:'dkds-tauri-ui-v1',identity:spec.identity,
    repository:spec.repository,appVersion,coreVersion,buildId,files}),'utf8');
  if(body.length>2*1024*1024)throw Error('UI signed envelope exceeds limit');
  return body;
}
if(require.main===module){
  const [stage,product,appVersion,coreVersion,buildId,out]=process.argv.slice(2);
  if(!out)throw Error('Usage: tauri-ui-hot-bundle.cjs STAGED_ROOT dkds|dkts APP_VERSION CORE_VERSION BUILD_ID OUT');
  const bytes=build({stage,product,appVersion,coreVersion,buildId});
  fs.writeFileSync(path.resolve(out),bytes,{flag:'wx'});
  console.log('Unsigned Tauri CSS envelope staged for signing:',product,appVersion,coreVersion,buildId,bytes.length);
}
module.exports={build,PRODUCTS};
