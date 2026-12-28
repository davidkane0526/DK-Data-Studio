//! Strict one-tool read-only codec shared by the independent opt-in native
//! paired MCP transport and isolated tests. This codec owns no listener, IPC,
//! menu, generic dispatch or file operations. Existing status pairing cannot
//! authorize the distinct purpose-specific transport.
use super::{Result,reject,endpoint::StatusCache};
use crate::mcp_http;
use serde_json::{json,Value};
pub(super) const TOOL:&str="dkts_connection_status";
fn tool_list()->Value {
    json!({"tools":[{"name":TOOL,"description":"Read the paired DKTS version and whether it is connected. No instrument operation.",
           "inputSchema":{"type":"object","properties":{},"additionalProperties":false}}]})
}
#[derive(Clone,Copy,PartialEq,Eq)]
pub(super) enum Op{Init,Ping,List,Status}
fn error(id:Value,code:i32,message:&str)->Value{json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})}
pub(super) fn rpc_error_request(v:&Value)->Value{error(v.get("id").cloned().unwrap_or(Value::Null),-32601,"This paired connection permits only DKTS connection status")}
fn id_ok(v:&Value)->bool{v.is_u64()||v.as_str().is_some_and(|s|!s.is_empty()&&s.len()<=64)}
pub(super) fn parse_op(v:&Value)->Option<Op>{
    let obj=v.as_object()?;if v.get("jsonrpc")?.as_str()!=Some("2.0") || !id_ok(v.get("id")?) || obj.keys().any(|k|!matches!(k.as_str(),"jsonrpc"|"method"|"id"|"params")){return None}
    let empty=|p:Option<&Value>|p.is_none_or(|p|p.as_object().is_some_and(|o|o.is_empty()));
    match v.get("method")?.as_str()?{
        "initialize"=>{
            let p=v.get("params")?.as_object()?;
            if p.len()!=3||!matches!(p.get("protocolVersion")?.as_str(),Some(mcp_http::VERSION|"2025-11-25"))||!p.get("capabilities")?.is_object(){return None}
            let info=p.get("clientInfo")?.as_object()?;if info.keys().any(|k|!matches!(k.as_str(),"name"|"version"|"title"))||info.get("name")?.as_str()?.len()>100||info.get("version")?.as_str()?.len()>40||info.get("title").is_some_and(|v|v.as_str().is_none_or(|s|s.len()>100)){return None}
            Some(Op::Init)
        }
        "ping" if empty(v.get("params"))=>Some(Op::Ping),
        "tools/list" if empty(v.get("params"))=>Some(Op::List),
        "tools/call"=>{
            let p=v.get("params")?.as_object()?;
            // MCP 2025-06-18 tools/call arguments is optional for a no-argument tool.
            // An omitted or exactly empty object still grants no parameters.
            if p.keys().any(|k|!matches!(k.as_str(),"name"|"arguments"))||p.get("name")?.as_str()!=Some(TOOL)||!empty(p.get("arguments")){return None}
            Some(Op::Status)
        }
        _=>None
    }
}
pub(super) fn response(v:&Value,op:Op,cache:&StatusCache,owner:u64)->Result<Value>{
    let r=match op{
        Op::Init=>json!({"protocolVersion":v["params"]["protocolVersion"].clone(),"capabilities":{"tools":{"listChanged":false}},
                      "serverInfo":{"name":"DKDS paired status","version":"1"}}),
        Op::Ping=>json!({}),
        Op::List=>tool_list(),
        Op::Status=>{
            let status=cache.snapshot(owner)?;
            let raw=json!({"version":status.version,"connected":status.connected});
            json!({"content":[{"type":"text","text":raw.to_string()}],"structuredContent":raw,"isError":false})
        }
    };
    Ok(json!({"jsonrpc":"2.0","id":v["id"].clone(),"result":r}))
}

// The authenticated device may still return malformed/over-scoped bytes.
// Preserve exact valid replies, reject any resource, extra tool, or content
// outside the two typed status fields. Never execute a returned string.
pub(super) fn validate(v:&Value,reply:&Value)->Result<()> {
    let op=parse_op(v).ok_or_else(reject)?;
    let obj=reply.as_object().ok_or_else(reject)?;
    if obj.len()!=3||reply.get("id")!=v.get("id")||reply["jsonrpc"]!="2.0"{return Err(reject().into())}
    let r=reply.get("result").ok_or_else(reject)?;
    let exact=match op{
        Op::Init=>*r==json!({"protocolVersion":v["params"]["protocolVersion"].clone(),
            "capabilities":{"tools":{"listChanged":false}},"serverInfo":{"name":"DKDS paired status","version":"1"}}),
        Op::Ping=>*r==json!({}),
        Op::List=>*r==tool_list(),
        Op::Status=>{
            let Some(result)=r.as_object()else{return Err(reject().into())};
            let raw=r.get("structuredContent").ok_or_else(reject)?;let fields=raw.as_object().ok_or_else(reject)?;
            let version=raw["version"].as_array().ok_or_else(reject)?;
            if result.len()!=3||r["isError"]!=false||fields.len()!=2||version.len()!=3||
                !version.iter().all(|x|x.as_u64().is_some_and(|n|n<=u16::MAX as u64))||!raw["connected"].is_boolean(){return Err(reject().into())}
            let raw_content=r["content"].as_array().ok_or_else(reject)?;
            if raw_content.len()!=1||raw_content[0].as_object().map_or(0,|x|x.len())!=2||raw_content[0]["type"]!="text"{return Err(reject().into())}
            let content=raw_content[0]["text"].as_str().ok_or_else(reject)?;
            content.len()<=256&&serde_json::from_str::<Value>(content).ok().is_some_and(|x|x==*raw)
        }
    };
    if !exact{return Err(reject().into())}Ok(())
}
