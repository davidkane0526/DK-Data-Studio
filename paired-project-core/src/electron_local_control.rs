//! Fixed local owner command namespace for a sealed Electron native helper.
//! This is distinct from the remote read-only projection transport. It is not
//! an approval source: local pairing and project share/receive handlers must
//! still run the genuine native consent transition before changing authority.
use crate::mcp_peer_requests::{Request as PeerRequest,ProjectRequest};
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
}
impl LocalCommand{
    // The removed device-status listener/query panel is deliberately not
    // inherited by this current-project native owner command route.
    fn permitted(&self)->bool{
        match self{
            Self::Peer(PeerRequest::Status{}|PeerRequest::Initialize{}|PeerRequest::Pair{..}|PeerRequest::Revoke{..})=>true,
            Self::Peer(PeerRequest::Start{..}|PeerRequest::Stop{}|PeerRequest::Query{..})=>false,
            Self::Project(_)=>true,
        }
    }
}
pub(crate) struct AcceptedCommand{pub(crate) sequence:u64,pub(crate) command:LocalCommand}
struct CommandState{nonce:[u8;32],next:u64,inflight:Option<u64>,revoked:bool}
impl CommandState{
    fn new(nonce:[u8;32])->Option<Self>{
        if nonce==[0;32]{return None}
        Some(Self{nonce,next:1,inflight:None,revoked:false})
    }
    fn close(&mut self){self.revoked=true;self.inflight=None}
    fn accept(&mut self,bytes:&[u8])->Option<AcceptedCommand>{
        if self.revoked||self.inflight.is_some()||bytes.is_empty()||bytes.len()>MAX_CONTROL_BYTES{self.close();return None}
        let frame:Frame=match serde_json::from_slice(bytes){Ok(value)=>value,Err(_)=>{self.close();return None}};
        if frame.nonce!=self.nonce||frame.sequence!=self.next||!frame.command.permitted(){self.close();return None}
        let next=match self.next.checked_add(1){Some(value)=>value,None=>{self.close();return None}};
        self.inflight=Some(frame.sequence);self.next=next;
        Some(AcceptedCommand{sequence:frame.sequence,command:frame.command})
    }
    fn complete(&mut self,sequence:u64)->bool{
        if self.revoked||self.inflight!=Some(sequence){self.close();return false}
        self.inflight=None;true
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
    pub(crate) fn accept(&mut self,bytes:&[u8])->Option<AcceptedCommand>{
        if !self.current(){self.close();return None}
        self.state.accept(bytes)
    }
    pub(crate) fn complete(&mut self,sequence:u64)->bool{
        if !self.current(){self.close();return false}
        self.state.complete(sequence)
    }
    pub(crate) fn close(&mut self){self.state.close()}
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
