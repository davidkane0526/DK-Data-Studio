'use strict';
const fs=require('node:fs'),path=require('node:path');
const {factory}=require('../tests/fixtures/native-proofs/stage-tauri-top-checkpoint-proof.cjs');
const childInsert="\n    if(ctx.runtime.isAuxiliaryWindow&&location.pathname==='/src/plugin-window/index.html'){\n      const copyText='DKDS TOP IO fixture: Vd=1 V, Id=-2 nA';\n      const csvText='Vd,Id\\n1,-2\\n2,-4';\n      const pngBytes=\"iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DA8J+BkYHh////DAAe9gT9Ce00PgAAAABJRU5ErkJggg==\";\n      const make=(spec)=>units.action.create(waveHeader.actions,{...spec,direct:true,enabled:false}).button;\n      const copy=make({id:'top-proof-copy',label:'Proof copy',nativeCopy:'clipboard',onInvoke:()=>ctx.io.clipboard.writeText(copyText)});\n      const csv=make({id:'top-proof-csv',label:'Proof CSV',nativeSave:'export',onInvoke:()=>ctx.io.saveText({defaultName:'result.csv',content:csvText})});\n      const image=make({id:'top-proof-png',label:'Proof PNG',nativeSave:'export',onInvoke:()=>ctx.io.saveBase64({defaultName:'chart.png',base64:pngBytes,mimeType:'image/png'})});\n      void (async()=>{\n        if(window.DKDSTauriExportHost?.exportSdkBundle!==undefined)throw Error('Child must not expose SDK export');\n        if(await ctx.io.clipboard.writeText(copyText)!==false)throw Error('Copy without trusted Unit input was accepted');\n        if(await ctx.io.saveText({defaultName:'refused.csv',content:csvText})!==false)throw Error('Export without trusted Unit input was accepted');\n        if(await window.__TAURI__.core.invoke('sdk_export').then(()=>true,()=>false))throw Error('Child SDK command not refused');\n        for(const button of [copy,csv,image])button.disabled=false;\n      })().catch(error=>{console.error('TOP IO fixture controls did not qualify',error?.message);});\n    }\n";
const mainJS="  void chrome?.workspaceReady?.(timings).catch(()=>{});\n  if(window===window.top&&location.href===\"http://tauri.localhost/src/index.html?dkdsNativeOwner=1\")\n    void require(\"./dedicated-plugin-windows\").openPluginActivityWindow(\"pulse-sampler-tool\").catch(()=>{});";

function replace(s,a,b){if(s.split(a).length!==2)throw Error('Unique proof seam missing: '+a);return s.replace(a,b);}
function unit(s){
 const needle="    const waveHeader=units.header.create(wave.body,{kind:'panel',variant:'content',eyebrow:'MERGED WAVEFORM',title:'三路合并波形',titleEmphasis:'prominent',meta:'0 行',metaPlacement:'trailing'});";
 return replace(s,needle,needle+childInsert);
}
function stage(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Hosted Windows only');
 const overlay=path.resolve(process.argv[2]),temp=fs.realpathSync(process.env.RUNNER_TEMP);
 if(path.dirname(path.dirname(overlay)).toLowerCase()!==temp.toLowerCase()||!/^dkds-top-io-build-[a-f0-9]{32}$/i.test(path.basename(path.dirname(overlay))))throw Error('Wrong overlay root');
 const conf=JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json','utf8')),main=conf.app.windows.find(row=>row.label==='main');
 if(main?.url!=='src/index.html'||main.visible!==false)throw Error('Wrong main');
 fs.writeFileSync(overlay,JSON.stringify({identifier:'com.dk.datastudio.topioproof',app:{windows:conf.app.windows.map(row=>row===main?{...row,title:'DKDS Disposable TOP IO Main'}:row)}}),{flag:'wx'});
 const edit=(file,fn)=>fs.writeFileSync(file,fn(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n')));
 edit('dist/tauri-web/src/generated/runtime/app.js',s=>factory(factory(s,'app/startup','  void chrome?.workspaceReady?.(timings).catch(()=>{});',mainJS),'app/floating-docks','setTimeout(()=>{void checkUpdatesOnStartup();},2000);','/* Hosted fixture: do not poll production update services. */'));
 edit('dist/tauri-web/src/plugins/pulse-sampler-tool/unit-presentation.js',unit);
 edit('src-tauri/src/activity_windows.rs',s=>replace(s,'.title(format!("DK Data Studio · {}", spec["title"].as_str().unwrap_or("插件")))','.title("DKDS Disposable TOP IO Child")'));
}
if(require.main===module)stage();
module.exports={unit,mainJS};
