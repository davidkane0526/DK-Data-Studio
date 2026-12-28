use serde::Deserialize;use serde_json::{json,Value};use tauri::{AppHandle,State,WebviewWindow};
#[derive(Clone,Copy,Debug,Default,PartialEq,Eq,Deserialize)]
#[serde(rename_all="kebab-case")]
pub(crate) enum McpPurpose{#[default] Status,CurrentTest,SelectedRoutine}
impl McpPurpose{pub(crate) fn label(self)->&'static str{match self{Self::Status=>"status",Self::CurrentTest=>"current-test",Self::SelectedRoutine=>"selected-routine"}}}
#[derive(Deserialize)]#[serde(tag="action",rename_all="snake_case",deny_unknown_fields)]
pub(crate) enum Request{Status,Initialize,Pair{card:String},Revoke{peer:String,fingerprint:String,revision:u64},Start{peer:String,fingerprint:String,revision:u64,index:u32,address:String,port:u16},Stop,Query{peer:String,fingerprint:String,revision:u64,index:u32,address:String,target:String,port:u16},
McpStatus,McpRunRecovery{},McpRunRetireUnclaimed{},McpRunRecoverArchive{},McpRunCancelArchiveRecovery{},McpStart{peer:String,fingerprint:String,revision:u64,index:u32,address:String,port:u16,#[serde(default)]purpose:McpPurpose},
McpConnect{peer:String,fingerprint:String,revision:u64,index:u32,address:String,target:String,port:u16,#[serde(default)]purpose:McpPurpose},
McpStop,McpDisconnect,McpCopy}
impl Request{pub(crate) fn scoped_mcp(&self)->bool{matches!(self,Self::McpStatus|Self::McpStart{..}|Self::McpConnect{..}|Self::McpStop|Self::McpDisconnect|Self::McpCopy)}}
#[cfg(all(windows,feature="paired-peer"))]pub(crate) use crate::mcp_peer_challenge::PairedPeerHost as PeerHost;
#[cfg(not(all(windows,feature="paired-peer")))]#[derive(Default)]pub(crate) struct PeerHost;
#[cfg(not(all(windows,feature="paired-peer")))]impl PeerHost{pub(crate) fn invalidate(&self){}}
#[tauri::command]pub async fn paired_peer(app:AppHandle,window:WebviewWindow,host:State<'_,PeerHost>,request:Request)->Result<Value,String>{
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::McpClient)?;
    crate::local_main(&window)?;
    // Deliberately before pairing/identity state: diagnosis is only the
    // local main request and does not initialize, contact or authorize a peer.
    if matches!(&request,Request::McpRunRecovery{}){
        #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
        {return Ok(crate::mcp_peer_run_product::recovery_diagnostic(&app).await)}
        #[cfg(not(all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))]
        {return Err("本机不支持选定流程恢复诊断。".into())}
    }
    if matches!(&request,Request::McpRunRetireUnclaimed{}){
        #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
        {return crate::mcp_peer_run_product::retire_unclaimed_local(&app).await.map_err(|_|"未能结束当前工程的未领取预约。".into())}
        #[cfg(not(all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))]
        {return Err("本机不支持结束未领取预约。".into())}
    }
    if matches!(&request,Request::McpRunRecoverArchive{}){
        #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
        {return crate::mcp_peer_run_product::recover_archive_local(&app).await.map_err(|_|"原档案未能核实，历史待恢复状态保留。".into())}
        #[cfg(not(all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))]
        {return Err("本机不支持原档案恢复。".into())}
    }
    if matches!(&request,Request::McpRunCancelArchiveRecovery{}){
        #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
        {return crate::mcp_peer_run_product::cancel_archive_recovery_local(&app).map_err(|_|"未有可取消的档案核实。".into())}
        #[cfg(not(all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))]
        {return Err("本机不支持原档案恢复。".into())}
    }
    #[cfg(all(windows,feature="paired-peer"))]{return host.command(&app,&window,request).await;}#[cfg(not(all(windows,feature="paired-peer")))]{let _=(app,host,request);Ok(json!({"supported":false}))}}

#[cfg(all(windows,feature="top-ci",feature="paired-peer"))]
pub(crate) async fn product_fixture(app:&AppHandle,window:&WebviewWindow,probe:&str)->Result<Value,String>{use tauri::Manager;app.state::<PeerHost>().product_fixture(app,window,probe).await}

// Distinct fixed project operations. No arbitrary URL, host command,
// renderer-provided consent bit or generic remote dispatch.
#[derive(Deserialize)]
#[serde(tag="action",rename_all="snake_case",deny_unknown_fields)]
pub(crate) enum ProjectRequest {
    Status,
    Share{peer:String,fingerprint:String,revision:u64,index:u32,address:String,port:u16},
    Receive{peer:String,fingerprint:String,revision:u64,index:u32,address:String,target:String,port:u16},
    StopShare,
    CloseView,
    ReadIndex{offset:u64,revision:Option<u64>},
    ReadWorkflows{offset:u64,revision:Option<u64>},
    SelectTable{artifact_id:String,lifetime:u64,revision:u64},
    ReadRows{start:u64,limit:u8},
}
#[tauri::command]
pub async fn paired_project(app:AppHandle,window:WebviewWindow,host:State<'_,PeerHost>,request:ProjectRequest)->Result<Value,String>{
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::Other)?;
    crate::local_main(&window)?;
    #[cfg(all(windows,feature="paired-peer"))]
    {return host.project_command(&app,&window,request).await;}
    #[cfg(not(all(windows,feature="paired-peer")))]
    {let _=(app,host,request);Ok(json!({"supported":false}))}
}
#[cfg(test)]
mod project_request_tests {
    use super::*;
    #[test]
    fn mcp_purpose_is_explicit_and_does_not_accept_new_authority(){
        let base=r#"{"action":"mcp_start","peer":"p","fingerprint":"f","revision":1,"index":2,"address":"192.168.1.2","port":8769}"#;
        assert!(matches!(serde_json::from_str::<Request>(base).unwrap(),Request::McpStart{purpose:McpPurpose::Status,..}));
        for purpose in ["status","current-test","selected-routine"]{
            let mut value=serde_json::from_str::<Value>(base).unwrap();value["purpose"]=json!(purpose);
            assert!(matches!(serde_json::from_value::<Request>(value).unwrap(),Request::McpStart{purpose:actual,..} if actual.label()==purpose));
        }
        for (key,val) in [("purpose",json!("all")),("purpose",Value::Null),("project",json!("p")),("approved",json!(true)),("command",json!("read"))]{
            let mut value=serde_json::from_str::<Value>(base).unwrap();value[key]=val;
            assert!(serde_json::from_value::<Request>(value).is_err());
        }
    }
    #[test]
    fn local_recovery_diagnosis_does_not_accept_scope_or_peer_arguments(){
        let request=serde_json::from_str::<Request>(r#"{"action":"mcp_run_recovery"}"#).unwrap();
        assert!(matches!(&request,Request::McpRunRecovery{}));
        assert!(!request.scoped_mcp()); // handled only by local main IPC, not the peer handler
        for key in ["projectId","path","runToken","peer","approve","reset","clear","execute"]{
            let mut row=json!({"action":"mcp_run_recovery"});row[key]=json!("anything");
            assert!(serde_json::from_value::<Request>(row).is_err());
        }
    }
    #[test]
    fn local_unclaimed_retirement_cannot_accept_peer_or_recovery_identity(){
        let request=serde_json::from_str::<Request>(r#"{"action":"mcp_run_retire_unclaimed"}"#).unwrap();
        assert!(matches!(&request,Request::McpRunRetireUnclaimed{}));assert!(!request.scoped_mcp());
        for key in ["projectId","scopeId","path","runToken","peer","approve","reset","clear","execute","confirmed"]{
            let mut row=json!({"action":"mcp_run_retire_unclaimed"});row[key]=json!("anything");
            assert!(serde_json::from_value::<Request>(row).is_err());
        }
    }
    #[test]
    fn local_archive_recovery_and_cancel_accept_no_remote_identity_or_arguments(){
        for action in ["mcp_run_recover_archive","mcp_run_cancel_archive_recovery"]{
            let request=serde_json::from_value::<Request>(json!({"action":action})).unwrap();
            assert!(matches!(&request,Request::McpRunRecoverArchive{}|Request::McpRunCancelArchiveRecovery{}));
            assert!(!request.scoped_mcp());
            for key in ["projectId","scopeId","path","runToken","peer","proof","approve","reset","clear","execute","confirmed"]{
                let mut row=json!({"action":action});row[key]=json!("anything");
                assert!(serde_json::from_value::<Request>(row).is_err());
            }
        }
    }
    #[test]
    fn paired_project_ipc_has_only_exact_typed_requests(){
        assert!(matches!(serde_json::from_str::<ProjectRequest>(r#"{"action":"read_index","offset":0}"#).unwrap(),ProjectRequest::ReadIndex{offset:0,revision:None}));
        assert!(matches!(serde_json::from_str::<ProjectRequest>(r#"{"action":"read_rows","start":0,"limit":100}"#).unwrap(),ProjectRequest::ReadRows{start:0,limit:100}));
        assert!(matches!(serde_json::from_str::<ProjectRequest>(r#"{"action":"select_table","artifact_id":"iv","lifetime":1,"revision":2}"#).unwrap(),ProjectRequest::SelectTable{lifetime:1,revision:2,..}));
        for bad in [
            r#"{"action":"read","url":"http://127.0.0.1/mcp"}"#,
            r#"{"action":"shell","command":"cmd"}"#,
            r#"{"action":"read_rows","start":0,"limit":100,"artifact_id":"other"}"#,
            r#"{"action":"read_index","offset":0,"approved":true}"#,
            r#"{"action":"read_rows","start":-1,"limit":100}"#,
            r#"{"action":"read_rows","start":0,"limit":256}"#,
            r#"{"action":"share","peer":"p","fingerprint":"f","revision":1,"index":1,"address":"127.0.0.1","port":8768,"approved":true}"#,
        ]{assert!(serde_json::from_str::<ProjectRequest>(bad).is_err());}
    }
}
