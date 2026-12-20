#!/usr/bin/env node
'use strict';
// Developer-only, immutable inputs. No publishing or existing profile access.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const core=path.resolve(__dirname,'..');
const real=path=>fs.realpathSync(path);
const git=(dir,...args)=>cp.execFileSync('git',args,{cwd:dir,encoding:'utf8'}).trim();
const assert=(valid,message)=>{if(!valid)throw Error(message);};
const json=(base,name)=>JSON.parse(fs.readFileSync(path.join(base,name),'utf8'));
const write=(base,name,value)=>fs.writeFileSync(path.join(base,name),JSON.stringify(value,null,2)+'\n');
function immutable(root){
  assert(real(git(root,'rev-parse','--show-toplevel'))===root,'Use the root of a clean Git checkout.');
  assert(!git(root,'status','--porcelain'),'Commit or move changes before preparing a reproducible shadow.');
  return git(root,'rev-parse','HEAD');
}
function prepare(source,dkts,destination){
  assert(!process.env.CI&&!process.env.GITHUB_ACTIONS&&!process.env.DKTS_FINAL_BUILD,
    'This local shadow cannot be used for CI or official builds.');
  source=real(source);dkts=real(dkts);
  assert(source!==dkts,'DKDS and DKTS inputs must be separate.');
  const requested=path.resolve(destination);
  const out=path.join(real(path.dirname(requested)),path.basename(requested));
  assert(!fs.existsSync(out),'Choose a new scratch directory; nothing is overwritten.');
  assert([dkts,source].every(root=>out!==root&&!out.startsWith(root+path.sep)&&!root.startsWith(out+path.sep)),
    'Shadow must be separate from both repositories.');
  const coreCommit=immutable(source), dktsCommit=immutable(dkts);
  const product=json(dkts,'product.json'), consumer=json(dkts,'package.json');
  assert(product.appId==='studio.dk.test'&&product.protectExistingData===true&&
    product.defaultWorkspace==='com.dkts.keithley-4200','Unexpected or unprotected DKTS product profile.');
  assert(/^\d+\.\d+\.\d+$/.test(consumer.version),'Expected a DKTS application version.');
  const scratch=fs.mkdtempSync(path.join(path.dirname(out),'.dkts-tauri-shadow-'));
  try{
    const stage=path.join(scratch,'product');
    const tool=path.join(dkts,'tools/stage-dkds-host.cjs');
    cp.execFileSync(process.execPath,[tool,source,stage,'--local-preview'],{cwd:dkts,stdio:'inherit'});
    const staged=json(stage,'DKTS_FRAMEWORK_STAGING.json');
    const pkg=json(stage,'package.json');
    const installed=json(stage,`src/plugins/${product.plugin.folder}/plugin.json`);
    const expected=json(dkts,`${product.plugin.source}/plugin.json`);
    assert(staged.upstream.sourceMode==='local-preview'&&staged.productProfileSchema===1&&staged.outputReady===false&&
      staged.appId===product.appId&&pkg.version===consumer.version&&
      pkg.sdkExportIdentity?.appName===product.name&&pkg.sdkExportIdentity?.coreVersion===staged.upstream.version&&
      installed.id===expected.id&&installed.version===expected.version&&installed.apiVersion===expected.apiVersion,
    'The existing DKTS staging contract or bundled plugin identity changed.');
    const profile=require(path.join(stage,'src/core/host/product-profile.js'));
    assert(profile.name===product.name&&profile.appId===product.appId&&profile.protectExistingData===true&&
      profile.defaultWorkspace===product.defaultWorkspace,'The generated DKTS profile lost its native data guard or default workspace.');
    const config=json(stage,'src-tauri/tauri.conf.json');
    const main=config.app?.windows?.filter(window=>window.label==='main')||[];
    assert(main.length===1&&main[0].visible===false&&main[0].decorations===false,
      'The candidate must preserve the existing first-frame protections.');
    config.productName=product.name;
    config.version=consumer.version;
    config.identifier=`${product.appId}.tauripreview`;
    config.bundle.active=false;
    config.bundle.createUpdaterArtifacts=false;
    main[0].title=`${product.name} (Tauri preview)`;
    write(stage,'src-tauri/tauri.conf.json',config);
    const metadata={schema:1,mode:'local-shadow',upstreamCommit:coreCommit,dktsCommit,appId:config.identifier,
      appVersion:config.version,coreVersion:pkg.sdkExportIdentity.coreVersion,pluginId:installed.id,
      pluginVersion:installed.version,pluginApiVersion:installed.apiVersion,protectExistingData:true};
    write(stage,'DKTS_TAURI_SHADOW.json',metadata);
    assert(immutable(source)===coreCommit&&immutable(dkts)===dktsCommit,'An input repository changed during staging.');
    assert(!fs.existsSync(out),'Shadow output appeared during staging.');
    fs.renameSync(stage,out);
    return metadata;
  }finally{fs.rmSync(scratch,{recursive:true,force:true});}
}
if(require.main===module){
  const [dkts,out]=process.argv.slice(2);
  assert(dkts&&out,'Usage: node scripts/prepare-dkts-tauri-shadow.cjs <clean DKTS checkout> <new scratch directory>');
  console.log(JSON.stringify(prepare(core,dkts,out),null,2));
}
module.exports={prepare};
