'use strict';
// Private, non-distributable WebView2 fixture. Use only after normal Tauri
// renderer staging; never modify the product HTML, manifests or module registry.
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const proof='refs/heads/proof/paired-run-control-renderer-65';
const exact='1dff1191df4a679bda09e10f120e2785ca8a08e2';
const root=path.resolve(__dirname,'..'),out=path.join(root,'dist','tauri-web','src');
if(process.platform!=='win32'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.GITHUB_ACTIONS!=='true'||
 process.env.GITHUB_REPOSITORY!=='davidkane0526/DK-Data-Studio'||process.env.GITHUB_REF!==proof||process.env.DKDS_TAURI_TOP_PREVIEW!=='1'||
 !process.env.DKTS_PAIRED_RENDERER_SOURCE)throw Error('Hosted private paired renderer fixture only');
const dkts=fs.realpathSync(process.env.DKTS_PAIRED_RENDERER_SOURCE);
if(dkts===root||dkts.startsWith(root+path.sep)&&dkts.startsWith(path.join(root,'dist')+path.sep))throw Error('Unexpected DKTS checkout');
const git=(...args)=>execFileSync('git',args,{cwd:dkts,encoding:'utf8',maxBuffer:16*1024*1024});
if(git('rev-parse','HEAD').trim()!==exact||git('rev-parse',exact+'^{tree}').trim()!=='3c6ba8603f10fea6ceef2c48015305c32b49984b')throw Error('Wrong pinned DKTS fixture source');
const source=relative=>git('show',exact+':'+relative);
if(!fs.statSync(path.join(out,'index.html')).isFile()||fs.lstatSync(out).isSymbolicLink()||fs.lstatSync(path.dirname(out)).isSymbolicLink())throw Error('Normal renderer staging required first');
const files=['hardware-capabilities.js','kxci-protocol.js','corun-wire.js','corun-task.js','identity-core.js','measurement-plan.js','kxci-measurement.js','model.js','measurement-data.js','measurement-runtime.js','ai-workflow.js'];
const spec=source('tests/dkts-native-measurement-runtime.test.cjs');
const a=spec.indexOf('function makeInstrumentContext(modules,options={}){'),b=spec.indexOf("\n}\n\ntest(",a);
if(a<0||b<=a||spec.indexOf('function makeInstrumentContext(',a+1)>=0)throw Error('Pinned synthetic in-memory transport seam changed');
let transport=spec.slice(a,b+2).replace("Buffer.from(value,'ascii').toString('base64')","btoa(value)").replace("Buffer.from(payload.base64||'','base64').toString('ascii')","atob(payload.base64||'')");
if(/\bBuffer\b/.test(transport)||!transport.includes("id==='network.tcp'")||!transport.includes("throw Error('Unexpected mock KXCI command"))throw Error('Unexpected transport fixture dependency');
const adapter=source('tests/fixtures/paired-run-control-renderer-bridge.cjs');
if(!adapter.includes('module.exports={createBridge};')||/\brequire\s*\(/.test(adapter))throw Error('Unexpected fixed adapter module');
const prelude=`// NON-DISTRIBUTABLE pinned synthetic proof. Private registry; never loaded by product HTML.
const OWNER='com.dkts.keithley-4200',modules=new Map();
const assert=Object.freeze({equal(a,b){if(a!==b)throw Error('Synthetic transport assertion');}});
{
const window={DKTSHardwareCapabilities:null,DKDSPluginModules:Object.freeze({
 define(id,name,value){if(id!==OWNER||modules.has(name))throw Error('Private fixture module mismatch');modules.set(name,value);},
 require(id,name){if(id!==OWNER||!modules.has(name))throw Error('Private fixture module unavailable');return modules.get(name);}
})};
`;
const pinned=files.map(name=>'\n// Pinned: '+name+'\n'+source('integrations/dkds-native/'+name)+'\n;').join('');
// Match the exact loadModules(true) reference proof. Only a cloned private
// fixture capability database is changed: no production plugin or device.
const capability=`\n}
const original=modules.get('dkts-capabilities'),database=JSON.parse(JSON.stringify(original.DATABASE));
database.safetyPolicies.kxci.latestOfficialContentVerified=true;
database.safetyPolicies.kxci.allowInstrumentOutput=true;
database.safetyPolicies.pulse.latestKxciRevisionContentVerified=true;
modules.set('dkts-capabilities',{...original,DATABASE:database});
`;
const tail=fs.readFileSync(path.join(__dirname,'paired-run-renderer-fixture.template.js'),'utf8');
const bundle=prelude+pinned+capability+'\n'+transport+'\nconst {createBridge}=(()=>{const module={exports:{}};\n'+adapter+'\nreturn module.exports;})();\n'+tail;
fs.writeFileSync(path.join(out,'paired-run-renderer-fixture.js'),bundle,{flag:'wx',encoding:'utf8'});
console.log('PAIRED RUN RENDERER STAGED: exact DKTS '+exact+'; 11 actual modules, fixed private adapter and in-memory transport; no HTML or plugin manifest changed');
