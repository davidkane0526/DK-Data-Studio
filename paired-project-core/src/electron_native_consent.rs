//! Fixed native consent-plan wire for an already attested Electron owner.
//! No renderer approval, no generic authority; a completed receipt still
//! requires a fresh Book/project/interface recheck before any local commit.
use crate::mcp_peer_project_scope::{ParentScope,MAX_SAFE};
use crate::mcp_peer_requests::{Request,ProjectRequest};
use serde::{Deserialize,Serialize};
use sha2::{Digest,Sha256};
use std::{net::Ipv4Addr,time::{Duration,Instant}};
const MAX_PROMPT_BYTES:usize=8*1024;
const MAX_REPLY_BYTES:usize=1024;
const CONSENT_TTL:Duration=Duration::from_secs(120);
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum ConsentKind{Pair,Share,Receive}
#[derive(Debug,Clone,PartialEq,Eq,Serialize)]
#[serde(tag="kind",rename_all="snake_case")]
pub(crate) enum ConsentScope{
    Pair{peer:String,fingerprint:String,revision:u64,replaces:Option<String>,card_digest:String},
    Share{peer:String,fingerprint:String,revision:u64,owner:ParentScope,index:u32,address:String,port:u16},
    Receive{peer:String,fingerprint:String,revision:u64,owner:ParentScope,index:u32,address:String,target:String,port:u16},
}
pub(crate) fn digest_bytes(bytes:&[u8])->String{Sha256::digest(bytes).iter().map(|b|format!("{b:02x}")).collect()}
// Internal copy of the exact accepted local command; no arbitrary project
// or receiver scope is supplied by a consent result.
#[derive(Debug,PartialEq,Eq)]
pub(crate) enum ConsentIntent{
    Pair{card_digest:String},
    Share{peer:String,fingerprint:String,revision:u64,owner:ParentScope,index:u32,address:String,port:u16},
    Receive{peer:String,fingerprint:String,revision:u64,owner:ParentScope,index:u32,address:String,target:String,port:u16},
}
impl ConsentIntent{
    pub(crate) fn peer(request:&Request)->Option<Self>{
        match request{Request::Pair{card}=>Some(Self::Pair{card_digest:digest_bytes(card.as_bytes())}),_=>None}
    }
    pub(crate) fn project(request:&ProjectRequest,owner:Option<&ParentScope>)->Option<Self>{
        match request{
            ProjectRequest::Share{peer,fingerprint,revision,index,address,port}=>Some(Self::Share{peer:peer.clone(),fingerprint:fingerprint.clone(),revision:*revision,owner:owner.filter(|scope|scope.valid())?.clone(),index:*index,address:address.clone(),port:*port}),
            ProjectRequest::Receive{peer,fingerprint,revision,index,address,target,port}=>Some(Self::Receive{peer:peer.clone(),fingerprint:fingerprint.clone(),revision:*revision,owner:owner.filter(|scope|scope.valid())?.clone(),index:*index,address:address.clone(),target:target.clone(),port:*port}),
            _=>None,
        }
    }
    pub(crate) fn matches(&self,scope:&ConsentScope)->bool{
        match (self,scope){
            (Self::Pair{card_digest:a},ConsentScope::Pair{card_digest:b,..})=>a==b,
            (Self::Share{peer:a,fingerprint:b,revision:c,owner:o,index:d,address:e,port:f},ConsentScope::Share{peer:aa,fingerprint:bb,revision:cc,owner:oo,index:dd,address:ee,port:ff})=>a==aa&&b==bb&&c==cc&&o==oo&&d==dd&&e==ee&&f==ff,
            (Self::Receive{peer:a,fingerprint:b,revision:c,owner:o,index:d,address:e,target:f,port:g},ConsentScope::Receive{peer:aa,fingerprint:bb,revision:cc,owner:oo,index:dd,address:ee,target:ff,port:gg})=>a==aa&&b==bb&&c==cc&&o==oo&&d==dd&&e==ee&&f==ff&&g==gg,
            _=>false,
        }
    }
}
fn hex64(s:&str)->bool{s.len()==64&&s.bytes().all(|b|b.is_ascii_hexdigit()&&!b.is_ascii_uppercase())}
fn peer(s:&str)->bool{s.strip_prefix("dkds-").is_some_and(hex64)}
fn private(s:&str)->bool{s.parse::<Ipv4Addr>().ok().is_some_and(|ip|ip.is_private()&&ip.to_string()==s)}
fn selection(peer_id:&str,fingerprint:&str,revision:u64)->bool{peer(peer_id)&&hex64(fingerprint)&&revision<=MAX_SAFE}
fn route(owner:&ParentScope,index:u32,address:&str,port:u16)->bool{
    #[cfg(feature="hosted-owner-product-proof")]
    if crate::hosted_owner_product_fixture::loopback(index,address){return owner.valid()&&port>=1024&&port!=8766}
    owner.valid()&&index>0&&private(address)&&port>=1024&&port!=8766
}
fn target_route(address:&str,target:&str)->bool{
    #[cfg(feature="hosted-owner-product-proof")]
    if crate::hosted_owner_product_fixture::loopback(0,address)&&target=="127.0.0.1"{return true}
    private(target)&&address!=target
}
impl ConsentScope{
    pub(crate) fn kind(&self)->ConsentKind{match self{Self::Pair{..}=>ConsentKind::Pair,Self::Share{..}=>ConsentKind::Share,Self::Receive{..}=>ConsentKind::Receive}}
    fn valid(&self)->bool{
        match self{
            Self::Pair{peer,fingerprint,revision,replaces,card_digest}=>selection(peer,fingerprint,*revision)&&replaces.as_deref().is_none_or(hex64)&&hex64(card_digest),
            Self::Share{peer,fingerprint,revision,owner,index,address,port}=>selection(peer,fingerprint,*revision)&&route(owner,*index,address,*port),
            Self::Receive{peer,fingerprint,revision,owner,index,address,target,port}=>selection(peer,fingerprint,*revision)&&route(owner,*index,address,*port)&&target_route(address,target),
        }
    }
    fn prompt(&self)->PromptCopy{
        match self{
            Self::Pair{peer,fingerprint,replaces,..}=>PromptCopy{
                title:"确认设备配对",accept_label:"确定",
                message:format!("请对照另一台电脑配对卡显示的完整指纹。\n设备：{}\n指纹：\n{}\n此步骤仅建立设备身份信任，工程共享需另行确认。\n{}",peer,fingerprint,replaces.as_ref().map(|x|format!("替换旧指纹 {}",x)).unwrap_or_default()),
                rows:vec![],
            },
            Self::Share{peer,fingerprint,address,port,..}=>PromptCopy{
                title:"配对设备只读查看当前工程",accept_label:"共享",
                message:"向指定已配对设备共享当前工程的流程、测试类型及现有和以后提交的公开科学数值表？对方只读；公开流程、测试和表列名称也会显示。不会转发其他工程、私有列、仪器命令、设置或凭据。最长 2 小时，同一配对设备可重新连接；切换工程、配对或连接地址变化、停止共享时立即撤销。这不是 MCP 授权。".into(),
                rows:vec![PromptRow{label:"共享端",value:format!("{address}:{port}")},PromptRow{label:"配对设备",value:peer.clone()},PromptRow{label:"指纹",value:fingerprint.clone()}],
            },
            Self::Receive{peer,fingerprint,target,port,..}=>PromptCopy{
                title:"连接配对设备当前工程",accept_label:"连接",
                message:"只读查看指定配对设备共享的当前工程；不会写入本机工程或操作仪器。请核对设备指纹及连接地址。最长 2 小时，切换当前工程、配对或地址变化时停止。".into(),
                rows:vec![PromptRow{label:"共享端",value:format!("{target}:{port}")},PromptRow{label:"配对设备",value:peer.clone()},PromptRow{label:"指纹",value:fingerprint.clone()}],
            },
        }
    }
}
#[derive(Serialize)]
struct PromptRow{label:&'static str,value:String}
#[derive(Serialize)]
struct PromptCopy{title:&'static str,accept_label:&'static str,message:String,rows:Vec<PromptRow>}
#[derive(Serialize)]
struct Payload<'a>{owner_nonce:[u8;32],sequence:u64,consent_nonce:[u8;32],scope:&'a ConsentScope,prompt:PromptCopy}
#[derive(Serialize)]
struct Envelope<'a>{kind:&'static str,payload:&'a str,digest:&'a str}
#[derive(Deserialize)]
#[serde(rename_all="snake_case")]
enum ReplyKind{ConsentReply}
#[derive(Debug,Clone,Copy,PartialEq,Eq,Deserialize)]
#[serde(rename_all="snake_case")]
pub(crate) enum NativeDecision{Approve,Cancel}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reply{
    kind:ReplyKind,owner_nonce:[u8;32],sequence:u64,consent_nonce:[u8;32],digest:String,decision:NativeDecision,
}
pub(crate) struct ConsentReceipt{scope:ConsentScope,decision:NativeDecision}
impl ConsentReceipt{
    pub(crate) fn scope(&self)->&ConsentScope{&self.scope}
    pub(crate) fn decision(&self)->NativeDecision{self.decision}
}
pub(crate) struct ConsentGate{
    owner_nonce:[u8;32],sequence:u64,consent_nonce:[u8;32],scope:ConsentScope,payload:String,digest:String,expires:Instant,
}
impl ConsentGate{
    pub(crate) fn new(owner_nonce:[u8;32],sequence:u64,scope:ConsentScope)->Option<Self>{
        let mut nonce=[0;32];getrandom::fill(&mut nonce).ok()?;
        Self::build(owner_nonce,sequence,scope,nonce,Instant::now())
    }
    fn build(owner_nonce:[u8;32],sequence:u64,scope:ConsentScope,consent_nonce:[u8;32],now:Instant)->Option<Self>{
        if owner_nonce==[0;32]||consent_nonce==[0;32]||owner_nonce==consent_nonce||sequence==0||sequence>MAX_SAFE||!scope.valid(){return None}
        let payload=serde_json::to_string(&Payload{owner_nonce,sequence,consent_nonce,scope:&scope,prompt:scope.prompt()}).ok()?;
        if payload.len()>MAX_PROMPT_BYTES{return None}
        let digest=digest_bytes(payload.as_bytes());
        Some(Self{owner_nonce,sequence,consent_nonce,scope,payload,digest,expires:now+CONSENT_TTL})
    }
    pub(crate) fn identity(&self)->[u8;32]{self.consent_nonce}
    pub(crate) fn matches_owner(&self,owner:[u8;32],sequence:u64)->bool{self.owner_nonce==owner&&self.sequence==sequence}
    pub(crate) fn envelope(&self)->Option<Vec<u8>>{
        let output=serde_json::to_vec(&Envelope{kind:"consent_prompt",payload:&self.payload,digest:&self.digest}).ok()?;
        (output.len()<=MAX_PROMPT_BYTES).then_some(output)
    }
    // Consumed once. NativeControl additionally checks actual owner liveness
    // and exact active local command. The account/actor caller then reloads
    // the current Book and project/interface before applying the decision.
    pub(crate) fn finish(self,bytes:&[u8])->Option<ConsentReceipt>{
        if bytes.is_empty()||bytes.len()>MAX_REPLY_BYTES||Instant::now()>=self.expires{return None}
        let reply:Reply=serde_json::from_slice(bytes).ok()?;
        if !matches!(reply.kind,ReplyKind::ConsentReply)||reply.owner_nonce!=self.owner_nonce||reply.sequence!=self.sequence||
           reply.consent_nonce!=self.consent_nonce||reply.digest!=self.digest{return None}
        Some(ConsentReceipt{scope:self.scope,decision:reply.decision})
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    use serde_json::{json,Value};
    fn pair()->ConsentScope{ConsentScope::Pair{peer:format!("dkds-{}","a1".repeat(32)),fingerprint:"b2".repeat(32),revision:1,replaces:None,card_digest:digest_bytes(b"exact card")}}
    fn share()->ConsentScope{ConsentScope::Share{peer:format!("dkds-{}","a1".repeat(32)),fingerprint:"b2".repeat(32),revision:1,owner:ParentScope::checked("project".into(),"tab".into(),2).unwrap(),index:3,address:"192.168.1.4".into(),port:8768}}
    fn gate(scope:ConsentScope)->ConsentGate{ConsentGate::build([3;32],2,scope,[4;32],Instant::now()).unwrap()}
    fn reply(g:&ConsentGate,decision:&str)->Value{json!({"kind":"consent_reply","owner_nonce":([3u8;32]),"sequence":2,"consent_nonce":([4u8;32]),"digest":g.digest,"decision":decision})}
    #[test]
    fn exact_scope_prompt_digest_and_one_native_decision(){
        let g=gate(pair());let wire:Value=serde_json::from_slice(&g.envelope().unwrap()).unwrap();
        assert_eq!(wire["kind"],"consent_prompt");let payload=wire["payload"].as_str().unwrap();
        assert_eq!(wire["digest"],Sha256::digest(payload.as_bytes()).iter().map(|b|format!("{b:02x}")).collect::<String>());
        let payload:Value=serde_json::from_str(payload).unwrap();assert_eq!(payload["scope"]["kind"],"pair");assert_eq!(payload["prompt"]["title"],"确认设备配对");
        let bytes=serde_json::to_vec(&reply(&g,"approve")).unwrap();let receipt=g.finish(&bytes).unwrap();assert_eq!(receipt.decision(),NativeDecision::Approve);assert_eq!(receipt.scope(),&pair());
        let g=gate(share());let bytes=serde_json::to_vec(&reply(&g,"cancel")).unwrap();assert_eq!(g.finish(&bytes).unwrap().decision(),NativeDecision::Cancel);
    }
    #[test]
    fn wrong_nonce_sequence_digest_approval_fields_and_expiry_reject(){
        for (field,value) in [("owner_nonce",json!(([5u8;32]))),("consent_nonce",json!(([6u8;32]))),("sequence",json!(3)),("digest",json!("wrong")),("approved",json!(true)),("decision",json!(true)),("kind",json!("command"))]{
            let g=gate(pair());let mut answer=reply(&g,"approve");answer[field]=value;
            assert!(g.finish(&serde_json::to_vec(&answer).unwrap()).is_none(),"accepted wrong {field}");
        }
        let mut g=gate(pair());g.expires=Instant::now();
        let bytes=serde_json::to_vec(&reply(&g,"approve")).unwrap();assert!(g.finish(&bytes).is_none());
    }
    #[test]
    fn exact_accepted_command_intent_rejects_changed_card_peer_route_or_kind(){
        let p=ConsentIntent::peer(&Request::Pair{card:"exact card".into()}).unwrap();assert!(p.matches(&pair()));
        let changed=ConsentIntent::peer(&Request::Pair{card:"other card".into()}).unwrap();assert!(!changed.matches(&pair()));
        assert!(!p.matches(&share()));
        let s=ConsentIntent::project(&ProjectRequest::Share{peer:format!("dkds-{}","a1".repeat(32)),fingerprint:"b2".repeat(32),revision:1,index:3,address:"192.168.1.4".into(),port:8768},ParentScope::checked("project".into(),"tab".into(),2).as_ref()).unwrap();
        assert!(s.matches(&share()));let mut wrong=share();if let ConsentScope::Share{port,..}=&mut wrong{*port=8769;}
        assert!(!s.matches(&wrong));
        assert!(ConsentIntent::peer(&Request::Status{}).is_none());
        assert!(ConsentIntent::project(&ProjectRequest::ReadRows{start:0,limit:1},None).is_none());
    }
    #[test]
    fn invalid_fixed_private_scope_no_generic_route_or_owner(){
        let mut scope=share();if let ConsentScope::Share{address,..}=&mut scope{*address="127.0.0.1".into();}
        assert!(ConsentGate::build([3;32],1,scope,[4;32],Instant::now()).is_none());
        let mut scope=share();if let ConsentScope::Share{index,..}=&mut scope{*index=0;}
        assert!(ConsentGate::build([3;32],1,scope,[4;32],Instant::now()).is_none());
        assert!(ConsentGate::build([3;32],1,pair(),[3;32],Instant::now()).is_none());
        assert!(ConsentGate::build([3;32],0,pair(),[4;32],Instant::now()).is_none());
    }
}
