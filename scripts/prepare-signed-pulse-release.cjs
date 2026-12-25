'use strict';
// Offline publisher input. No signing key, network operation, or ref mutation.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),assert=require('node:assert/strict');
const {readPluginPackageBytes}=require('../desktop/plugin-package-reader.js');
const ID='com.dkds.tools.pulse-sampler',ACTIVITY='pulse-sampler-tool',API='1.19.0';
const sha=b=>createHash('sha256').update(b).digest('hex');
const version=v=>typeof v==='string'&&v.length<=26&&/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(v)&&v.split('.').every(p=>BigInt(p)<=18446744073709551615n);
const newer=(a,b)=>{const x=a.split('.').map(BigInt),y=b.split('.').map(BigInt);for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i];return false;};
function descriptor(baselineBytes,candidateBytes,commit,minimumCoreVersion){
 if(!/^[a-f0-9]{40}$/.test(commit)||!version(minimumCoreVersion))throw Error('Invalid reviewed source identity');
 const old=readPluginPackageBytes(baselineBytes),next=readPluginPackageBytes(candidateBytes),m=old.manifest,n=next.manifest;
 if(m.id!==ID||m.apiVersion!==API||m.pluginType!=='tool'||m.workspace?.role!=='top'||m.workspace?.activity!==ACTIVITY||m.window?.activity!==ACTIVITY||
    m.window?.persistence!=='project'||m.window?.artifactHydration!=='live'||m.systemCritical||m.defaultSuper||m.workspace?.defaultSuper||
    !version(m.version)||!version(n.version)||!newer(n.version,m.version))throw Error('Invalid baseline or next version');
 assert.deepEqual(m.tasks,[{id:'extract-steady-state',entry:'steady-state-task.js'}]);
 const scripts=m.scripts;
 if(scripts.at(-2)!=='cooperative-hot-lifecycle.js'||scripts.at(-1)!==m.entry||scripts.filter(x=>x==='cooperative-hot-lifecycle.js').length!==1)throw Error('Noncooperative baseline');
 assert.deepEqual({...m,version:n.version},n,'Bundled authority metadata changed');
 if(!next.files['cooperative-hot-lifecycle.js']||!next.files['steady-state-task.js'])throw Error('Missing sealed worker lifecycle');
 return {schema:'dkds-bundled-tool-channel-v1',id:ID,activity:ACTIVITY,version:n.version,apiVersion:API,packageFormat:2,bytes:candidateBytes.length,sha256:sha(candidateBytes),
  baselineVersion:m.version,baselineSha256:sha(baselineBytes),commit,minimumCoreVersion};
}
function prepare(baselineFile,candidateFile,commit,minimumCoreVersion,out){
 const read=file=>{const stat=fs.statSync(file);if(!stat.isFile()||stat.size<1||stat.size>10*1024*1024)throw Error('Expected bounded ZIP');return fs.readFileSync(file);};
 const baseline=read(baselineFile),candidate=read(candidateFile),index=descriptor(baseline,candidate,commit,minimumCoreVersion);
 fs.mkdirSync(out);const folder=path.join(out,index.baselineSha256);fs.mkdirSync(folder);
 fs.writeFileSync(path.join(folder,'latest.json'),JSON.stringify(index,null,2)+'\n',{flag:'wx'});
 fs.writeFileSync(path.join(folder,`Pulse-Sampler-v${index.version}.dkplugin`),candidate,{flag:'wx'});
 return index;
}
if(require.main===module){const args=process.argv.slice(2);if(args.length!==5)throw Error('Usage: prepare-signed-pulse-release BASELINE_ZIP CANDIDATE_ZIP REVIEWED_COMMIT MIN_CORE FRESH_OUTPUT_DIR');console.log(JSON.stringify(prepare(...args)));}
module.exports=Object.freeze({descriptor,prepare});
