//! Fixed shared paired device and project requests. No host runtime, generic dispatch,
//! renderer approval bit, arbitrary URL, shell, file path or instrument operation.
use serde::Deserialize;
#[derive(Deserialize)]#[serde(tag="action",rename_all="snake_case",deny_unknown_fields)]
pub(crate) enum Request{Status{},Initialize{},Pair{card:String},Revoke{peer:String,fingerprint:String,revision:u64},Start{peer:String,fingerprint:String,revision:u64,index:u32,address:String,port:u16},Stop{},Query{peer:String,fingerprint:String,revision:u64,index:u32,address:String,target:String,port:u16}}

// Distinct fixed project operations. No arbitrary URL, host command,
// renderer-provided consent bit or generic remote dispatch.
#[derive(Deserialize)]
#[serde(tag="action",rename_all="snake_case",deny_unknown_fields)]
pub(crate) enum ProjectRequest {
    Status{},
    Share{peer:String,fingerprint:String,revision:u64,index:u32,address:String,port:u16},
    Receive{peer:String,fingerprint:String,revision:u64,index:u32,address:String,target:String,port:u16},
    StopShare{},
    CloseView{},
    ReadIndex{offset:u64,revision:Option<u64>},
    ReadWorkflows{offset:u64,revision:Option<u64>},
    SelectTable{artifact_id:String,lifetime:u64,revision:u64},
    ReadRows{start:u64,limit:u8},
}

#[cfg(test)]
mod project_request_tests {
    use super::*;
    #[test]
    fn paired_project_ipc_has_only_exact_typed_requests(){
        assert!(matches!(serde_json::from_str::<ProjectRequest>(r#"{"action":"status"}"#).unwrap(),ProjectRequest::Status{}));
        assert!(matches!(serde_json::from_str::<ProjectRequest>(r#"{"action":"stop_share"}"#).unwrap(),ProjectRequest::StopShare{}));
        assert!(matches!(serde_json::from_str::<ProjectRequest>(r#"{"action":"close_view"}"#).unwrap(),ProjectRequest::CloseView{}));
        assert!(matches!(serde_json::from_str::<ProjectRequest>(r#"{"action":"read_index","offset":0}"#).unwrap(),ProjectRequest::ReadIndex{offset:0,revision:None}));
        assert!(matches!(serde_json::from_str::<ProjectRequest>(r#"{"action":"read_rows","start":0,"limit":100}"#).unwrap(),ProjectRequest::ReadRows{start:0,limit:100}));
        assert!(matches!(serde_json::from_str::<ProjectRequest>(r#"{"action":"select_table","artifact_id":"iv","lifetime":1,"revision":2}"#).unwrap(),ProjectRequest::SelectTable{lifetime:1,revision:2,..}));
        for (label,bad) in [
            ("unknown read URL",r#"{"action":"read","url":"http://127.0.0.1/mcp"}"#),
            ("status extra URL",r#"{"action":"status","url":"http://other"}"#),
            ("stop share approval",r#"{"action":"stop_share","approved":true}"#),
            ("close view extra path",r#"{"action":"close_view","path":"C:/other"}"#),
            ("unknown shell",r#"{"action":"shell","command":"cmd"}"#),
            ("rows extra artifact",r#"{"action":"read_rows","start":0,"limit":100,"artifact_id":"other"}"#),
            ("index approval",r#"{"action":"read_index","offset":0,"approved":true}"#),
            ("negative row start",r#"{"action":"read_rows","start":-1,"limit":100}"#),
            ("oversized row limit",r#"{"action":"read_rows","start":0,"limit":256}"#),
            ("share approval",r#"{"action":"share","peer":"p","fingerprint":"f","revision":1,"index":1,"address":"127.0.0.1","port":8768,"approved":true}"#),
        ]{assert!(serde_json::from_str::<ProjectRequest>(bad).is_err(),"invalid project shape accepted: {label}");}
    }
}

#[cfg(test)]
mod peer_request_tests {
    use super::*;
    #[test]
    fn paired_card_and_exact_selection_requests_reject_other_authority(){
        assert!(matches!(serde_json::from_str::<Request>(r#"{"action":"status"}"#).unwrap(),Request::Status{}));
        assert!(matches!(serde_json::from_str::<Request>(r#"{"action":"initialize"}"#).unwrap(),Request::Initialize{}));
        assert!(matches!(serde_json::from_str::<Request>(r#"{"action":"stop"}"#).unwrap(),Request::Stop{}));
        assert!(matches!(serde_json::from_str::<Request>(r#"{"action":"pair","card":"public"}"#).unwrap(),Request::Pair{..}));
        assert!(matches!(serde_json::from_str::<Request>(r#"{"action":"revoke","peer":"p","fingerprint":"f","revision":2}"#).unwrap(),Request::Revoke{revision:2,..}));
        for (label,bad) in [
            ("pair approval",r#"{"action":"pair","card":"public","approved":true}"#),
            ("initialize path",r#"{"action":"initialize","path":"C:/other"}"#),
            ("status URL",r#"{"action":"status","url":"http://other"}"#),
            ("stop approval",r#"{"action":"stop","approved":true}"#),
            ("unknown shell",r#"{"action":"shell","command":"cmd"}"#),
            ("query URL",r#"{"action":"query","peer":"p","fingerprint":"f","revision":1,"index":1,"address":"10.0.0.1","target":"10.0.0.2","port":8767,"url":"http://other"}"#),
        ]{assert!(serde_json::from_str::<Request>(bad).is_err(),"invalid peer shape accepted: {label}");}
    }
}
