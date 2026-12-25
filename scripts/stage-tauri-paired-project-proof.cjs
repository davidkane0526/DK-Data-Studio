'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const base=require('./stage-tauri-project-follower-proof.cjs');
const APP_ID='com.dk.datastudio.lanfollowerproof';
const PHASE='mcp-peer-project';
function one(source,a,b){
 if(source.split(a).length!==2)throw Error('Unique paired project fixture seam required: '+a);
 return source.replace(a,()=>b);
}
function instrumentPaired(runtime){
 let code=base.instrument(runtime);
 code=one(code,"Object.defineProperty(window,'__dkdsLanProofFixture',{value:Object.freeze({",`Object.defineProperty(window,'__dkdsLanProofFixture',{value:Object.freeze({
      preparePeerSender(){
        if(advanced||state.artifactStore!==store)return false;
        const buf=store.columnBuffer('proof-iv-0','voltage');
        if(!store.transactColumn(buf,v=>{v[0]=111111;}).changed)return false;
        initialTab.pluginState['com.dkts.keithley-4200'].settings.pages[0].name='Sender initial test';
        return true;
      },
      advancePeerSender(){
        if(advanced||state.artifactStore!==store)return false;
        const buf=store.columnBuffer('proof-iv-0','voltage');
        if(!store.transactColumn(buf,v=>{v[0]=222222;}).changed)return false;
        initialTab.pluginState['com.dkts.keithley-4200'].settings.pages[0].name='Sender updated test';
        advanced=true;return true;
      },`);
 code=one(code,'return Object.freeze({refreshAvailability,open,hide});',`
  Object.defineProperty(doc.defaultView,'__dkdsPairedProjectProof',{value:Object.freeze({
    availability(){return {supported,unsupported,checking:!!checking,entryHidden:openButton.classList.contains('hidden'),lanVisible:!doc.getElementById('lanWebPanel').classList.contains('hidden')};},
    card(){return cards.ownCard||null;},
    prepareCard(card){
      if(!visible||pending||!cards.initialized||typeof card!=='string'||card.length>512)return false;
      get('PairDetails').open=true;get('Card').value=card;paint();return true;
    },
    identity(){return {own:get('Fingerprint').value,selected:get('SelectedFingerprint').value};},
    configure(port){
      if(!visible||pending||cards.peers?.length!==1||cards.interfaces?.length!==1||
         cards.interfaces[0].address!=='127.0.0.1'||!Number.isInteger(port)||port<49152||port>65535)return false;
      get('Device').value='0';get('Interface').value='0';get('Port').value=String(port);get('Target').value='127.0.0.1';paint();return true;
    },
    witness(){
      const f=get('WorkflowBody').textContent||'',d=get('DataBody').textContent||'',h=get('DataHead').textContent||'';
      return {sharing:get('ShareState').textContent.startsWith('共享中'),viewConnected:get('ViewState').textContent.startsWith('已连接'),
        viewHidden:get('ViewArea').classList.contains('hidden'),initialWorkflow:f.includes('Sender initial test'),updatedWorkflow:f.includes('Sender updated test'),
        initialValue:d.includes('111111'),updatedValue:d.includes('222222'),privateAbsent:!/(663919|Hidden sentinel|sourceLine)/.test(d+h),cleared:!f&&!d&&!h};
    }
  })});
  return Object.freeze({refreshAvailability,open,hide});`);
 new vm.Script(code);
 return code;
}
function instrumentPairedMain(rust){
 // This hosted-only external physical witness owns the phase. Do not
 // launch the unrelated ZIP smoke, which expects a separate package and
 // exits the native app via top_fixture_report.
 const source=base.instrumentMain(rust);
 const token='let phase=std::env::var("DKDS_TOP_QA_PHASE").expect("native ZIP QA phase");';
 return one(source,token,token+`
                #[cfg(all(windows,feature="paired-peer"))]
                if phase=="mcp-peer-project" {
                    assert!(crate::lan_project_native::project_wide_selected()&&
                        crate::mcp_peer_ipc::PeerHost::fixture_selected(webview.app_handle()).expect("validated paired project fixture"),
                        "exact hosted physical witness only");
                    return;
                }
 `);
}
function instrumentPairedOwner(rust){
 const source=base.instrumentOwner(rust);
 return one(source,'presentation_fixture_selected()||full_product_hot_proof()',
  'presentation_fixture_selected()||full_product_hot_proof()||paired_project_fixture_selected()')+`
fn paired_project_fixture_selected()->bool{
    cfg!(feature="top-ci")&&std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")&&
    std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")&&
    std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("mcp-peer-project")&&
    std::env::args_os().any(|arg|arg=="--paired-peer-product-proof")
}
`;
}
function instrumentPairedProduct(rust){
 let source=one(rust,'if app.config().identifier!="com.dk.datastudio.tauripreview"||',
  'let fixture_id=if phase=="mcp-peer-project"{"com.dk.datastudio.lanfollowerproof"}else{"com.dk.datastudio.tauripreview"};\n if app.config().identifier!=fixture_id||');
 source=one(source,'"mcp-peer-product"|"mcp-peer-product-reopen"','"mcp-peer-product"|"mcp-peer-product-reopen"|"mcp-peer-project"');
 return source;
}
function instrumentSeed(rust){return one(rust,'"mcp-peer-product" | "mcp-peer-product-reopen" if crate::mcp_peer_ipc::PeerHost::fixture_selected(app)? => ()',
 '"mcp-peer-product" | "mcp-peer-product-reopen" | "mcp-peer-project" if crate::mcp_peer_ipc::PeerHost::fixture_selected(app)? => ()');}
function stage(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Hosted Windows only.');
 const overlay=path.resolve(process.argv[2]),f='dist/tauri-web/src/generated/runtime/app.js';
 const conf=JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json','utf8')),main=conf.app.windows.find(row=>row.label==='main');
 if(main?.url!=='src/index.html'||main.visible!==false)throw Error('Unexpected main configuration');
 const newWindows=conf.app.windows.map(row=>row===main?{...row,title:'DKDS Disposable LAN Witness'}:row);
 fs.writeFileSync(overlay,JSON.stringify({identifier:APP_ID,app:{windows:newWindows}}),{flag:'wx'});
 fs.writeFileSync(f,instrumentPaired(fs.readFileSync(f,'utf8')));
 for(const [file,transform] of [
  ['src-tauri/src/main.rs',instrumentPairedMain],
  ['src-tauri/src/lan_project_native.rs',instrumentPairedOwner],
  ['src-tauri/src/mcp_peer_product.rs',instrumentPairedProduct],
  ['src-tauri/src/plugin_stage_ipc.rs',instrumentSeed],
 ])fs.writeFileSync(file,transform(fs.readFileSync(file,'utf8')));
 fs.copyFileSync(path.join(__dirname,'tauri-paired-project-native-witness.rs'),'src-tauri/src/lan_hosted_follower_witness.rs',fs.constants.COPYFILE_EXCL);
}
if(require.main===module)stage();
module.exports={instrumentPaired,instrumentPairedMain,instrumentPairedOwner,instrumentPairedProduct,instrumentSeed,APP_ID,PHASE};
