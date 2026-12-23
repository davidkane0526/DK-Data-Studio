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
pub(crate) fn report(app:AppHandle,w:WebviewWindow,op:&str,request:Value)->Result<Value,String>{
 if op=="lan-owner"{println!("PRODUCT_MAIN_E2E native LAN report entered");}
 root(&app)?;
 if w.label()!="main"||!w.url().is_ok_and(|u|u.path()=="/src/index.html"&&matches!((u.scheme(),u.host_str()),("tauri",Some("localhost"))|("http"|"https",Some("tauri.localhost")))&&u.port().is_none()&&u.username().is_empty()&&u.password().is_none()){return Err("Hosted product proof report window refused".into());}
 match op{
  "lan-owner"=>{println!("PRODUCT_MAIN_E2E native LAN witness requested");if w.url().map_err(|e|e.to_string())?.as_str()!=crate::lan_project_native::TARGET{return Err("Actual native sharing base URL absent".into());}Ok(json!(crate::lan_project_native::hot_document_witness(&app).ok_or("Native COM sharing document not attested")?))},
  "trace"=>{println!("PRODUCT_MAIN_E2E {}",request["message"].as_str().unwrap_or("").chars().take(300).collect::<String>());Ok(json!(true))},
  "failure"=>{eprintln!("FAIL actual product route: {}",request["message"].as_str().unwrap_or("").chars().take(600).collect::<String>());app.exit(1);Ok(json!(false))},
  "proof-complete"=>{
    if request["workspaceVerified"]!=true||request["noDeviceOperations"]!=true||!crate::lan_project_native::hot_document_attested(&app)||crate::lan_project_native::hot_zero_other(&app)?!=0||crate::main_hot_product_fixture::device_operation_count(&app)!=0{return Err("Full product actual workspace/device witness absent".into());}
    let status=crate::main_hot_official_host::public_status(&app).ok_or("Actual product native status unknown")?;
    if status.state!=crate::main_hot_status::Status::Applied||status.current_version!="0.8.265"||status.pending_version.is_some(){return Err("Actual product terminal UI ACK not attested".into());}
    let(v,d)=crate::official_dkts_plugin::current_signed_main_identity(&app)?;
    if v!="0.8.265"||d!="4dd782a8975724bd7d70477658f236bdfa94a18eff87424c0c62b15f1e2d3870"{return Err("Actual product native signed selector differs".into());}
    println!("PASS actual full product official signed hot transport + visible UI + no device operations");app.exit(0);Ok(json!(true))
  },
  _=>Err("Hosted proof reporting command not allowed".into()),
 }
}
