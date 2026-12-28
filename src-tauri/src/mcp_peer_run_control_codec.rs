//! Candidate only. Strict scoped MCP codec: no IO, listener, runtime or instrument
//! command. A caller must separately establish purpose/owner/recipe authorization.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use super::{Result, reject};

pub(super) const SELECTED:&str="dkts_selected_routine";
pub(super) const START:&str="dkts_start_selected_routine";
pub(super) const STOP:&str="dkts_stop_owned_run";
pub(super) const STATUS:&str="dkts_run_status";
const MAX_COUNT:u64=9_007_199_254_740_991;
const MAX_STEPS:usize=256;
const MAX_RESPONSE:usize=16384;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all="kebab-case")]
pub(crate) enum RoutineStep{DcSystem,DcPointByPoint,SmuTimeSystem}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all="kebab-case")]
pub(crate) enum Blocker{None,Unavailable,Busy,Unsaved,Unsupported,Disconnected,Interlock,ShutdownUnknown,ArchivePending,AuthorizationRequired,StaleSelection}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all="kebab-case")]
pub(crate) enum StopCapability{OwnedRunOnly,Unavailable}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct SelectedRoutine{
    pub selection_token:String,
    pub steps:Vec<RoutineStep>,
    pub loop_count:u16,
    pub can_start:bool,
    pub blocker:Blocker,
    pub stop_capability:StopCapability,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all="kebab-case")]
pub(crate) enum ReceiptState{Reserved,Committed,Running,Stopping,Terminal,Uncertain,Rejected}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all="kebab-case")]
pub(crate) enum Shutdown{NotApplicable,NotStarted,Pending,CommandsSent,Confirmed,Unknown,Failed}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all="kebab-case")]
pub(crate) enum Archive{NotApplicable,Pending,Archived,Failed}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all="kebab-case")]
pub(crate) enum Outcome{Completed,Stopped,Failed}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct Receipt{
    pub state:ReceiptState,
    pub outcome:Option<Outcome>,
    pub run_token:Option<String>,
    pub rows:Option<u64>,
    pub points:Option<u64>,
    pub shutdown:Shutdown,
    pub archive:Archive,
    pub stop_pending:bool,
    pub stop_requested:bool,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum RunLookup{RunToken(String),StartRequestId(String)}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Op{
    Init,Ping,List,SelectedRoutine,
    Start{request_id:String,selection_token:String},
    Stop{request_id:String,run_token:String},
    Status{lookup:RunLookup}
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Output{Selected(SelectedRoutine),Receipt(Receipt)}

fn token_ok(s:&str)->bool{s.len()==32&&s.bytes().any(|c|c!=b'0')&&s.bytes().all(|c|c.is_ascii_digit()||(b'a'..=b'f').contains(&c))}
fn token(v:&Value)->Option<String>{let s=v.as_str()?;token_ok(s).then(||s.to_owned())}
impl SelectedRoutine{
    pub(crate) fn checked(&self)->bool{
        token_ok(&self.selection_token)&&!self.steps.is_empty()&&self.steps.len()<=MAX_STEPS&&
        (1..=10000).contains(&self.loop_count)&&self.can_start==(self.blocker==Blocker::None)&&
        (!self.can_start||self.stop_capability==StopCapability::OwnedRunOnly)
    }
}
impl Receipt{
    pub(crate) fn checked(&self)->bool{
        self.run_token.as_ref().is_none_or(|s|token_ok(s))&&
        self.rows.is_none_or(|n|n<=MAX_COUNT)&&self.points.is_none_or(|p|p<=MAX_COUNT)&&
        (!matches!(self.state,ReceiptState::Running|ReceiptState::Stopping)||self.run_token.is_some())&&
        (self.state!=ReceiptState::Terminal||self.outcome.is_some())&&
        (matches!(self.state,ReceiptState::Terminal|ReceiptState::Uncertain)||self.outcome.is_none())&&
        (self.state!=ReceiptState::Rejected||(self.run_token.is_none()&&self.rows.is_none()&&self.points.is_none()&&self.shutdown==Shutdown::NotApplicable&&self.archive==Archive::NotApplicable&&!self.stop_pending&&!self.stop_requested))&&
        (!self.stop_pending||!self.stop_requested)&&
        (self.state!=ReceiptState::Terminal||self.run_token.is_some()&&self.rows.is_some()&&!matches!(self.archive,Archive::NotApplicable)&&!matches!(self.shutdown,Shutdown::NotApplicable|Shutdown::Pending)&&!self.stop_pending)
    }
}

fn fixed_token_schema()->Value{json!({"type":"string","minLength":32,"maxLength":32,"pattern":"^[0-9a-f]{32}$"})}
fn exact_schema(fields:&[&str])->Value{
    let properties:serde_json::Map<String,Value>=fields.iter().map(|k|((*k).to_owned(),fixed_token_schema())).collect();
    json!({"type":"object","required":fields,"properties":properties,"additionalProperties":false})
}
fn tool_list()->Value{
    let status=json!({"type":"object","oneOf":[exact_schema(&["runToken"]),exact_schema(&["startRequestId"])]});
    json!({"tools":[
        {"name":SELECTED,"description":"Read the already authorized selected saved routine's anonymous DC stage types, loop count, and readiness.","inputSchema":exact_schema(&[])},
        {"name":START,"description":"Request the exact locally authorized saved routine, using a stable request and selection token. No changes to the saved recipe.","inputSchema":exact_schema(&["requestId","selectionToken"])},
        {"name":STOP,"description":"Request stop only for a run owned by this scope. The resulting receipt does not guarantee physical shutdown.","inputSchema":exact_schema(&["requestId","runToken"])},
        {"name":STATUS,"description":"Read a bounded anonymous receipt by run token or original start request ID. No raw measurement data.","inputSchema":status}
    ]})
}

// Wire callers should use this bounded decoder before parse_op or validate,
// rather than a lossy Value parser that accepts duplicate object keys.
pub(super) fn decode_wire(bytes:&[u8])->Result<Value>{
    use serde::de::{self, Visitor, MapAccess, SeqAccess};
    struct Strict(Value);
    impl<'de> Deserialize<'de> for Strict{
        fn deserialize<D:serde::Deserializer<'de>>(d:D)->std::result::Result<Self,D::Error>{
            struct V;
            impl<'de> Visitor<'de> for V{
                type Value=Strict;
                fn expecting(&self,f:&mut std::fmt::Formatter<'_>)->std::fmt::Result{f.write_str("unambiguous JSON")}
                fn visit_bool<E:de::Error>(self,v:bool)->std::result::Result<Strict,E>{Ok(Strict(json!(v)))}
                fn visit_i64<E:de::Error>(self,v:i64)->std::result::Result<Strict,E>{Ok(Strict(json!(v)))}
                fn visit_u64<E:de::Error>(self,v:u64)->std::result::Result<Strict,E>{Ok(Strict(json!(v)))}
                fn visit_f64<E:de::Error>(self,v:f64)->std::result::Result<Strict,E>{serde_json::Number::from_f64(v).map(|n|Strict(Value::Number(n))).ok_or_else(||E::custom("invalid number"))}
                fn visit_str<E:de::Error>(self,v:&str)->std::result::Result<Strict,E>{Ok(Strict(Value::String(v.to_owned())))}
                fn visit_string<E:de::Error>(self,v:String)->std::result::Result<Strict,E>{Ok(Strict(Value::String(v)))}
                fn visit_none<E:de::Error>(self)->std::result::Result<Strict,E>{Ok(Strict(Value::Null))}
                fn visit_unit<E:de::Error>(self)->std::result::Result<Strict,E>{Ok(Strict(Value::Null))}
                fn visit_seq<A:SeqAccess<'de>>(self,mut a:A)->std::result::Result<Strict,A::Error>{
                    let mut out=Vec::new();while let Some(Strict(v))=a.next_element::<Strict>()?{out.push(v)}Ok(Strict(Value::Array(out)))
                }
                fn visit_map<A:MapAccess<'de>>(self,mut a:A)->std::result::Result<Strict,A::Error>{
                    let mut out=serde_json::Map::new();
                    while let Some((key,Strict(v)))=a.next_entry::<String,Strict>()?{
                        if out.insert(key,v).is_some(){return Err(de::Error::custom("duplicate object key"))}
                    }
                    Ok(Strict(Value::Object(out)))
                }
            }
            d.deserialize_any(V)
        }
    }
    if bytes.len()>32768{return Err(reject().into())}
    // Parse errors are not relayed as peer-visible error strings.
    serde_json::from_slice::<Strict>(bytes).map(|v|v.0).map_err(|_|reject().into())
}
fn id_ok(v:&Value)->bool{v.is_u64()||v.as_str().is_some_and(|s|!s.is_empty()&&s.len()<=64)}
pub(super) fn parse_op(v:&Value)->Option<Op>{
    let o=v.as_object()?;
    if o.keys().any(|k|!matches!(k.as_str(),"jsonrpc"|"id"|"method"|"params"))||v["jsonrpc"]!="2.0"||!id_ok(v.get("id")?){return None}
    let empty=|p:Option<&Value>|p.is_none_or(|p|p.as_object().is_some_and(|o|o.is_empty()));
    match v.get("method")?.as_str()?{
        "initialize"=>{
            let p=v.get("params")?.as_object()?;
            if p.len()!=3||!matches!(p.get("protocolVersion")?.as_str(),Some("2025-06-18"|"2025-11-25"))||!p.get("capabilities")?.is_object(){return None}
            let info=p.get("clientInfo")?.as_object()?;
            if info.keys().any(|k|!matches!(k.as_str(),"name"|"version"|"title"))||info.get("name")?.as_str()?.len()>100||info.get("version")?.as_str()?.len()>40||
                info.get("title").is_some_and(|v|v.as_str().is_none_or(|s|s.len()>100)){return None}
            Some(Op::Init)
        }
        "ping" if empty(v.get("params"))=>Some(Op::Ping),
        "tools/list" if empty(v.get("params"))=>Some(Op::List),
        "tools/call"=>{
            let p=v.get("params")?.as_object()?;
            if p.keys().any(|k|!matches!(k.as_str(),"name"|"arguments")){return None}
            let name=p.get("name")?.as_str()?;
            if name==SELECTED{return if empty(p.get("arguments")){Some(Op::SelectedRoutine)}else{None}}
            let args=p.get("arguments")?.as_object()?;
            match name{
                START if args.len()==2=>Some(Op::Start{request_id:token(args.get("requestId")?)?,selection_token:token(args.get("selectionToken")?)?}),
                STOP if args.len()==2=>Some(Op::Stop{request_id:token(args.get("requestId")?)?,run_token:token(args.get("runToken")?)?}),
                STATUS if args.len()==1=>{
                    let lookup=if let Some(v)=args.get("runToken"){RunLookup::RunToken(token(v)?)}else{RunLookup::StartRequestId(token(args.get("startRequestId")?)?)};
                    Some(Op::Status{lookup})
                }
                _=>None
            }
        }
        _=>None
    }
}
fn init(v:&Value)->Value{json!({"protocolVersion":v["params"]["protocolVersion"],"capabilities":{"tools":{"listChanged":false}},"serverInfo":{"name":"DKDS paired selected routine","version":"1"}})}
pub(super) fn rpc_error_request(v:&Value)->Value{
    let id=v.get("id").filter(|x|id_ok(x)).cloned().unwrap_or(Value::Null);
    let (code,msg)=if !v.is_object()||v["jsonrpc"]!="2.0"||id.is_null()||!v["method"].is_string(){(-32600,"Invalid request")}
        else if matches!(v["method"].as_str(),Some("initialize"|"ping"|"tools/list"|"tools/call")){(-32602,"Invalid scoped operation or parameters")}
        else{(-32601,"Only authorized selected-routine operations are available")};
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":msg}})
}
fn receipt_matches(op:&Op,r:&Receipt)->bool{
    // Bind replies about an explicit owned run to that exact opaque token.
    // For lookup by startRequestId, the native ledger must resolve ownership
    // and the association; the codec does not invent or recover it.
    let expected=match op{
        Op::Stop{run_token,..}|Op::Status{lookup:RunLookup::RunToken(run_token)}=>Some(run_token),
        _=>None
    };
    expected.is_none_or(|t|r.run_token.as_ref()==Some(t)||(r.state==ReceiptState::Rejected&&r.run_token.is_none()))
}
fn encoded(op:&Op,out:Output)->Result<Value>{
    let raw=match(op,out){
        (Op::SelectedRoutine,Output::Selected(s)) if s.checked()=>serde_json::to_value(s)?,
        (Op::Start{..}|Op::Stop{..}|Op::Status{..},Output::Receipt(r)) if r.checked()&&receipt_matches(op,&r)=>serde_json::to_value(r)?,
        _=>return Err(reject().into())
    };
    Ok(json!({"content":[{"type":"text","text":raw.to_string()}],"structuredContent":raw,"isError":false}))
}
pub(super) fn response(v:&Value,op:Op,out:Option<Output>)->Result<Value>{
    if parse_op(v).as_ref()!=Some(&op){return Err(reject().into())}
    let r=match op{
        Op::Init if out.is_none()=>init(v),Op::Ping if out.is_none()=>json!({}),Op::List if out.is_none()=>tool_list(),
        _=>encoded(&op,out.ok_or_else(reject)?)?
    };
    Ok(json!({"jsonrpc":"2.0","id":v["id"],"result":r}))
}
pub(super) fn validate(v:&Value,reply:&Value)->Result<()>{
    let op=parse_op(v).ok_or_else(reject)?;
    if reply.as_object().map_or(0,|o|o.len())!=3||reply.get("id")!=v.get("id")||reply["jsonrpc"]!="2.0"{return Err(reject().into())}
    let r=reply.get("result").ok_or_else(reject)?;
    let exact=match op{
        Op::Init=>*r==init(v),Op::Ping=>*r==json!({}),Op::List=>*r==tool_list(),
        _=>{
            if r.as_object().map_or(0,|o|o.len())!=3||r["isError"]!=false{return Err(reject().into())}
            let raw=r.get("structuredContent").ok_or_else(reject)?;
            let c=r["content"].as_array().filter(|a|a.len()==1).ok_or_else(reject)?;
            if c[0].as_object().map_or(0,|o|o.len())!=2||c[0]["type"]!="text"{return Err(reject().into())}
            let text=c[0]["text"].as_str().filter(|s|s.len()<=MAX_RESPONSE).ok_or_else(reject)?;
            // Deserialize text directly, not via Value, so duplicate keys are rejected.
            let typed=match op{
                Op::SelectedRoutine=>Output::Selected(serde_json::from_str::<SelectedRoutine>(text)?),
                _=>Output::Receipt(serde_json::from_str::<Receipt>(text)?)
            };
            // Canonical typed comparison also rejects omitted optional fields.
            let canonical=encoded(&op,typed)?;
            canonical["structuredContent"]==*raw&&serde_json::from_str::<Value>(text)?==*raw
        }
    };
    if !exact{return Err(reject().into())}Ok(())
}

#[cfg(test)]
mod tests{
    use super::*;
    const A:&str="0123456789abcdef0123456789abcdef";
    const B:&str="abcdef0123456789abcdef0123456789";
    fn call(name:&str,args:Value)->Value{json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":name,"arguments":args}})}
    fn selected()->SelectedRoutine{SelectedRoutine{selection_token:A.into(),steps:vec![RoutineStep::DcSystem,RoutineStep::DcPointByPoint],loop_count:2,can_start:true,blocker:Blocker::None,stop_capability:StopCapability::OwnedRunOnly}}
    fn receipt()->Receipt{Receipt{state:ReceiptState::Running,outcome:None,run_token:Some(B.into()),rows:Some(3),points:Some(8),shutdown:Shutdown::Pending,archive:Archive::Pending,stop_pending:false,stop_requested:false}}
    #[test]fn bounded_unambiguous_wire(){
        for bad in [br#"{"jsonrpc":"2.0","id":1,"id":2}"#.as_slice(),br#"{"params":{"arguments":{"runToken":"a","runToken":"b"}}}"#.as_slice(),br#"{}{}"#.as_slice()]{assert!(decode_wire(bad).is_err());}
        assert!(decode_wire(&vec![b' ';32769]).is_err());
        let v=call(STATUS,json!({"startRequestId":A}));assert_eq!(decode_wire(v.to_string().as_bytes()).unwrap(),v);
    }
    #[test]fn zero_tokens_rejected_and_not_started_is_distinct_terminal_evidence(){
        const ZERO:&str="00000000000000000000000000000000";
        for bad in [
            call(START,json!({"requestId":ZERO,"selectionToken":B})),
            call(START,json!({"requestId":A,"selectionToken":ZERO})),
            call(STOP,json!({"requestId":ZERO,"runToken":B})),
            call(STOP,json!({"requestId":A,"runToken":ZERO})),
            call(STATUS,json!({"runToken":ZERO})),
            call(STATUS,json!({"startRequestId":ZERO}))
        ]{assert!(parse_op(&bad).is_none())}
        let get=call(SELECTED,json!({}));
        let mut invalid=selected();invalid.selection_token=ZERO.into();
        assert!(response(&get,Op::SelectedRoutine,Some(Output::Selected(invalid))).is_err());
        let v=call(STATUS,json!({"startRequestId":A}));let op=parse_op(&v).unwrap();
        let mut terminal=receipt();
        terminal.state=ReceiptState::Terminal;terminal.outcome=Some(Outcome::Failed);
        terminal.shutdown=Shutdown::NotStarted;terminal.rows=Some(0);terminal.points=None;
        terminal.archive=Archive::Archived;
        let out=response(&v,op.clone(),Some(Output::Receipt(terminal.clone()))).unwrap();
        assert_eq!(out["result"]["structuredContent"]["shutdown"],"not-started");
        assert!(validate(&v,&out).is_ok());
        terminal.shutdown=Shutdown::NotApplicable;
        assert!(response(&v,op.clone(),Some(Output::Receipt(terminal.clone()))).is_err());
        terminal.shutdown=Shutdown::NotStarted;terminal.run_token=Some(ZERO.into());
        assert!(response(&v,op.clone(),Some(Output::Receipt(terminal))).is_err());
        let mut rejected=Receipt{state:ReceiptState::Rejected,outcome:None,run_token:None,rows:None,points:None,shutdown:Shutdown::NotApplicable,archive:Archive::NotApplicable,stop_pending:false,stop_requested:false};
        let valid=response(&v,op.clone(),Some(Output::Receipt(rejected.clone()))).unwrap();
        assert!(validate(&v,&valid).is_ok());
        rejected.shutdown=Shutdown::NotStarted;
        assert!(response(&v,op,Some(Output::Receipt(rejected))).is_err());
    }
    #[test]fn exact_requests_only(){
        let start=call(START,json!({"requestId":A,"selectionToken":B}));
        assert!(matches!(parse_op(&start),Some(Op::Start{..})));
        assert!(matches!(parse_op(&call(STOP,json!({"requestId":A,"runToken":B}))),Some(Op::Stop{..})));
        assert!(matches!(parse_op(&call(STATUS,json!({"runToken":B}))),Some(Op::Status{lookup:RunLookup::RunToken(_)})));
        assert!(matches!(parse_op(&call(STATUS,json!({"startRequestId":A}))),Some(Op::Status{lookup:RunLookup::StartRequestId(_)})));
        for bad in [
            call("kernel_call",json!({})),call(SELECTED,json!({"path":"private"})),call(START,json!({"requestId":A,"selectionToken":B,"params":{}})),
            call(START,json!({"requestId":A.to_uppercase(),"selectionToken":B})),call(STOP,json!({"requestId":A,"runId":B})),
            call(STATUS,json!({"runToken":A,"startRequestId":B})),call(STATUS,json!({})),call(START,json!({"requestId":"short","selectionToken":B})),
            json!({"jsonrpc":"2.0","id":1,"method":"resources/read","params":{"uri":"file:///private"}})
        ]{assert!(parse_op(&bad).is_none());assert!(!rpc_error_request(&bad).to_string().contains("private"))}
        let mut no_args=call(SELECTED,json!({}));no_args["params"].as_object_mut().unwrap().remove("arguments");
        assert_eq!(parse_op(&no_args),Some(Op::SelectedRoutine));
    }
    #[test]fn standard_metadata_and_fixed_tools(){
        for (v,op) in [
            (json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}),Op::Init),
            (json!({"jsonrpc":"2.0","id":1,"method":"ping"}),Op::Ping),(json!({"jsonrpc":"2.0","id":1,"method":"tools/list"}),Op::List)
        ]{let valid=response(&v,op.clone(),None).unwrap();assert!(validate(&v,&valid).is_ok());
          if op==Op::List{let mut bad=valid.clone();bad["result"]["tools"].as_array_mut().unwrap().push(json!({"name":"kernel_call"}));assert!(validate(&v,&bad).is_err());}}
        let actual=tool_list();let names:Vec<_>=actual["tools"].as_array().unwrap().iter().map(|v|v["name"].as_str().unwrap()).collect();
        assert_eq!(names,vec![SELECTED,START,STOP,STATUS]);
    }
    #[test]fn typed_response_rejects_private_and_inconsistent_fields(){
        let get=call(SELECTED,json!({}));let out=response(&get,Op::SelectedRoutine,Some(Output::Selected(selected()))).unwrap();
        assert!(validate(&get,&out).is_ok());
        let v=call(STATUS,json!({"runToken":B}));let op=parse_op(&v).unwrap();let r=response(&v,op,Some(Output::Receipt(receipt()))).unwrap();
        assert!(validate(&v,&r).is_ok());
        for field in ["file","path","name","projectId","runId","params","values","error"]{
            let mut bad=r.clone();bad["result"]["structuredContent"][field]=json!("private");
            bad["result"]["content"][0]["text"]=json!(bad["result"]["structuredContent"].to_string());
            assert!(validate(&v,&bad).is_err());
        }
        let mut bad=r.clone();bad["result"]["content"][0]["text"]=json!("{\"state\":\"running\",\"state\":\"running\"}");
        assert!(validate(&v,&bad).is_err());
        let mut bad=r.clone();bad["result"]["structuredContent"]["shutdown"]=json!("voltage confirmed safe");
        bad["result"]["content"][0]["text"]=json!(bad["result"]["structuredContent"].to_string());assert!(validate(&v,&bad).is_err());
        let mut confused=receipt();confused.run_token=Some(A.into());
        assert!(response(&v,parse_op(&v).unwrap(),Some(Output::Receipt(confused))).is_err());
        let mut bad=r.clone();bad["result"]["structuredContent"]["runToken"]=json!(A);
        bad["result"]["content"][0]["text"]=json!(bad["result"]["structuredContent"].to_string());assert!(validate(&v,&bad).is_err());
        let mut bad_selected=selected();bad_selected.loop_count=0;
        assert!(response(&get,Op::SelectedRoutine,Some(Output::Selected(bad_selected))).is_err());
    }
    #[test]fn exact_smu_time_system_projection_and_unchanged_v1_requests(){
        let get=call(SELECTED,json!({}));let mut r=selected();r.steps.push(RoutineStep::SmuTimeSystem);
        let out=response(&get,Op::SelectedRoutine,Some(Output::Selected(r))).unwrap();assert!(validate(&get,&out).is_ok());
        assert_eq!(out["result"]["structuredContent"]["steps"],json!(["dc-system","dc-point-by-point","smu-time-system"]));
        for wrong in ["smu-time-point-by-point","time","smu-time-list","retention","stress","pmu-time","kult"]{
            let mut bad=out.clone();bad["result"]["structuredContent"]["steps"][2]=json!(wrong);
            bad["result"]["content"][0]["text"]=json!(bad["result"]["structuredContent"].to_string());assert!(validate(&get,&bad).is_err());
        }
        let mut extra=out.clone();extra["result"]["structuredContent"]["program"]=json!({"voltage":1});extra["result"]["content"][0]["text"]=json!(extra["result"]["structuredContent"].to_string());assert!(validate(&get,&extra).is_err());
        for bad in [call(START,json!({"requestId":A,"selectionToken":B,"step":"smu-time-system"})),call(START,json!({"requestId":A,"selectionToken":B,"timeProgram":{}})),call(STOP,json!({"requestId":A,"runToken":B,"mode":"smu-time-system"}))]{assert!(parse_op(&bad).is_none());}
        assert!(parse_op(&call(START,json!({"requestId":A,"selectionToken":B}))).is_some());
    }

}
