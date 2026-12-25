'use strict';
const fs=require('node:fs'),path=require('node:path');
const APP_ID='com.dk.datastudio.lanfollowerproof';
const APP_URL='http://tauri.localhost/src/index.html?dkdsNativeOwner=1';
function replaceInFactory(runtime,id,needle,replacement){
 const rows=runtime.split('\n'),header='    '+JSON.stringify(id)+':function(module,exports,require){';
 const matches=rows.flatMap((row,i)=>row.replace(/\r$/,'')===header?[i]:[]);
 if(matches.length!==1)throw Error('Unique generated factory required: '+id);
 const begin=matches[0]+1;
 const end=rows.findIndex((row,i)=>i>=begin&&/^    \},?\r?$/.test(row));
 if(end<begin||rows.slice(begin,end).some(row=>!row.startsWith('      ')))throw Error('Unexpected Core factory framing: '+id);
 const source=rows.slice(begin,end).map(row=>row.slice(6).replace(/\r$/,''));
 const at=source.flatMap((row,i)=>row===needle?[i]:[]);
 if(at.length!==1)throw Error('Unique proof staging hook required: '+needle);
 source.splice(at[0],1,...replacement.split('\n'));
 rows.splice(begin,end-begin,...source.map(row=>'      '+row));
 return rows.join('\n');
}
// Hosted-only witness. It never polls privileged IPC, approves a share or
// exposes a URL, pair secret, error text, network interface or project data.
function pairProbe(){
 let loads=0,panel='idle',expected=0,applies=0,matched=false,apply='idle';
 const ready=()=>panel==='ready'&&loads===0;
 return Object.freeze({
  beginLoad(){loads++;},
  endLoad(){loads=Math.max(0,loads-1);},
  beginPanel(){panel='loading';expected=0;},
  endPanel(ok){panel=ok?'ready':'failed';},
  prepare(port){
   if(!ready()||!Number.isInteger(port)||port<49152||port>65535)return false;
   expected=port;return true;
  },
  beginApply(options){
   applies++;
   matched=expected!==0&&ready()&&options?.enabled===true&&options.noKey===false&&
    options.port===expected&&options.address==='127.0.0.1';
   apply='pending';
  },
  endApply(status){
   apply=status?.error?'failed':!status?.running?'stopped':
    !matched||status.port!==expected||status.bindAddress!=='127.0.0.1'||status.noKey!==false||
    !/^\d{4}$/.test(status.key||'')?'wrong-binding':'bound';
  },
  errorApply(){apply='failed';},
  read(){return {panel,loads:Math.min(loads,32),ready:ready(),prepared:expected!==0,
    applies:Math.min(applies,32),matched,apply};}
 });
}
function instrument(runtime){
 // Startup now creates its initial tab inside the fresh-project else
 // branch. Keep the synthetic witness inside that exact block after the
 // real mount, never in a hot-update restore or a different tab scope.
 const mount="  else{const initialTab=blankProjectTab('项目 1');state.projectTabs.push(initialTab);state.activeProjectTabId=initialTab.id;mountProjectTab(initialTab);}";
 let result=replaceInFactory(runtime,'app/startup',mount,mount.slice(0,-1)+`
  if(window===window.top&&location.href===${JSON.stringify(APP_URL)}){
    initialTab.title='Disposable LAN project';
    initialTab.pluginState['com.dkts.keithley-4200']={settings:{
      routines:[{id:'f',name:'Fixture workflow'}],
      pages:Array.from({length:35},(_,i)=>({id:'test-'+i,routineId:'f',name:'Fixture test '+i,
        template:i===34?'pmu-smu-hybrid':'smu-list-pulse'}))
    }};
    const store=state.artifactStore,D=window.DKDSData,rows=103;
    const specimen=(i)=>D.createTable({id:'proof-iv-'+i,name:'Synthetic I-V '+i,semanticType:'science.transport.iv',
      // Hosted-only canonical-shape fixture for the committed DKTS legacy
      // reader. No actual instrument, persisted user data or settings source.
      metadata:i===8?{fixtureOnly:true,instrument:'KI4200A',rawInstrumentResponse:true,
        acquisition:{provenance:'source',runId:'proof-run'},
        dktsRun:{provenance:'kxci-native-acquisition'},
        dktsScope:{pageId:'test-34',routineId:'f',pageName:'PRIVATE_CAPTURED_NAME',settingsSummary:'PRIVATE_CAPTURED_SETTINGS'}
      }:{importedSource:true,importerId:'flexible-text'},
      lineage:{producer:'builtin.flexible-import',role:'source',operation:'import'},
      columns:[
        {id:'voltage',key:i===8?'drainVoltageV':'Vd',unit:'V',role:'x',values:Array.from({length:rows},(_,n)=>i*1000+n)},
        {id:'current',key:i===8?'drainCurrentA':'Id',unit:'A',role:'y',values:Array.from({length:rows},(_,n)=>-(n+1))},
        {id:'serial-private',key:'sourceLine',unit:'',role:'index',name:'Hidden sentinel',metadata:{visibility:'private'},values:Array.from({length:rows},()=>663919)}
      ]});
    for(let i=0;i<9;i++)store.upsert(specimen(i));
    let advanced=false;
    Object.defineProperty(window,'__dkdsLanProofFixture',{value:Object.freeze({
      advance(){
        if(advanced||state.artifactStore!==store)return false;
        const buf=store.columnBuffer('proof-iv-8','voltage');
        if(!store.transactColumn(buf,v=>{v[102]=987654;}).changed)return false;
        store.upsert(specimen(9));advanced=true;return true;
      },
      snapshot(){
        if(state.artifactStore!==store)return null;
        const headers=store.listReadOnlyTableHeaders({limit:128}),tables=headers.filter(row=>row.id.startsWith('proof-iv-')).map(row=>({
          id:row.id,revision:row.revision,lifetime:row.lifetime,count:row.rowCount,fingerprint:store.fingerprint(row.id)
        }));
        const target=tables.find(row=>row.id==='proof-iv-8');
        const last=target?store.readColumnRangeByExactId(target.id,'voltage',{start:102,limit:1,revision:target.revision}):null;
        const sentinel=target?store.readColumnRangeByExactId(target.id,'serial-private',{start:102,limit:1,revision:target.revision}):null;
        return {revision:store.revision(),tables,last:last?.values?.[0],privateIntact:sentinel?.values?.[0]===663919};
      },
      settings(port){
        const panel=document.getElementById('lanWebPanel');
        if(!panel||panel.classList.contains('hidden')||!window.__dkdsLanPairProbe?.read().ready)return false;
        const addr=document.getElementById('lanWebBindAddress');
        if(!addr||![...addr.options].some(o=>o.value==='127.0.0.1')||!window.__dkdsLanPairProbe.prepare(port))return false;
        addr.value='127.0.0.1';
        document.getElementById('lanWebPort').value=String(port);
        document.getElementById('lanWebEnabled').checked=true;
        document.getElementById('lanWebNoKey').checked=false;
        return true;
      }
    })});
  }
  }`);
 const load='async function loadLanWebSettings(){';
 result=replaceInFactory(result,'app/foundation',load,[
  'Object.defineProperty(window,"__dkdsLanPairProbe",{value:('+pairProbe.toString()+')()});',
  'async function loadLanWebSettings(){',
  '  window.__dkdsLanPairProbe.beginLoad();',
  '  try{return await hostedProofLoadLanWebSettings();}',
  '  finally{window.__dkdsLanPairProbe.endLoad();}',
  '}',
  'async function hostedProofLoadLanWebSettings(){'
 ].join('\n'));
 const show='async function showLanWebPanel(){';
 result=replaceInFactory(result,'app/foundation',show,show+'\n  window.__dkdsLanPairProbe.beginPanel();');
 const panelFailure='  }catch(err){setStatus(`读取局域网网页版状态失败：${err?.message||err}`);}';
 result=replaceInFactory(result,'app/foundation',panelFailure,
  '    window.__dkdsLanPairProbe.endPanel(true);\n'+panelFailure.replace('catch(err){','catch(err){window.__dkdsLanPairProbe.endPanel(false);'));
 const apply='    const status=await api.lanWebSetSettings(options);';
 result=replaceInFactory(result,'app/floating-docks',apply,
  '    window.__dkdsLanPairProbe.beginApply(options);\n'+apply+'\n    window.__dkdsLanPairProbe.endApply(status);');
 const applyFailure='  }catch(error){setStatus(`局域网网页版启动失败：${error?.message||error}`);}';
 result=replaceInFactory(result,'app/floating-docks',applyFailure,
  applyFailure.replace('catch(error){','catch(error){window.__dkdsLanPairProbe.errorApply();'));
 result=replaceInFactory(result,'app/floating-docks','setTimeout(()=>{void checkUpdatesOnStartup();},2000);',
  '/* Hosted fixture: do not poll production update services. */');
 return result;
}
// Only the already-approved loopback URL is handed to a disposable
// explicit Edge profile. Production ShellExecute has its own independent
// proof and is deliberately not asserted by this stronger auth/data fixture.
function instrumentLauncher(rust) {
 const call='}else if let Err(error)=open_browser(&url) {';
 const grant='let mut url=service.approve_project(&session,read)?;';
 if(rust.split(call).length!==2||rust.split(grant).length!==2)throw Error('Unique local follower launch seam required');
 const proof=`
#[cfg(windows)]
fn launch_fixture_edge_for_follower(app: &AppHandle, url: &str) -> Result<(), String> {
    crate::startup_trace::mark("fixture-follower-launch-entered");
    let denied = || {
        crate::startup_trace::mark("fixture-follower-launch-refused");
        "Disposable follower launcher refused input.".to_owned()
    };
    if app.config().identifier != "com.dk.datastudio.lanfollowerproof"
        || std::env::var("GITHUB_ACTIONS").as_deref() != Ok("true")
        || std::env::var("RUNNER_ENVIRONMENT").as_deref() != Ok("github-hosted") { return Err(denied()); }
    let (port, tail)=url.strip_prefix("http://127.0.0.1:").and_then(|v|v.split_once('/')).ok_or_else(denied)?;
    let port: u16=port.parse().map_err(|_|denied())?;
    let token=tail.strip_prefix("desktop-project#view=").and_then(|v|v.strip_suffix("&mode=project")).ok_or_else(denied)?;
    if port<49152||token.len()!=48||!token.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){return Err(denied());}
    let root=std::fs::canonicalize(std::env::var_os("RUNNER_TEMP").ok_or_else(denied)?).map_err(|_|denied())?;
    if port.to_string()!=std::env::var("DKDS_FIXTURE_LAN_PORT").map_err(|_|denied())?{return Err(denied());}
    let safe_dir=|variable:&str,leaf:&str| {
        let raw=std::path::PathBuf::from(std::env::var_os(variable).ok_or_else(denied)?);
        if !raw.is_absolute()||raw.file_name().and_then(|n|n.to_str())!=Some(leaf){return Err(denied());}
        let exact=std::fs::canonicalize(&raw).map_err(|_|denied())?;
        if !exact.starts_with(&root)||exact==root||!exact.is_dir(){return Err(denied());}
        Ok((raw,exact))
    };
    let (profile,exact_profile)=safe_dir("DKDS_FIXTURE_EDGE_PROFILE","edge")?;
    let (roam,exact_roam)=safe_dir("DKDS_FIXTURE_EDGE_ROAM","edge-roaming")?;
    let (local,exact_local)=safe_dir("DKDS_FIXTURE_EDGE_LOCAL","edge-local")?;
    let (temp,exact_temp)=safe_dir("DKDS_FIXTURE_EDGE_TEMP","edge-temp")?;
    if [exact_roam,exact_local,exact_temp].iter().any(|row|row.parent()!=exact_profile.parent()){
        return Err(denied());
    }
    let edge=std::path::PathBuf::from(std::env::var_os("ProgramFiles(x86)").ok_or_else(denied)?)
        .join("Microsoft").join("Edge").join("Application").join("msedge.exe");
    if !edge.is_absolute()||!edge.is_file(){return Err(denied());}
    let mut profile_flag=std::ffi::OsString::from("--user-data-dir=");
    // The canonical extended Windows path was checked for containment, not
    // passed as argv: match the first browser's exact profile spelling.
    profile_flag.push(profile.as_os_str());
    crate::startup_trace::mark("fixture-follower-launch-validated");
    std::process::Command::new(edge).env("APPDATA",roam).env("LOCALAPPDATA",local)
        .env("TEMP",&temp).env("TMP",temp).arg(profile_flag).arg("--new-tab").arg(url)
        .spawn().map_err(|_|denied())?;
    crate::startup_trace::mark("fixture-follower-edge-spawned");
    Ok(())
}
`;
 return rust.replace(call,'}else if let Err(error)=launch_fixture_edge_for_follower(&app,&url) {')
  .replace(grant,grant+'\n                crate::startup_trace::mark("fixture-follower-grant-approved");')+proof;
}
function instrumentMain(rust){
 const newline=rust.includes('\r\n')?'\r\n':'\n';
 const module='mod lan_project_native;';
 // Anchor through the next attributed statement so a new branch cannot
 // accidentally be separated from its if by our hosted-only witness.
 const seam=[
  '            #[cfg(windows)]',
  '            if lan_project_native::selected() { lan_project_native::start(app.handle())?; }',
  '            else if activity_standard_owner::selected() { activity_standard_owner::start(app.handle())?; }',
  '            #[cfg(feature = "top-ci")]',
 ].join(newline);
 const replacement=seam.split(newline);
 replacement.splice(3,0,'            #[cfg(windows)]','            lan_hosted_follower_witness::start(app.handle())?;');
 if(rust.split(module).length!==2||rust.split(seam).length!==2||rust.includes('lan_hosted_follower_witness'))
  throw Error('Unique actual main/native owner source seams required');
 return rust.replace(module,[module,'#[cfg(windows)]','mod lan_hosted_follower_witness;'].join(newline))
   .replace(seam,replacement.join(newline));
}
function instrumentOwner(rust){
 const marker='pub(crate) struct NativeProjectOwner(';
 if(rust.split(marker).length!==2||rust.includes('hosted_fixture_document'))throw Error('Unique native owner witness seam required');
 return rust+`
pub(crate) fn hosted_fixture_document(app: &AppHandle) -> Option<Document> {
    if app.config().identifier!="com.dk.datastudio.lanfollowerproof" || !project_wide_selected() {
        return None;
    }
    app.state::<NativeProjectOwner>().inner().0.lock().ok()?.document.clone()
}
`;
}
function stage(){
 if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Hosted Windows only.');
 const overlay=path.resolve(process.argv[2]),f='dist/tauri-web/src/generated/runtime/app.js';
 const conf=JSON.parse(fs.readFileSync('src-tauri/tauri.conf.json','utf8'));
 const main=conf.app.windows.find(row=>row.label==='main');
 if(main?.url!=='src/index.html'||main.visible!==false)throw Error('Unexpected main configuration');
 const newWindows=conf.app.windows.map(row=>row===main?{...row,title:'DKDS Disposable LAN Witness'}:row);
 fs.writeFileSync(overlay,JSON.stringify({identifier:APP_ID,app:{windows:newWindows}}),{flag:'wx'});
 fs.writeFileSync(f,instrument(fs.readFileSync(f,'utf8')));
 const launcher='src-tauri/src/lan_web_ipc.rs';
 const mainRs='src-tauri/src/main.rs',owner='src-tauri/src/lan_project_native.rs';
 const fixtureRust='src-tauri/src/lan_hosted_follower_witness.rs';
 const patchedLauncher=instrumentLauncher(fs.readFileSync(launcher,'utf8'));
 const patchedMain=instrumentMain(fs.readFileSync(mainRs,'utf8'));
 const patchedOwner=instrumentOwner(fs.readFileSync(owner,'utf8'));
 fs.copyFileSync(path.join(__dirname,'../../../scripts/tauri-project-follower-native-witness.rs'),fixtureRust,fs.constants.COPYFILE_EXCL);
 fs.writeFileSync(launcher,patchedLauncher);
 fs.writeFileSync(mainRs,patchedMain);
 fs.writeFileSync(owner,patchedOwner);
}
if(require.main===module)stage();
module.exports={instrument,instrumentLauncher,instrumentMain,instrumentOwner,pairProbe};
