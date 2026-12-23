//! Hosted full-catalog signed product E2E data source only. Compiled solely
//! by official-hot-main-proof. It cannot run hot transport, grant native
//! leases, bypass the actual native approval dialog, or address a device.
use std::{path::{Path,PathBuf},fs,io::Read};
use tauri::{AppHandle,Manager,WebviewWindow};
use serde_json::{Value,json};
const APP:&str="studio.dk.test.tauripreview";
pub(crate) fn selected(app:&AppHandle)->bool{
 app.config().identifier==APP&&std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")&&
 std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")&&
 std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("native-main-hot-product-e2e")
}
pub(crate) fn root(app:&AppHandle)->Result<PathBuf,String>{
 if !selected(app){return Err("Hosted full product proof disabled".into());}
 let root=fs::canonicalize(crate::plugin_stage_ipc::installed_dir(app)?).map_err(|e|e.to_string())?;
 let runner=fs::canonicalize(std::env::var_os("RUNNER_TEMP").ok_or("Hosted runner root absent")?).map_err(|e|e.to_string())?;
 if !root.starts_with(&runner)||root.file_name().and_then(|n|n.to_str())!=Some("native-zip-fixture")||
   !root.parent().and_then(Path::file_name).and_then(|n|n.to_str()).is_some_and(|n|n.starts_with("dkds-signed-connected-main-proof-")){return Err("Hosted product proof isolated root mismatch".into());}
 crate::plugin_stage::ordinary_dir(&root)?;Ok(root)
}
pub(crate) fn connected(app:&AppHandle)->bool{selected(app)&&std::env::var("DKDS_PRODUCT_E2E_CONNECTED").as_deref()==Ok("1")}
fn read(app:&AppHandle,name:&str,max:u64)->Result<Vec<u8>,String>{
 let path=root(app)?.join(name);let m=fs::symlink_metadata(&path).map_err(|e|e.to_string())?;
 use std::os::windows::fs::MetadataExt;
 if m.file_attributes()&0x400!=0||!m.is_file()||m.file_type().is_symlink()||m.len()==0||m.len()>max{return Err("Hosted proof input not ordinary bounded file".into());}
 let mut bytes=Vec::with_capacity(m.len() as usize);fs::File::open(path).map_err(|e|e.to_string())?.take(max+1).read_to_end(&mut bytes).map_err(|e|e.to_string())?;
 if bytes.len()!=m.len() as usize{return Err("Hosted proof source changed".into());}Ok(bytes)
}
pub(crate) fn record(app:&AppHandle)->Result<Vec<u8>,String>{
 let v=read(app,"proof-feed-version.txt",32)?;
 let file=match std::str::from_utf8(&v).map_err(|_|"Hosted signed proof feed version invalid")?.trim(){
  "0.8.265"=>"signed-candidate.json","0.8.266"=>"signed-candidate-266.json",_=>return Err("Hosted signed proof feed version unknown".into())
 };
 read(app,file,30*1024*1024)
}
pub(crate) fn interrupt(app:&AppHandle,phase:&str){
 if !selected(app)||root(app).is_err()||std::env::var("DKDS_PRODUCT_E2E_INTERRUPT").as_deref()!=Ok(phase){return;}
 if crate::main_hot_product_fixture::device_operation_count(app)!=0{return;}
 match phase{"before-native"=>{println!("PRODUCT_MAIN_E2E crash-before-native-authority");std::process::exit(77)},"after-native"=>{println!("PRODUCT_MAIN_E2E crash-after-native-authority-before-ui-delivery");std::process::exit(78)},_=>()}
}
pub(crate) async fn report(app:AppHandle,w:WebviewWindow,op:&str,request:Value)->Result<Value,String>{
 if op=="lan-owner"{println!("PRODUCT_MAIN_E2E native LAN report entered");}
 root(&app)?;
 if w.label()!="main"||!w.url().is_ok_and(|u|u.path()=="/src/index.html"&&matches!((u.scheme(),u.host_str()),("tauri",Some("localhost"))|("http"|"https",Some("tauri.localhost")))&&u.port().is_none()&&u.username().is_empty()&&u.password().is_none()){return Err("Hosted product proof report window refused".into());}
 match op{
  "simulator-endpoint" if connected(&app)=>{let peer=app.state::<crate::device_fixture::Fixture>().peer();Ok(json!({"host":"127.0.0.1","port":peer.port()}))},
  "simulator-arm-delay" if connected(&app)=>Ok(json!(app.state::<crate::device_fixture::Fixture>().arm_connected_delay())),
  "simulator-stats" if connected(&app)=>{let mut row=app.state::<crate::device_fixture::Fixture>().connected_witness();row["nativeUnbound"]=json!(app.state::<crate::connectivity_hot_idle::Gate>().unbound_live());Ok(row)},
  "repeat-retry-ready" if connected(&app)=>{
    if request["currentVersion"]!="0.8.265"||request["pendingVersion"]!="0.8.266"{return Err("Hosted repeated retry exact versions refused".into());}
    let ids=app.state::<crate::tcp_runtime::TcpRuntime>().owner_session_ids("desktop")?;
    let stats=app.state::<crate::device_fixture::Fixture>().connected_witness();
    if ids.len()!=1||request["sessionId"].as_str()!=Some(ids[0].as_str())||stats["accepted"]!=1||stats["active"]!=1||stats["rejected"]!=0{return Err("Hosted repeat retry original native simulator session changed".into());}
    Ok(json!(crate::main_hot_official_host::proof_pending_idle(&app,"0.8.265","0.8.266")))
  },
  "lan-scope"=>crate::lan_project_native::hot_projection_witness(&w).await,
  "lan-owner"=>{println!("PRODUCT_MAIN_E2E native LAN witness requested");if w.url().map_err(|e|e.to_string())?.as_str()!=crate::lan_project_native::TARGET{return Err("Actual native sharing base URL absent".into());}Ok(json!(crate::lan_project_native::hot_document_witness(&app).ok_or("Native COM sharing document not attested")?))},
  "trace"=>{println!("PRODUCT_MAIN_E2E {}",request["message"].as_str().unwrap_or("").chars().take(300).collect::<String>());Ok(json!(true))},
  "failure"=>{eprintln!("FAIL actual product route: {}",request["message"].as_str().unwrap_or("").chars().take(600).collect::<String>());app.exit(1);Ok(json!(false))},
  "proof-complete"=>{
    if connected(&app){
      if request["workspaceVerified"]!=true||!crate::lan_project_native::hot_document_attested(&app)||crate::lan_project_native::hot_zero_other(&app)?!=0{return Err("Actual connected product workspace/LAN witness absent".into());}
      let status=crate::main_hot_official_host::public_status(&app).ok_or("Actual connected terminal status unavailable")?;
      let(version,digest)=crate::official_dkts_plugin::current_signed_main_identity(&app)?;
      let stats=app.state::<crate::device_fixture::Fixture>().connected_witness();
      let ids=app.state::<crate::tcp_runtime::TcpRuntime>().owner_session_ids("desktop")?;
      if status.state!=crate::main_hot_status::Status::Applied||status.current_version!=version||status.pending_version.is_some()||ids.len()!=1||request["sessionId"].as_str()!=Some(ids[0].as_str())||stats["accepted"]!=1||stats["active"]!=1||stats["rejected"]!=0||stats["inventories"].as_u64().unwrap_or(0)==0{return Err("Actual product connected same socket/terminal native witness missing".into());}
      if version=="0.8.265"&&digest=="4dd782a8975724bd7d70477658f236bdfa94a18eff87424c0c62b15f1e2d3870"{
         let feed=root(&app)?.join("proof-feed-version.txt");if read(&app,"proof-feed-version.txt",32)?!=b"0.8.265"{return Err("Hosted repeated signed feed changed".into());}
         fs::write(feed,b"0.8.266").map_err(|e|e.to_string())?;
         println!("PASS actual full product connected native publication same existing one local simulator socket");
         return Ok(json!({"next":{"pendingVersion":"0.8.266","packageDigest":"4f4dc942a780a284fd659204cb0deacb20d6dbf5660c60a692dee6f35354b015"}}));
      }
      if version=="0.8.266"&&digest=="4f4dc942a780a284fd659204cb0deacb20d6dbf5660c60a692dee6f35354b015"{
         println!("PASS actual full product connected native publication same existing one local simulator socket");
         println!("PASS actual full product repeated connected signed update, all tabs and native LAN projection preserved");app.exit(0);return Ok(json!(true))
      }
      return Err("Actual connected product exact signed successor differs".into());
    }
    if request["workspaceVerified"]!=true||request["noDeviceOperations"]!=true||!crate::lan_project_native::hot_document_attested(&app)||crate::lan_project_native::hot_zero_other(&app)?!=0||crate::main_hot_product_fixture::device_operation_count(&app)!=0{return Err("Full product actual workspace/device witness absent".into());}
    let mode=std::env::var("DKDS_PRODUCT_E2E_MODE").unwrap_or_else(|_|"normal".into());
    let(version,digest)=match mode.as_str(){
       "normal"|"recover-selected"=>("0.8.265","4dd782a8975724bd7d70477658f236bdfa94a18eff87424c0c62b15f1e2d3870"),
       "recover-old"=>("0.8.264","a14a6c642f1f383c56238f0594f81198ca567ad27abf3b096cf45ef762adfa1c"),
       "promote"=>("0.8.266","4f4dc942a780a284fd659204cb0deacb20d6dbf5660c60a692dee6f35354b015"),
       _=>return Err("Hosted product proof mode unknown".into())
    };
    if mode=="normal"{
       let status=crate::main_hot_official_host::public_status(&app).ok_or("Actual product native status unknown")?;
       if status.state!=crate::main_hot_status::Status::Applied||status.current_version!=version||status.pending_version.is_some(){return Err("Actual product terminal UI ACK not attested".into());}
    }
    if crate::main_hot_transaction::Transaction::interrupted(&root(&app)?)?.is_some(){return Err("Actual product durable visible recovery remains incomplete".into());}
    let(v,d)=crate::official_dkts_plugin::proof_current_runtime_identity(&app)?;
    if v!=version||d!=digest{return Err("Actual product native selected runtime differs".into());}
    if mode=="normal"{println!("PASS actual full product official signed hot transport + visible UI + no device operations");}
    else{println!("PASS actual full product higher app {mode} exact selected runtime and no device operations");}
    app.exit(0);Ok(json!(true))
  },
  _=>Err("Hosted proof reporting command not allowed".into()),
 }
}
