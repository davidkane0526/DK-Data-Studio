//! Fixed inherited native owner frame router. Namespace is one byte before
//! the original strict JSON bytes, not a generic Value or URL relay. Each
//! consumer keeps its own exact schema and lease/sequence/scope validation.
pub(crate) const COMMAND_CAP:usize=16*1024;
pub(crate) const CONSENT_PROMPT_CAP:usize=8*1024;
pub(crate) const CONSENT_REPLY_CAP:usize=1024;
pub(crate) const PROJECTION_REQUEST_CAP:usize=2048;
pub(crate) const PROJECT_PAGE_CAP:usize=256*1024+32*1024;
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum ParentKind{Command,ConsentReply,ProjectionReply}
impl ParentKind{
    pub(crate) fn checked(byte:u8)->Option<Self>{
        match byte{1=>Some(Self::Command),2=>Some(Self::ConsentReply),3=>Some(Self::ProjectionReply),_=>None}
    }
    pub(crate) fn cap(self)->usize{match self{Self::Command=>COMMAND_CAP,Self::ConsentReply=>CONSENT_REPLY_CAP,Self::ProjectionReply=>PROJECT_PAGE_CAP}}
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum HelperKind{CommandReply,ConsentPrompt,ProjectionRequest}
impl HelperKind{
    fn byte(self)->u8{match self{Self::CommandReply=>4,Self::ConsentPrompt=>5,Self::ProjectionRequest=>6}}
    pub(crate) fn cap(self)->usize{match self{Self::CommandReply=>PROJECT_PAGE_CAP,Self::ConsentPrompt=>CONSENT_PROMPT_CAP,Self::ProjectionRequest=>PROJECTION_REQUEST_CAP}}
}
pub(crate) struct ParentFrame{pub(crate) kind:ParentKind,pub(crate) payload:Vec<u8>}
impl ParentFrame{
    pub(crate) fn checked_header(length:u32,namespace:u8)->Option<(ParentKind,usize)>{
        let kind=ParentKind::checked(namespace)?;
        let payload=(length as usize).checked_sub(1)?;
        (payload>0&&payload<=kind.cap()).then_some((kind,payload))
    }
    pub(crate) fn checked(kind:ParentKind,payload:Vec<u8>)->Option<Self>{
        (!payload.is_empty()&&payload.len()<=kind.cap()).then_some(Self{kind,payload})
    }
}
pub(crate) struct HelperFrame{kind:HelperKind,payload:Vec<u8>}
impl HelperFrame{
    pub(crate) fn checked(kind:HelperKind,payload:Vec<u8>)->Option<Self>{
        (!payload.is_empty()&&payload.len()<=kind.cap()).then_some(Self{kind,payload})
    }
    pub(crate) fn kind(&self)->HelperKind{self.kind}
    // Only the fixed namespace is added. Inner JSON remains exact and is
    // never reparsed/re-serialized by this router.
    pub(crate) fn body(self)->Vec<u8>{
        let mut out=Vec::with_capacity(1+self.payload.len());out.push(self.kind.byte());out.extend_from_slice(&self.payload);out
    }
}
#[derive(Clone,Copy,PartialEq,Eq)]
enum LocalPhase{Idle,Command,Consent,ConsentAnswered}
pub(crate) struct OwnerMux{local:LocalPhase,projection_waiting:bool,closed:bool}
impl Default for OwnerMux{fn default()->Self{Self{local:LocalPhase::Idle,projection_waiting:false,closed:false}}}
impl OwnerMux{
    pub(crate) fn current(&self)->bool{!self.closed}
    pub(crate) fn close(&mut self){self.closed=true;self.local=LocalPhase::Idle;self.projection_waiting=false}
    fn deny(&mut self)->bool{self.close();false}
    pub(crate) fn parent(&mut self,frame:&ParentFrame)->bool{
        if self.closed||frame.payload.is_empty()||frame.payload.len()>frame.kind.cap(){return self.deny()}
        match frame.kind{
            ParentKind::Command if self.local==LocalPhase::Idle=>{self.local=LocalPhase::Command;true}
            ParentKind::ConsentReply if self.local==LocalPhase::Consent=>{self.local=LocalPhase::ConsentAnswered;true}
            ParentKind::ProjectionReply if self.projection_waiting=>{self.projection_waiting=false;true}
            _=>self.deny(),
        }
    }
    pub(crate) fn helper(&mut self,frame:&HelperFrame)->bool{
        if self.closed||frame.payload.is_empty()||frame.payload.len()>frame.kind.cap(){return self.deny()}
        match frame.kind{
            HelperKind::CommandReply if matches!(self.local,LocalPhase::Command|LocalPhase::ConsentAnswered)=>{self.local=LocalPhase::Idle;true}
            HelperKind::ConsentPrompt if self.local==LocalPhase::Command=>{self.local=LocalPhase::Consent;true}
            HelperKind::ProjectionRequest if !self.projection_waiting=>{self.projection_waiting=true;true}
            _=>self.deny(),
        }
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    fn p(kind:ParentKind)->ParentFrame{ParentFrame::checked(kind,b"{}".to_vec()).unwrap()}
    fn h(kind:HelperKind)->HelperFrame{HelperFrame::checked(kind,b"{}".to_vec()).unwrap()}
    #[test]
    fn projection_reply_is_independent_while_local_native_consent_or_command_pending(){
        let mut mux=OwnerMux::default();
        assert!(mux.parent(&p(ParentKind::Command)));
        assert!(mux.helper(&h(HelperKind::ProjectionRequest)));
        assert!(mux.helper(&h(HelperKind::ConsentPrompt)));
        assert!(mux.parent(&p(ParentKind::ProjectionReply)));
        assert!(mux.helper(&h(HelperKind::ProjectionRequest)));
        assert!(mux.parent(&p(ParentKind::ConsentReply)));
        assert!(mux.helper(&h(HelperKind::CommandReply)));
        assert!(mux.parent(&p(ParentKind::ProjectionReply)));
        assert!(mux.parent(&p(ParentKind::Command)));
        assert!(mux.helper(&h(HelperKind::CommandReply)));
        assert!(mux.current());
    }
    #[test]
    fn unsolicited_duplicate_and_wrong_direction_close_exact_mux(){
        for invalid in [ParentKind::ConsentReply,ParentKind::ProjectionReply]{
            let mut mux=OwnerMux::default();assert!(!mux.parent(&p(invalid)));assert!(!mux.current());
            assert!(!mux.parent(&p(ParentKind::Command)));
        }
        let mut mux=OwnerMux::default();assert!(mux.parent(&p(ParentKind::Command)));
        assert!(!mux.parent(&p(ParentKind::Command)));assert!(!mux.current());
        let mut mux=OwnerMux::default();assert!(mux.helper(&h(HelperKind::ProjectionRequest)));
        assert!(!mux.helper(&h(HelperKind::ProjectionRequest)));assert!(!mux.current());
        let mut mux=OwnerMux::default();assert!(mux.parent(&p(ParentKind::Command)));assert!(mux.helper(&h(HelperKind::ConsentPrompt)));
        assert!(!mux.helper(&h(HelperKind::CommandReply)));assert!(!mux.current());
        let mut mux=OwnerMux::default();assert!(mux.parent(&p(ParentKind::Command)));assert!(mux.helper(&h(HelperKind::ConsentPrompt)));assert!(mux.parent(&p(ParentKind::ConsentReply)));assert!(!mux.helper(&h(HelperKind::ConsentPrompt)));
        let mut mux=OwnerMux::default();mux.close();assert!(!mux.helper(&h(HelperKind::ProjectionRequest)));
        assert!(ParentKind::checked(4).is_none());assert!(ParentKind::checked(255).is_none());
    }
    #[test]
    fn namespace_caps_are_exact_before_allocation_and_inner_bytes_unchanged(){
        for (byte,kind) in [(1,ParentKind::Command),(2,ParentKind::ConsentReply),(3,ParentKind::ProjectionReply)]{
            assert_eq!(ParentFrame::checked_header((kind.cap()+1) as u32,byte),Some((kind,kind.cap())));
            assert!(ParentFrame::checked_header((kind.cap()+2) as u32,byte).is_none());
            assert!(ParentFrame::checked_header(1,byte).is_none());
            assert!(ParentFrame::checked_header(0,byte).is_none());
            assert!(ParentFrame::checked_header(u32::MAX,byte).is_none());
        }
        let raw=br#"{"action":"status","action":"revoke"}"#.to_vec();
        let frame=ParentFrame::checked(ParentKind::Command,raw.clone()).unwrap();
        assert_eq!(frame.payload,raw);
        for kind in [HelperKind::CommandReply,HelperKind::ConsentPrompt,HelperKind::ProjectionRequest]{
            let bytes=vec![1;kind.cap()];let framed=HelperFrame::checked(kind,bytes.clone()).unwrap().body();
            assert_eq!(framed[1..],bytes);assert_eq!(framed[0],kind.byte());
            assert!(HelperFrame::checked(kind,vec![1;kind.cap()+1]).is_none());
        }
    }
}
