use serde_json::{json,Value};use tauri::{AppHandle,State,WebviewWindow};
pub(crate) use crate::mcp_peer_requests::{Request,ProjectRequest};
#[cfg(all(windows,feature="paired-peer"))]pub(crate) use crate::mcp_peer_challenge::PairedPeerHost as PeerHost;
#[cfg(not(all(windows,feature="paired-peer")))]#[derive(Default)]pub(crate) struct PeerHost;
#[cfg(not(all(windows,feature="paired-peer")))]impl PeerHost{pub(crate) fn invalidate(&self){}}
#[tauri::command]pub async fn paired_peer(app:AppHandle,window:WebviewWindow,host:State<'_,PeerHost>,request:Request)->Result<Value,String>{
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::McpClient)?;
    crate::local_main(&window)?;#[cfg(all(windows,feature="paired-peer"))]{return host.command(&app,&window,request).await;}#[cfg(not(all(windows,feature="paired-peer")))]{let _=(app,host,request);Ok(json!({"supported":false}))}}

#[cfg(all(windows,feature="top-ci",feature="paired-peer"))]
pub(crate) async fn product_fixture(app:&AppHandle,window:&WebviewWindow,probe:&str)->Result<Value,String>{use tauri::Manager;app.state::<PeerHost>().product_fixture(app,window,probe).await}

#[tauri::command]
pub async fn paired_project(app:AppHandle,window:WebviewWindow,host:State<'_,PeerHost>,request:ProjectRequest)->Result<Value,String>{
    crate::local_main(&window)?;
    #[cfg(all(windows,feature="paired-peer"))]
    {return host.project_command(&app,&window,request).await;}
    #[cfg(not(all(windows,feature="paired-peer")))]
    {let _=(app,host,request);Ok(json!({"supported":false}))}
}
