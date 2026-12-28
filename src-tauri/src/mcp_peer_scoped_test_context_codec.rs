//! Typed current-test metadata only; no names, raw values or user files.
use super::{Result,reject};
use serde::{Deserialize,Serialize};
use serde_json::{json,Value};
pub(crate) const URI:&str="dkts://paired/current-test";
const MAX_COUNT:u64=9_007_199_254_740_991;
#[derive(Clone,Copy,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="kebab-case")]
pub(crate) enum Connection{Disconnected,Connecting,Connected,Error}
#[derive(Clone,Copy,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="kebab-case")]
pub(crate) enum TestKind{Iv,Dc,Transfer,Output,Dualgate,DualgateSync,Pund,Endurance,PeLoop,ProgErase,Retention,Arb,PmuSmuCorun,PmuSmuHybrid,PmuSmuInterleave,Time,SmuListPulse,Pulse,Cv,Stress,Bti,Hci,PmuSmuTimeline}
#[derive(Clone,Copy,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="kebab-case")]
pub(crate) enum RunState{Running,Stopping,Completed,Stopped,Failed}
#[derive(Clone,Copy,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="kebab-case")]
pub(crate) enum RunKind{Test,Routine}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct ActiveRun{pub state:RunState,pub kind:RunKind,pub rows:u64,pub points:Option<u64>}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub(crate) struct TestContext{pub schema:u8,pub version:String,pub connection:Connection,pub selected_test_kind:Option<TestKind>,pub active_run:Option<ActiveRun>,pub shutdown_unknown:bool}
impl TestContext{
    pub(crate) fn checked(&self)->bool{
        let pieces=self.version.split('.').collect::<Vec<_>>();
        self.schema==1&&pieces.len()==3&&pieces.iter().all(|s|s.parse::<u16>().ok().is_some_and(|n|n.to_string()==*s))&&
            self.active_run.as_ref().is_none_or(|r|r.rows<=MAX_COUNT&&r.points.is_none_or(|n|n<=MAX_COUNT))
    }
}
#[derive(Clone,Copy,PartialEq,Eq)]pub(super) enum Op{Init,Ping,List,Read}
pub(super) fn parse_op(v:&Value)->Option<Op>{
    let o=v.as_object()?;
    if o.keys().any(|k|!matches!(k.as_str(),"jsonrpc"|"id"|"method"|"params"))||v["jsonrpc"]!="2.0"||
        !v.get("id").is_some_and(|x|x.is_u64()||x.as_str().is_some_and(|s|!s.is_empty()&&s.len()<=64)){return None}
    let empty=||v.get("params").is_none_or(|p|p.as_object().is_some_and(|o|o.is_empty()));
    match v.get("method")?.as_str()?{
        "initialize" if super::scoped_status_codec::parse_op(v).is_some()=>Some(Op::Init),
        "ping" if empty()=>Some(Op::Ping),
        "resources/list" if empty()=>Some(Op::List),
        "resources/read" if v.get("params")?.as_object()?.len()==1&&v["params"]["uri"]==URI=>Some(Op::Read),
        _=>None
    }
}
fn init(v:&Value)->Value{json!({"protocolVersion":v["params"]["protocolVersion"],"capabilities":{"resources":{"subscribe":false,"listChanged":false}},"serverInfo":{"name":"DKDS paired current test","version":"1"}})}
fn list()->Value{json!({"resources":[{"uri":URI,"name":"Current test","mimeType":"application/json","description":"Read-only current test context, without names or measurement values."}]})}
pub(super) fn rpc_error_request(v:&Value)->Value{
    let id=v.get("id").filter(|x|x.is_u64()||x.as_str().is_some_and(|s|!s.is_empty()&&s.len()<=64)).cloned().unwrap_or(Value::Null);
    let (code,message)=if !v.is_object()||v["jsonrpc"]!="2.0"||id.is_null()||!v["method"].is_string(){(-32600,"Invalid request")}
        else if v["method"]=="resources/read"&&v["params"].as_object().is_some_and(|o|o.len()==1&&v["params"]["uri"].is_string()&&v["params"]["uri"]!=URI){(-32002,"Resource not found")}
        else if matches!(v["method"].as_str(),Some("initialize"|"ping"|"resources/list"|"resources/read")){(-32602,"Invalid parameters")}
        else{(-32601,"Only the paired current-test resource is available")};
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}
pub(super) fn response(v:&Value,op:Op,context:Option<TestContext>)->Result<Value>{
    let r=match op{
        Op::Init=>init(v),Op::Ping=>json!({}),Op::List=>list(),Op::Read=>{
            let context=context.filter(TestContext::checked).ok_or_else(reject)?;
            json!({"contents":[{"uri":URI,"mimeType":"application/json","text":serde_json::to_string(&context)?}]})
        }
    };
    Ok(json!({"jsonrpc":"2.0","id":v["id"],"result":r}))
}
pub(super) fn validate(v:&Value,reply:&Value)->Result<()>{
    let op=parse_op(v).ok_or_else(reject)?;
    if reply.as_object().map_or(0,|o|o.len())!=3||reply.get("id")!=v.get("id")||reply["jsonrpc"]!="2.0"{return Err(reject().into())}
    let r=reply.get("result").ok_or_else(reject)?;
    let exact=match op{
        Op::Init=>*r==init(v),Op::Ping=>*r==json!({}),Op::List=>*r==list(),Op::Read=>{
            let a=r["contents"].as_array().ok_or_else(reject)?;
            if r.as_object().map_or(0,|o|o.len())!=1||a.len()!=1||a[0].as_object().map_or(0,|o|o.len())!=3||
                a[0]["uri"]!=URI||a[0]["mimeType"]!="application/json"{return Err(reject().into())}
            let text=a[0]["text"].as_str().filter(|s|s.len()<=1024).ok_or_else(reject)?;
            let typed:TestContext=serde_json::from_str(text)?;
            // Canonical shape rejects absent optional fields and duplicate keys.
            typed.checked()&&serde_json::from_str::<Value>(text)?==serde_json::to_value(typed)?
        }
    };
    if !exact{return Err(reject().into())}Ok(())
}
#[cfg(test)]mod tests{
    use super::*;
    fn read()->Value{json!({"jsonrpc":"2.0","id":1,"method":"resources/read","params":{"uri":URI}})}
    fn sample()->TestContext{TestContext{schema:1,version:"0.8.284".into(),connection:Connection::Connected,selected_test_kind:Some(TestKind::Dc),active_run:Some(ActiveRun{state:RunState::Running,kind:RunKind::Test,rows:3,points:Some(8)}),shutdown_unknown:false}}
    #[test]fn strict_resource_only_and_exact_fields(){
        let v=read();let r=response(&v,Op::Read,Some(sample())).unwrap();assert!(validate(&v,&r).is_ok());
        for key in ["serial","projectName","testName","path","values","authorization","ip"]{
            let mut raw=serde_json::to_value(sample()).unwrap();raw[key]=json!("private");let mut bad=r.clone();bad["result"]["contents"][0]["text"]=json!(raw.to_string());assert!(validate(&v,&bad).is_err());
        }
        let mut other=v.clone();other["params"]["uri"]=json!("file:///private");assert!(parse_op(&other).is_none());assert_eq!(rpc_error_request(&other)["error"]["code"],-32002);
        other=v.clone();other["params"]["extra"]=json!(true);assert!(parse_op(&other).is_none());assert_eq!(rpc_error_request(&other)["error"]["code"],-32602);
        other=v.clone();other["method"]=json!("tools/call");assert!(parse_op(&other).is_none());
        let mut raw=serde_json::to_value(sample()).unwrap();raw["activeRun"]["points"]=json!(-1);let mut bad=r.clone();bad["result"]["contents"][0]["text"]=json!(raw.to_string());assert!(validate(&v,&bad).is_err());
    }
}
