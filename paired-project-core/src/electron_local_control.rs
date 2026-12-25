//! Fixed local owner command namespace for a sealed Electron native helper.
//! This is distinct from the remote read-only projection transport. It is not
//! an approval source: local pairing and project share/receive handlers must
//! still run the genuine native consent transition before changing authority.
use crate::mcp_peer_requests::{Request as PeerRequest,ProjectRequest};
use crate::electron_native_consent::{ConsentIntent,ConsentScope,ConsentGate,ConsentReceipt};
use crate::mcp_peer_project_scope::ParentScope;
use serde::Deserialize;

const MAX_CONTROL_BYTES:usize=16*1024;
#[derive(Deserialize)]
#[serde(tag="domain",content="request",rename_all="snake_case",deny_unknown_fields)]
pub(crate) enum LocalCommand{
    Peer(PeerRequest),
    Project(ProjectRequest),
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Frame{
    nonce:[u8;32],
    sequence:u64,
    command:LocalCommand,
    #[serde(default,rename="ownerScope",deserialize_with="present_scope")]
    owner_scope:Option<ParentScope>,
}
fn present_scope<'de,D:serde::Deserializer<'de>>(value:D)->Result<Option<ParentScope>,D::Error>{ParentScope::deserialize(value).map(Some)}
impl LocalCommand{
    // The removed device-status listener/query panel is deliberately not
    // inherited by this current-project native owner command route.
    fn requires_scope(&self)->bool{matches!(self,Self::Project(ProjectRequest::Share{..}|ProjectRequest::Receive{..}))}
    fn permitted(&self)->bool{
        match self{
            Self::Peer(PeerRequest::Status{}|PeerRequest::Initialize{}|PeerRequest::Pair{..}|PeerRequest::Revoke{..})=>true,
            Self::Peer(PeerRequest::Start{..}|PeerRequest::Stop{}|PeerRequest::Query{..})=>false,
            Self::Project(_)=>true,
        }
    }
}
pub(crate) struct AcceptedCommand{pub(crate) sequence:u64,pub(crate) command:LocalCommand,pub(crate) owner_scope:Option<ParentScope>}
struct CommandState{nonce:[u8;32],next:u64,inflight:Option<u64>,intent:Option<ConsentIntent>,consent_started:bool,pending_consent:Option<[u8;32]>,revoked:bool}
impl CommandState{
    fn new(nonce:[u8;32])->Option<Self>{
        if nonce==[0;32]{return None}
        Some(Self{nonce,next:1,inflight:None,intent:None,consent_started:false,pending_consent:None,revoked:false})
    }
    fn close(&mut self){self.revoked=true;self.inflight=None;self.intent=None;self.consent_started=false;self.pending_consent=None}
    fn accept(&mut self,bytes:&[u8])->Option<AcceptedCommand>{
        if self.revoked||self.inflight.is_some()||bytes.is_empty()||bytes.len()>MAX_CONTROL_BYTES{self.close();return None}
        let frame:Frame=match serde_json::from_slice(bytes){Ok(value)=>value,Err(_)=>{self.close();return None}};
        if frame.nonce!=self.nonce||frame.sequence!=self.next||!frame.command.permitted()||
           (frame.command.requires_scope()!=frame.owner_scope.is_some())||frame.owner_scope.as_ref().is_some_and(|scope|!scope.valid()){self.close();return None}
        let next=match self.next.checked_add(1){Some(value)=>value,None=>{self.close();return None}};
        self.inflight=Some(frame.sequence);self.next=next;
        self.intent=match &frame.command{LocalCommand::Peer(request)=>ConsentIntent::peer(request),LocalCommand::Project(request)=>ConsentIntent::project(request,frame.owner_scope.as_ref())};
        self.consent_started=false;self.pending_consent=None;
        Some(AcceptedCommand{sequence:frame.sequence,command:frame.command,owner_scope:frame.owner_scope})
    }
    fn complete(&mut self,sequence:u64)->bool{
        if self.revoked||self.inflight!=Some(sequence)||self.pending_consent.is_some(){self.close();return false}
        self.inflight=None;self.intent=None;self.consent_started=false;self.pending_consent=None;true
    }
    fn begin_consent(&mut self,sequence:u64,scope:ConsentScope)->Option<ConsentGate>{
        if self.revoked||self.inflight!=Some(sequence)||self.consent_started||!self.intent.as_ref().is_some_and(|intent|intent.matches(&scope)){self.close();return None}
        let Some(gate)=ConsentGate::new(self.nonce,sequence,scope) else{self.close();return None};
        self.consent_started=true;self.pending_consent=Some(gate.identity());Some(gate)
    }
    fn finish_consent(&mut self,sequence:u64,gate:ConsentGate,reply:&[u8])->Option<ConsentReceipt>{
        if self.revoked||self.inflight!=Some(sequence)||!self.consent_started||self.pending_consent!=Some(gate.identity())||!gate.matches_owner(self.nonce,sequence){self.close();return None}
        self.pending_consent=None;
        let Some(receipt)=gate.finish(reply) else{self.close();return None};
        Some(receipt)
    }
}

#[cfg(windows)]
pub(crate) struct NativeControl{
    owner:crate::electron_package_owner::PackagedOwner,
    state:CommandState,
}
#[cfg(windows)]
impl NativeControl{
    // Called only after the direct inherited-pipe fresh native witness has
    // been echoed by the independently attested owning Electron process.
    // No path, pid, approval or nonce supplied by a renderer establishes it.
    pub(crate) fn checked(owner:crate::electron_package_owner::PackagedOwner,echo:&crate::electron_package_owner::OwnerWitness)->Option<Self>{
        if !owner.accept_echo(echo){return None}
        let state=CommandState::new(*owner.witness().nonce())?;
        Some(Self{owner,state})
    }
    pub(crate) fn current(&self)->bool{!self.state.revoked&&self.owner.current()}
    pub(crate) fn life(&self)->crate::electron_package_owner::NativeOwnerLife{self.owner.life()}
    pub(crate) fn nonce(&self)->[u8;32]{*self.owner.witness().nonce()}
    pub(crate) fn accept(&mut self,bytes:&[u8])->Option<AcceptedCommand>{
        if !self.current(){self.close();return None}
        let result=self.state.accept(bytes);if result.is_none(){self.owner.retire();}result
    }
    pub(crate) fn complete(&mut self,sequence:u64)->bool{
        if !self.current(){self.close();return false}
        let result=self.state.complete(sequence);if !result{self.owner.retire();}result
    }
    pub(crate) fn begin_consent(&mut self,sequence:u64,scope:ConsentScope)->Option<ConsentGate>{
        if !self.current(){self.close();return None}
        let result=self.state.begin_consent(sequence,scope);if result.is_none(){self.owner.retire();}result
    }
    pub(crate) fn finish_consent(&mut self,sequence:u64,gate:ConsentGate,reply:&[u8])->Option<ConsentReceipt>{
        if !self.current(){self.close();return None}
        let result=self.state.finish_consent(sequence,gate,reply);if result.is_none(){self.owner.retire();}result
    }
    pub(crate) fn close(&mut self){self.state.close();self.owner.retire()}
}
#[cfg(test)]
mod tests{
    use super::*;
    use serde_json::{json,Value};
    fn frame(nonce:[u8;32],sequence:u64,domain:&str,request:Value)->Vec<u8>{
        serde_json::to_vec(&json!({"nonce":nonce,"sequence":sequence,"command":{"domain":domain,"request":request}})).unwrap()
    }
    #[test]
    fn exact_local_peer_and_project_commands_advance_single_inflight_sequence(){
        let n=[9;32];let mut state=CommandState::new(n).unwrap();
        let first=state.accept(&frame(n,1,"peer",json!({"action":"status"}))).unwrap();
        assert_eq!(first.sequence,1);assert!(matches!(first.command,LocalCommand::Peer(PeerRequest::Status{})));
        assert!(state.complete(1));
        let second=state.accept(&frame(n,2,"project",json!({"action":"read_rows","start":0,"limit":100}))).unwrap();
        assert!(matches!(second.command,LocalCommand::Project(ProjectRequest::ReadRows{start:0,limit:100})));
        assert!(state.complete(2));
        assert!(state.accept(&frame(n,2,"peer",json!({"action":"status"}))).is_none());
        assert!(!state.complete(2));assert!(state.revoked);
    }
    #[test]
    fn wrong_witness_replay_parallel_and_wrong_completion_revoke(){
        let n=[3;32];for (nonce,sequence) in [([4;32],1),(n,0),(n,2)]{
            let mut state=CommandState::new(n).unwrap();assert!(state.accept(&frame(nonce,sequence,"peer",json!({"action":"status"}))).is_none());assert!(state.revoked);
        }
        let mut state=CommandState::new(n).unwrap();assert!(state.accept(&frame(n,1,"peer",json!({"action":"status"}))).is_some());
        assert!(state.accept(&frame(n,2,"peer",json!({"action":"status"}))).is_none());assert!(state.revoked);
        let mut state=CommandState::new(n).unwrap();assert!(state.accept(&frame(n,1,"peer",json!({"action":"status"}))).is_some());
        assert!(!state.complete(2));assert!(state.revoked);
        let mut state=CommandState::new(n).unwrap();state.close();assert!(state.accept(&frame(n,1,"peer",json!({"action":"status"}))).is_none());
        assert!(CommandState::new([0;32]).is_none());
    }
    #[test]
    fn share_receive_require_exact_sealed_parent_mount_and_other_commands_reject_extra_scope(){
        let nonce=[6;32];
        let request=json!({"action":"share","peer":format!("dkds-{}","a1".repeat(32)),"fingerprint":"b2".repeat(32),"revision":1,"index":3,"address":"192.168.1.4","port":8768});
        let mut state=CommandState::new(nonce).unwrap();assert!(state.accept(&frame(nonce,1,"project",request.clone())).is_none());
        let mut wire:serde_json::Value=serde_json::from_slice(&frame(nonce,1,"project",request)).unwrap();
        wire["ownerScope"]=json!({"projectId":"current","tabId":"tab","mount":4});
        let mut state=CommandState::new(nonce).unwrap();let accepted=state.accept(&serde_json::to_vec(&wire).unwrap()).unwrap();
        assert_eq!(accepted.owner_scope,ParentScope::checked("current".into(),"tab".into(),4));
        let wrong=ConsentScope::Share{peer:format!("dkds-{}","a1".repeat(32)),fingerprint:"b2".repeat(32),revision:1,owner:ParentScope::checked("foreign".into(),"tab".into(),4).unwrap(),index:3,address:"192.168.1.4".into(),port:8768};
        assert!(state.begin_consent(1,wrong).is_none());assert!(state.revoked);
        let mut state=CommandState::new(nonce).unwrap();assert!(state.accept(&serde_json::to_vec(&wire).unwrap()).is_some());
        let right=ConsentScope::Share{peer:format!("dkds-{}","a1".repeat(32)),fingerprint:"b2".repeat(32),revision:1,owner:ParentScope::checked("current".into(),"tab".into(),4).unwrap(),index:3,address:"192.168.1.4".into(),port:8768};
        assert!(state.begin_consent(1,right).is_some());
        wire["ownerScope"]["mount"]=json!(0);
        let mut state=CommandState::new(nonce).unwrap();assert!(state.accept(&serde_json::to_vec(&wire).unwrap()).is_none());
        let mut wire:serde_json::Value=serde_json::from_slice(&frame(nonce,1,"peer",json!({"action":"status"}))).unwrap();
        wire["ownerScope"]=json!({"projectId":"current","tabId":"tab","mount":4});
        let mut state=CommandState::new(nonce).unwrap();assert!(state.accept(&serde_json::to_vec(&wire).unwrap()).is_none());
        wire["ownerScope"]=serde_json::Value::Null;let mut state=CommandState::new(nonce).unwrap();assert!(state.accept(&serde_json::to_vec(&wire).unwrap()).is_none());
    }
    #[test]
    fn exact_pending_gate_only_can_finish_and_cannot_be_completed_early(){
        use crate::electron_native_consent::{digest_bytes,ConsentScope,ConsentGate,NativeDecision};
        let nonce=[8;32];let scope=||ConsentScope::Pair{peer:format!("dkds-{}","a1".repeat(32)),fingerprint:"b2".repeat(32),revision:1,replaces:None,card_digest:digest_bytes(b"exact card")};
        let mut state=CommandState::new(nonce).unwrap();assert!(state.accept(&frame(nonce,1,"peer",json!({"action":"pair","card":"exact card"}))).is_some());
        let gate=state.begin_consent(1,scope()).unwrap();
        let wire:serde_json::Value=serde_json::from_slice(&gate.envelope().unwrap()).unwrap();
        let payload:serde_json::Value=serde_json::from_str(wire["payload"].as_str().unwrap()).unwrap();
        let answer=json!({"kind":"consent_reply","owner_nonce":payload["owner_nonce"],"sequence":1,"consent_nonce":payload["consent_nonce"],"digest":wire["digest"],"decision":"approve"});
        assert_eq!(state.finish_consent(1,gate,&serde_json::to_vec(&answer).unwrap()).unwrap().decision(),NativeDecision::Approve);
        assert!(state.complete(1));
        let mut state=CommandState::new(nonce).unwrap();assert!(state.accept(&frame(nonce,1,"peer",json!({"action":"pair","card":"exact card"}))).is_some());
        assert!(state.begin_consent(1,scope()).is_some());assert!(!state.complete(1));
        let mut state=CommandState::new(nonce).unwrap();assert!(state.accept(&frame(nonce,1,"peer",json!({"action":"pair","card":"exact card"}))).is_some());
        let _actual=state.begin_consent(1,scope()).unwrap();let other=ConsentGate::new(nonce,1,scope()).unwrap();
        assert!(state.finish_consent(1,other,&serde_json::to_vec(&answer).unwrap()).is_none());assert!(state.revoked);
    }
    #[test]
    fn exact_active_local_intent_can_open_only_one_matching_consent(){
        use crate::electron_native_consent::{digest_bytes,ConsentScope};
        let nonce=[7;32];
        let scope=||ConsentScope::Pair{peer:format!("dkds-{}","a1".repeat(32)),fingerprint:"b2".repeat(32),revision:1,replaces:None,card_digest:digest_bytes(b"exact card")};
        let mut state=CommandState::new(nonce).unwrap();
        assert!(state.accept(&frame(nonce,1,"peer",json!({"action":"pair","card":"exact card"}))).is_some());
        assert!(state.begin_consent(1,scope()).is_some());
        assert!(state.begin_consent(1,scope()).is_none());assert!(state.revoked);
        let mut state=CommandState::new(nonce).unwrap();
        assert!(state.accept(&frame(nonce,1,"peer",json!({"action":"pair","card":"different"}))).is_some());
        assert!(state.begin_consent(1,scope()).is_none());assert!(state.revoked);
        let mut state=CommandState::new(nonce).unwrap();
        assert!(state.accept(&frame(nonce,1,"peer",json!({"action":"status"}))).is_some());
        assert!(state.begin_consent(1,scope()).is_none());assert!(state.revoked);
    }
    #[test]
    fn closed_command_namespace_rejects_status_listener_approval_url_and_remote_projection(){
        let n=[6;32];
        for (domain,request) in [
            ("peer",json!({"action":"start","peer":"p","fingerprint":"f","revision":1,"index":1,"address":"10.0.0.1","port":8768})),
            ("peer",json!({"action":"stop"})),
            ("peer",json!({"action":"query","peer":"p","fingerprint":"f","revision":1,"index":1,"address":"10.0.0.1","target":"10.0.0.2","port":8768})),
            ("peer",json!({"action":"pair","card":"c","approved":true})),
            ("project",json!({"action":"status","url":"http://example.invalid"})),
            ("projection",json!({"action":"rows","offset":0})),
            ("shell",json!({"action":"run","command":"not permitted"})),
        ]{let mut state=CommandState::new(n).unwrap();assert!(state.accept(&frame(n,1,domain,request)).is_none(),"unexpected domain accepted: {domain}");assert!(state.revoked);}
        let mut state=CommandState::new(n).unwrap();let mut value:Value=serde_json::from_slice(&frame(n,1,"peer",json!({"action":"status"}))).unwrap();
        value["approved"]=json!(true);assert!(state.accept(&serde_json::to_vec(&value).unwrap()).is_none());
        let mut state=CommandState::new(n).unwrap();let mut value:Value=serde_json::from_slice(&frame(n,1,"peer",json!({"action":"status"}))).unwrap();
        value["command"]["approved"]=json!(true);assert!(state.accept(&serde_json::to_vec(&value).unwrap()).is_none());
        let mut state=CommandState::new(n).unwrap();assert!(state.accept(&vec![0;MAX_CONTROL_BYTES+1]).is_none());
    }
}
