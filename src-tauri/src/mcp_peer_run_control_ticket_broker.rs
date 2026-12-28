//! Isolated narrow native ticket broker model. No IPC, renderer execution,
//! transport, project, instrument, shell or generic command integration.
//! Caller serializes all methods in one native actor. Local proof parameters
//! are accepted only from a future trusted fixed owner bridge, NOT remote
//! JSON nor arbitrary renderer calls.
use super::run_control_ledger as l;
use ring::rand::{SecureRandom,SystemRandom};
use std::collections::BTreeSet;
pub use l::{Token,Scope,Receipt,Completion};
#[derive(Clone,Debug,PartialEq,Eq)]
pub struct ObservedScope{pub scope:Scope,pub revision:u64}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub enum Action { StartSelected, StopOwned }
/// Only native broker can mint these. An IPC adapter would transmit only
/// the exact typed action/token, not a caller-controlled method or code.
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub struct LocalTicket{id:Token,action:Action,start_request:Token,target:Token}
impl LocalTicket{
    pub fn id(&self)->Token{self.id}
    pub fn action(&self)->Action{self.action}
    /// Original start request for both actions; not a stop RPC request ID.
    pub fn start_request(&self)->Token{self.start_request}
    pub fn selection_token(&self)->Option<Token>{(self.action==Action::StartSelected).then_some(self.target)}
    pub fn run_token(&self)->Option<Token>{(self.action==Action::StopOwned).then_some(self.target)}
}
/// Native single-use commit result, deliberately not Clone or publicly
/// constructible. The fixed local bridge may receive its opaque token.
#[derive(Debug,PartialEq,Eq)]
pub struct RunPermit{ticket:Token,permit:Token,run:Token}
impl RunPermit{
    pub fn ticket(&self)->Token{self.ticket}
    pub fn token(&self)->Token{self.permit}
    /// Preallocated native opaque run identity, local only until bind.
    pub fn run_token(&self)->Token{self.run}
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub enum Error{Ledger(l::Error),BadTicket,BadPermit,WrongRun,WrongOwner,WrongStage,Random}
impl From<l::Error> for Error{fn from(value:l::Error)->Self{Self::Ledger(value)}}
type Result<T>=std::result::Result<T,Error>;
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub struct Dispatch{pub receipt:Receipt,pub action:Option<LocalTicket>}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub struct Revocation{pub action:Option<LocalTicket>,pub journal_ok:bool}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub struct StopClaim{ticket:Token,run:Token}
impl StopClaim{
    pub fn ticket(&self)->Token{self.ticket}
    pub fn run(&self)->Token{self.run}
}
struct Start{
    ticket:LocalTicket,request:Token,permit:Option<Token>,run:Option<Token>,
    // Local runtime identity is a private native fingerprint, never the
    // remotely visible random token or an arbitrary supplied run ID.
    fingerprint:Option<[u8;32]>,archive:Option<([u8;32],Token)>,acknowledged:bool,callback_pending:bool,closed:bool,
}
struct Stop{
    ticket:LocalTicket,instruction:l::StopInstruction,claimed:bool,acknowledged:bool,callback_pending:bool,
}
pub struct TicketBroker<J:l::Journal>{
    expected:ObservedScope,
    ledger:l::Ledger<J>,
    start:Option<Start>,
    stop:Option<Stop>,
    ticket_ids:BTreeSet<Token>,
    start_requests:BTreeSet<Token>,
    receipt_callbacks:BTreeSet<Token>,
}
fn random_token()->Result<Token>{
    let mut bytes=[0u8;16];SystemRandom::new().fill(&mut bytes).map_err(|_|Error::Random)?;
    Token::from_bytes(bytes).map_err(|_|Error::Random)
}
impl<J:l::Journal> TicketBroker<J>{
    pub fn new(expected:ObservedScope,journal:J)->Result<Self>{
        if expected.revision==0{return Err(Error::WrongOwner)}
        let ledger=l::Ledger::new(expected.scope.clone(),journal)?;
        Ok(Self{expected,ledger,start:None,stop:None,ticket_ids:BTreeSet::new(),start_requests:BTreeSet::new(),receipt_callbacks:BTreeSet::new()})
    }
    pub fn ledger(&self)->&l::Ledger<J>{&self.ledger}
    pub fn journal(&self)->&J{self.ledger.journal()}
    /// The native actor may use this for failure simulation/owned persistence.
    pub fn journal_mut_local(&mut self)->&mut J{self.ledger.journal_mut()}
    fn fresh_unique(&mut self)->Result<Token>{
        let id=random_token()?;if !self.ticket_ids.insert(id){return Err(Error::Random)}Ok(id)
    }
    fn fresh_ticket(&mut self,action:Action,start_request:Token,target:Token)->Result<LocalTicket>{
        Ok(LocalTicket{id:self.fresh_unique()?,action,start_request,target})
    }
    fn original(&self,proof:&ObservedScope)->Result<()>{
        if proof!=&self.expected{return Err(Error::WrongOwner)}Ok(())
    }
    // A current authoritative observation is different from a historical
    // owner receipt: a mismatch is irrevocable revocation, not merely a
    // rejected request that could later succeed on A->B->A.
    fn current(&mut self,observed:&ObservedScope)->Result<()>{
        if observed!=&self.expected{
            let _=self.ledger.revoke_local();self.refresh_closed();
            // Do not mint an action that could be lost with this error.
            // The native actor must poll take_pending_stop_local().
            return Err(Error::WrongOwner)
        }
        Ok(())
    }
    fn refresh_closed(&mut self){
        if let Some(s)=&mut self.start{
            if self.ledger.local_receipt(s.request).ok().is_some_and(|r|matches!(r.stage,l::Stage::Rejected|l::Stage::Archived)){s.closed=true}
        }
        if self.start.as_ref().is_some_and(|s|s.closed&&!s.callback_pending)&&
            self.stop.as_ref().is_none_or(|s|!s.callback_pending)&&self.receipt_callbacks.is_empty(){
            self.start=None;self.stop=None;
        }
    }
    /// Exact remote authorization is already checked by the caller.
    /// Replays never mint another local action, even while awaiting a
    /// renderer callback or after terminal archive.
    pub fn reserve_remote(&mut self,scope:&Scope,request:Token,selection:Token)->Result<Dispatch>{
        self.refresh_closed();
        if self.ledger.local_receipt(request).is_ok(){
            let receipt=self.ledger.reserve(scope,request,selection)?;
            return Ok(Dispatch{receipt,action:None})
        }
        if self.start.is_some()||self.stop.is_some(){return Err(Error::Ledger(l::Error::Busy))}
        let ticket=self.fresh_ticket(Action::StartSelected,request,selection)?;
        let receipt=self.ledger.reserve(scope,request,selection)?;
        self.start_requests.insert(request);
        // Retain exact callback evidence from creation until the actual
        // local invocation/COM/native receipt task has retired.
        self.ledger.activity_begin_local(ticket.id)?;
        self.start=Some(Start{ticket,request,permit:None,run:None,fingerprint:None,archive:None,acknowledged:false,callback_pending:true,closed:false});
        Ok(Dispatch{receipt,action:Some(ticket)})
    }
    /// Real native owner observation, immediately before local claim. The
    /// renderer cannot mint the ticket or create its own permit.
    pub fn claim_local(&mut self,ticket:Token,observed:&ObservedScope)->Result<RunPermit>{
        self.current(observed)?;
        let s=self.start.as_ref().filter(|s|s.ticket.id==ticket).ok_or(Error::BadTicket)?;
        if !s.callback_pending||s.closed||s.permit.is_some(){return Err(Error::WrongStage)}
        let request=s.request;
        let permit=self.fresh_unique()?;let run=self.fresh_unique()?;
        let commit=self.ledger.claim_v2(&observed.scope,request,permit,run)?;
        let s=self.start.as_mut().unwrap();s.permit=Some(commit.permit());s.run=Some(run);
        Ok(RunPermit{ticket,permit:commit.permit(),run})
    }
    /// Native final pre-invocation acknowledgment. The plugin must then
    /// synchronously recheck local saved preflight and invoke at most once.
    /// The durable Claim already marks possible execution on crash, so an
    /// acknowledgment lost after commit cannot be replayed as another launch.
    pub fn committed_ack_local(&mut self,ticket:Token,permit:Token,observed:&ObservedScope)->Result<()>{
        self.current(observed)?;
        let s=self.start.as_mut().filter(|s|s.ticket.id==ticket).ok_or(Error::BadTicket)?;
        if s.permit!=Some(permit){return Err(Error::BadPermit)}
        if s.acknowledged||!s.callback_pending||s.closed{return Err(Error::WrongStage)}
        let receipt=self.ledger.status_by_request(&observed.scope,s.request)?;
        if receipt.stage!=l::Stage::Committed{return Err(Error::WrongStage)}
        s.acknowledged=true;Ok(())
    }
    /// Exact historical owner proof is used for binding even after revoke
    /// or tab switch; the original local runtime may have already launched.
    /// Do not resolve current mutable tab state as if it were that owner.
    pub fn bind_local(&mut self,ticket:Token,permit:Token,run:Token,original:&ObservedScope,fingerprint:[u8;32])->Result<Dispatch>{
        self.original(original)?;
        if fingerprint==[0;32]{return Err(Error::WrongRun)}
        let s=self.start.as_mut().filter(|s|s.ticket.id==ticket).ok_or(Error::BadTicket)?;
        if s.permit!=Some(permit){return Err(Error::BadPermit)}
        if !s.acknowledged||s.closed{return Err(Error::WrongStage)}
        if s.fingerprint.is_some_and(|old|old!=fingerprint){return Err(Error::WrongRun)}
        if s.run!=Some(run){return Err(Error::WrongRun)}
        // Retain the actual owned identity before durable bind attempt; the
        // ledger itself also retains run identity and stop latch on failure.
        s.fingerprint=Some(fingerprint);
        let receipt=self.ledger.bind_local(s.request,permit,run)?;
        Ok(Dispatch{receipt,action:self.issue_stop()?})
    }
    /// Only consume positive private local proof of no invocation and
    /// permanently retired permit. No HTTP timeout, lost COM callback or
    /// unknown response qualifies, even if the caller thinks it did not run.
    pub fn no_launch_local(&mut self,ticket:Token,permit:Token,original:&ObservedScope)->Result<Receipt>{
        self.original(original)?;
        let s=self.start.as_mut().filter(|s|s.ticket.id==ticket).ok_or(Error::BadTicket)?;
        if s.permit!=Some(permit){return Err(Error::BadPermit)}
        if s.fingerprint.is_some(){return Err(Error::WrongRun)}
        let r=self.ledger.reject_before_launch_local(s.request,permit)?;
        s.closed=true;self.refresh_closed();Ok(r)
    }
    fn issue_stop(&mut self)->Result<Option<LocalTicket>>{
        // A lost local stop reply is not a new permission to repeat runtime
        // stop. Retain issued ticket until exact acknowledged or terminal.
        if self.stop.is_some(){return Ok(None)}
        let Some(inst)=self.ledger.pending_stop()else{return Ok(None)};
        let s=self.start.as_ref().ok_or(Error::WrongRun)?;
        if s.run!=Some(inst.run)||s.request!=inst.start||s.fingerprint.is_none(){return Err(Error::WrongRun)}
        let ticket=self.fresh_ticket(Action::StopOwned,inst.start,inst.run)?;
        self.ledger.activity_begin_local(ticket.id)?;
        self.stop=Some(Stop{ticket,instruction:inst,claimed:false,acknowledged:false,callback_pending:true});
        Ok(Some(ticket))
    }
    /// Explicit local wake after journal/dispatch fault can retrieve the
    /// exact pending stop only if no ticket has already been issued.
    pub fn take_pending_stop_local(&mut self)->Result<Option<LocalTicket>>{self.issue_stop()}
    pub fn request_stop_remote(&mut self,scope:&Scope,request:Token,run:Token)->Result<Dispatch>{
        let receipt=self.ledger.request_stop(scope,request,run)?;
        Ok(Dispatch{receipt,action:self.issue_stop()?})
    }
    fn run_proof(&self,original:&ObservedScope,run:Token,fingerprint:[u8;32])->Result<()>{
        self.original(original)?;
        let s=self.start.as_ref().ok_or(Error::WrongRun)?;
        if s.run!=Some(run)||s.fingerprint!=Some(fingerprint){return Err(Error::WrongRun)}
        Ok(())
    }
    /// Stop is claimed exactly once for the original bound runtime. This
    /// remains possible after current tab changes or peer authorization ends.
    /// A newly selected/manual run cannot satisfy this historical run proof.
    pub fn claim_stop_local(&mut self,ticket:Token,run:Token,original:&ObservedScope,fingerprint:[u8;32])->Result<StopClaim>{
        self.run_proof(original,run,fingerprint)?;
        let receipt=self.ledger.local_receipt(self.start.as_ref().unwrap().request)?;
        if receipt.completion.is_some(){return Err(Error::WrongStage)}
        let s=self.stop.as_mut().filter(|s|s.ticket.id==ticket).ok_or(Error::BadTicket)?;
        if s.instruction.run!=run||s.claimed||!s.callback_pending{return Err(Error::WrongStage)}
        s.claimed=true;Ok(StopClaim{ticket,run})
    }
    /// Call only after the exact local runtime accepted the stop request.
    /// It is not a physical shutdown acknowledgment; a lost reply does
    /// not allow a second StopClaim or grant ambiguity clearance.
    pub fn stop_ack_local(&mut self,ticket:Token,run:Token,original:&ObservedScope,fingerprint:[u8;32])->Result<()>{
        self.run_proof(original,run,fingerprint)?;
        let s=self.stop.as_mut().filter(|s|s.ticket.id==ticket).ok_or(Error::BadTicket)?;
        if !s.claimed||s.instruction.run!=run{return Err(Error::WrongStage)}
        if s.acknowledged{return Ok(())}
        self.ledger.stop_requested_local(s.instruction)?;s.acknowledged=true;Ok(())
    }
    pub fn terminal_local(&mut self,run:Token,original:&ObservedScope,fingerprint:[u8;32],completion:Completion)->Result<()>{
        self.run_proof(original,run,fingerprint)?;
        self.ledger.terminal_local(run,completion)?;Ok(())
    }
    /// Trusted local callback ONLY after the original runtime's actual
    /// append-only archive reports success. The proof is a private digest
    /// of that immutable original-run archive receipt, never measurement
    /// values or a renderer-supplied remote flag. Native mints its own stable
    /// opaque archive token. A failed write remains sticky/owned.
    pub fn archive_success_local(&mut self,run:Token,original:&ObservedScope,fingerprint:[u8;32],archive_proof:[u8;32])->Result<Token>{
        self.run_proof(original,run,fingerprint)?;
        if archive_proof==[0;32]{return Err(Error::WrongRun)}
        let start=self.start.as_ref().unwrap().request;
        if self.ledger.local_receipt(start)?.completion.is_none(){return Err(Error::WrongStage)}
        let receipt=match self.start.as_ref().unwrap().archive{
            Some((proof,receipt)) if proof==archive_proof=>receipt,
            Some(_)=>return Err(Error::WrongRun),
            None=>{let receipt=self.fresh_unique()?;self.start.as_mut().unwrap().archive=Some((archive_proof,receipt));receipt}
        };
        self.ledger.archived_local(run,receipt)?;
        self.refresh_closed();Ok(receipt)
    }
    /// Receipt release only after native callback/bridge invocation actually
    /// retires. Not tied to HTTP request end or renderer-supplied busy bool.
    /// Native trusted receipt task accounting for later asynchronous
    /// progress/terminal/archive callbacks, beyond the initial dispatch.
    /// Create before enqueueing the actual work; keep until callback/ack
    /// really retires. Never accepted from remote or renderer-chosen ids.
    pub fn begin_receipt_callback_local(&mut self,original:&ObservedScope)->Result<Token>{
        self.original(original)?;
        if self.start.is_none(){return Err(Error::WrongStage)}
        let token=self.fresh_unique()?;
        self.ledger.activity_begin_local(token)?;self.receipt_callbacks.insert(token);Ok(token)
    }
    pub fn callback_retired_local(&mut self,ticket:Token)->Result<()>{
        if let Some(s)=self.start.as_mut().filter(|s|s.ticket.id==ticket){
            if !s.callback_pending{return Err(Error::WrongStage)}
            self.ledger.activity_end_local(ticket)?;s.callback_pending=false;
        }else if let Some(s)=self.stop.as_mut().filter(|s|s.ticket.id==ticket){
            if !s.callback_pending{return Err(Error::WrongStage)}
            self.ledger.activity_end_local(ticket)?;s.callback_pending=false;
        }else if self.receipt_callbacks.contains(&ticket){
            self.ledger.activity_end_local(ticket)?;self.receipt_callbacks.remove(&ticket);
        }else{return Err(Error::BadTicket)}
        self.refresh_closed();Ok(())
    }
    /// Authority revocation is not a transport loss. Even on uncertain disk
    /// append, ledger retains the exact owned stop latch; return the local
    /// stop action independently of journal success where possible.
    pub fn revoke_local(&mut self)->Result<Revocation>{
        let journal_ok=self.ledger.revoke_local().is_ok();
        self.refresh_closed();
        Ok(Revocation{action:self.issue_stop()?,journal_ok})
    }
    /// Fresh authoritative native scope witness; changes irrevocably revoke
    /// the old scope and may emit the old exact runtime's stop ticket.
    pub fn observe_current_local(&mut self,observed:&ObservedScope)->Result<Option<Revocation>>{
        if observed==&self.expected{Ok(None)}else{self.revoke_local().map(Some)}
    }
    pub fn network_lost(&mut self)->Result<()>{
        let r=self.ledger.network_lost();self.refresh_closed();r.map_err(Into::into)
    }
    pub fn network_restored(&mut self,observed:&ObservedScope)->Result<()>{
        self.current(observed)?;self.ledger.network_restored(&observed.scope)?;Ok(())
    }
    pub fn status_by_start_remote(&self,scope:&Scope,request:Token)->Result<Receipt>{
        if !self.start_requests.contains(&request){return Err(Error::Ledger(l::Error::UnknownRequest))}
        self.ledger.status_by_request(scope,request).map_err(Into::into)
    }
    pub fn status_by_run_remote(&self,scope:&Scope,run:Token)->Result<Receipt>{
        self.ledger.status_by_run(scope,run).map_err(Into::into)
    }
    pub fn hot_busy(&self)->bool{self.ledger.hot_busy()}
}

#[cfg(test)]
mod tests{
    use super::*;
    fn t(n:u8)->Token{Token::from_bytes([n;16]).unwrap()}
    fn obs()->ObservedScope{ObservedScope{scope:Scope{peer:[1;32],epoch:1,owner:[2;32],recipe:[3;32],binding:[4;32],selection:t(9)},revision:14}}
    fn fresh()->TicketBroker<l::MemoryJournal>{TicketBroker::new(obs(),l::MemoryJournal::default()).unwrap()}
    fn begin<J:l::Journal>(b:&mut TicketBroker<J>)->(LocalTicket,RunPermit){
        let o=obs();let d=b.reserve_remote(&o.scope,t(1),o.scope.selection).unwrap();let ticket=d.action.unwrap();
        assert_eq!(ticket.selection_token(),Some(o.scope.selection));assert_eq!(ticket.start_request(),t(1));assert!(ticket.run_token().is_none());
        let permit=b.claim_local(ticket.id(),&o).unwrap();(ticket,permit)
    }
    fn launch<J:l::Journal>(b:&mut TicketBroker<J>)->(LocalTicket,Token){
        let o=obs();let(ticket,p)=begin(b);b.committed_ack_local(ticket.id(),p.token(),&o).unwrap();
        let d=b.bind_local(ticket.id(),p.token(),p.run_token(),&o,[8;32]).unwrap();(ticket,d.receipt.run.unwrap())
    }
    fn completed()->Completion{Completion{outcome:l::Outcome::Stopped,shutdown:l::Shutdown::NotStarted,rows:7}}
    #[test]fn twenty_replays_one_ticket_and_one_permit(){
        let mut b=fresh();let o=obs();let(ticket,p)=begin(&mut b);
        for _ in 0..20{assert!(b.reserve_remote(&o.scope,t(1),o.scope.selection).unwrap().action.is_none());assert_eq!(b.claim_local(ticket.id(),&o),Err(Error::WrongStage));}
        assert_eq!(b.committed_ack_local(ticket.id(),t(7),&o),Err(Error::BadPermit));
        b.committed_ack_local(ticket.id(),p.token(),&o).unwrap();
        assert_eq!(b.committed_ack_local(ticket.id(),p.token(),&o),Err(Error::WrongStage));
        assert_eq!(b.journal().events.iter().filter(|(_,e)|matches!(e,l::Event::ClaimV2{request,permit,run} if *request==t(1)&&*permit==p.token()&&*run==p.run_token())).count(),1);
        assert!(!b.journal().events.iter().any(|(_,e)|matches!(e,l::Event::Claim{..})));
        let replay=b.reserve_remote(&o.scope,t(1),o.scope.selection).unwrap();assert_eq!(replay.receipt.run,None);
    }
    #[test]fn invented_ticket_wrong_revision_and_revoke_before_claim(){
        let mut b=fresh();let o=obs();let d=b.reserve_remote(&o.scope,t(1),o.scope.selection).unwrap();let ticket=d.action.unwrap();
        assert_eq!(b.claim_local(t(7),&o),Err(Error::BadTicket));
        let mut changed=o.clone();changed.revision+=1;
        assert_eq!(b.claim_local(ticket.id(),&changed),Err(Error::WrongOwner));
        let r=b.observe_current_local(&changed).unwrap().unwrap();assert!(r.journal_ok&&r.action.is_none());
        assert!(b.claim_local(ticket.id(),&o).is_err());assert!(b.hot_busy());
        b.callback_retired_local(ticket.id()).unwrap();assert!(!b.hot_busy());
    }
    #[test]fn postcommit_revoke_before_ack_requires_exact_proven_no_launch(){
        let mut b=fresh();let o=obs();let(ticket,p)=begin(&mut b);
        b.revoke_local().unwrap();assert!(b.committed_ack_local(ticket.id(),p.token(),&o).is_err());
        assert!(b.hot_busy());assert!(b.no_launch_local(ticket.id(),t(7),&o).is_err());
        b.no_launch_local(ticket.id(),p.token(),&o).unwrap();assert!(b.hot_busy());
        b.callback_retired_local(ticket.id()).unwrap();assert!(!b.hot_busy());
    }
    #[test]fn postack_revoke_can_bind_exact_original_then_issue_owned_stop_once(){
        let mut b=fresh();let o=obs();let(ticket,p)=begin(&mut b);
        b.committed_ack_local(ticket.id(),p.token(),&o).unwrap();
        let mut changed=o.clone();changed.scope.owner=[7;32];b.observe_current_local(&changed).unwrap();
        assert!(b.bind_local(ticket.id(),p.token(),p.run_token(),&changed,[8;32]).is_err());
        assert_eq!(b.bind_local(ticket.id(),p.token(),t(7),&o,[8;32]),Err(Error::WrongRun));
        let d=b.bind_local(ticket.id(),p.token(),p.run_token(),&o,[8;32]).unwrap();
        let run=d.receipt.run.unwrap();assert_eq!(run,p.run_token());let stop=d.action.unwrap();assert_eq!(stop.action(),Action::StopOwned);assert_eq!(stop.run_token(),Some(run));assert_eq!(stop.start_request(),t(1));assert!(stop.selection_token().is_none());
        assert!(b.bind_local(ticket.id(),p.token(),p.run_token(),&o,[8;32]).unwrap().action.is_none());
        assert!(b.claim_stop_local(stop.id(),run,&o,[6;32]).is_err());
        b.claim_stop_local(stop.id(),run,&o,[8;32]).unwrap();
        assert!(b.claim_stop_local(stop.id(),run,&o,[8;32]).is_err());
        b.stop_ack_local(stop.id(),run,&o,[8;32]).unwrap();
        assert_eq!(b.archive_success_local(run,&o,[8;32],[6;32]),Err(Error::WrongStage));
        b.terminal_local(run,&o,[8;32],completed()).unwrap();
        let archive=b.archive_success_local(run,&o,[8;32],[6;32]).unwrap();
        assert_eq!(b.archive_success_local(run,&o,[8;32],[6;32]).unwrap(),archive);
        assert_eq!(b.archive_success_local(run,&o,[8;32],[7;32]),Err(Error::WrongRun));
        assert!(b.hot_busy());b.callback_retired_local(ticket.id()).unwrap();assert!(b.hot_busy());
        b.callback_retired_local(stop.id()).unwrap();assert!(!b.hot_busy());
    }
    #[test]fn lost_stop_reply_not_a_duplicate_stop_and_wrong_run_refused(){
        let mut b=fresh();let o=obs();let(_ticket,run)=launch(&mut b);
        assert!(b.request_stop_remote(&o.scope,t(4),t(7)).is_err());
        let d=b.request_stop_remote(&o.scope,t(4),run).unwrap();let stop=d.action.unwrap();
        b.claim_stop_local(stop.id(),run,&o,[8;32]).unwrap();
        for _ in 0..20{assert!(b.request_stop_remote(&o.scope,t(4),run).unwrap().action.is_none())}
        assert!(b.take_pending_stop_local().unwrap().is_none());
        b.callback_retired_local(stop.id()).unwrap();assert!(b.hot_busy());assert!(b.take_pending_stop_local().unwrap().is_none());
    }
    #[test]fn network_loss_not_revoke_and_completed_archive_waits_callback(){
        let mut b=fresh();let o=obs();let(ticket,run)=launch(&mut b);b.network_lost().unwrap();
        assert!(b.take_pending_stop_local().unwrap().is_none());b.network_restored(&o).unwrap();
        b.terminal_local(run,&o,[8;32],completed()).unwrap();
        assert!(b.hot_busy());b.archive_success_local(run,&o,[8;32],[7;32]).unwrap();
        assert!(b.hot_busy());b.callback_retired_local(ticket.id()).unwrap();assert!(!b.hot_busy());
        assert!(b.reserve_remote(&o.scope,t(1),o.scope.selection).unwrap().action.is_none());
        assert!(b.reserve_remote(&o.scope,t(2),o.scope.selection).unwrap().action.is_some());
    }
    #[test]fn journal_failure_before_claim_no_permit_and_sticky(){
        let mut b=fresh();let o=obs();let ticket=b.reserve_remote(&o.scope,t(1),o.scope.selection).unwrap().action.unwrap();
        b.journal_mut_local().refuse_next=true;assert_eq!(b.claim_local(ticket.id(),&o),Err(Error::Ledger(l::Error::JournalFailed)));
        assert!(b.hot_busy());assert!(b.claim_local(ticket.id(),&o).is_err());
    }
    #[test]fn bind_failure_retains_exact_run_identity_and_stop_latch(){
        let mut b=fresh();let o=obs();let(ticket,p)=begin(&mut b);
        b.committed_ack_local(ticket.id(),p.token(),&o).unwrap();b.journal_mut_local().refuse_next=true;
        assert_eq!(b.bind_local(ticket.id(),p.token(),p.run_token(),&o,[8;32]),Err(Error::Ledger(l::Error::JournalFailed)));
        let stop=b.take_pending_stop_local().unwrap().unwrap();let run=b.ledger().local_receipt(t(1)).unwrap().run.unwrap();
        b.claim_stop_local(stop.id(),run,&o,[8;32]).unwrap();assert!(b.hot_busy());
    }
    #[test]fn unconfirmed_shutdown_remains_busy_even_after_real_callback_retired(){
        let mut b=fresh();let o=obs();let(ticket,run)=launch(&mut b);
        let c=Completion{outcome:l::Outcome::Failed,shutdown:l::Shutdown::Unknown,rows:7};
        b.terminal_local(run,&o,[8;32],c).unwrap();b.archive_success_local(run,&o,[8;32],[6;32]).unwrap();b.callback_retired_local(ticket.id()).unwrap();
        assert!(b.hot_busy());assert!(b.reserve_remote(&o.scope,t(2),o.scope.selection).is_err());
    }
    #[test]fn durable_exact_claim_bind_stop_archive_reopens_history_only(){
        use super::super::run_control_journal::{DurableJournal,RecoveryState};
        let tmp=tempfile::Builder::new().prefix("paired-run-journal-").tempdir().unwrap();let o=obs();
        {
            let journal=DurableJournal::create(tmp.path(),o.scope.clone()).unwrap();
            let mut b=TicketBroker::new(o.clone(),journal).unwrap();let(ticket,run)=launch(&mut b);
            let stop=b.request_stop_remote(&o.scope,t(4),run).unwrap().action.unwrap();
            b.claim_stop_local(stop.id(),run,&o,[8;32]).unwrap();b.stop_ack_local(stop.id(),run,&o,[8;32]).unwrap();
            b.terminal_local(run,&o,[8;32],completed()).unwrap();b.archive_success_local(run,&o,[8;32],[6;32]).unwrap();
            b.callback_retired_local(ticket.id()).unwrap();b.callback_retired_local(stop.id()).unwrap();assert!(!b.hot_busy());
        }
        let journal=DurableJournal::reopen_for_inspection(tmp.path(),o.scope.clone()).unwrap();
        assert_eq!(journal.recovery_state(),RecoveryState::TerminalHistory);assert_eq!(journal.events().len(),7);
        let mut b=TicketBroker::new(o.clone(),journal).unwrap();assert!(b.reserve_remote(&o.scope,t(2),o.scope.selection).is_err());
    }
    #[test]fn exact_status_lookup_and_async_receipt_callback_keeps_archived_owner_busy(){
        let mut b=fresh();let o=obs();let(ticket,run)=launch(&mut b);
        let stop=b.request_stop_remote(&o.scope,t(4),run).unwrap().action.unwrap();
        assert_eq!(b.status_by_start_remote(&o.scope,t(4)),Err(Error::Ledger(l::Error::UnknownRequest)));
        assert_eq!(b.status_by_start_remote(&o.scope,t(1)).unwrap().run,Some(run));
        assert_eq!(b.status_by_run_remote(&o.scope,run).unwrap().request,t(1));
        b.claim_stop_local(stop.id(),run,&o,[8;32]).unwrap();b.stop_ack_local(stop.id(),run,&o,[8;32]).unwrap();
        let archive_ack=b.begin_receipt_callback_local(&o).unwrap();
        b.terminal_local(run,&o,[8;32],completed()).unwrap();b.archive_success_local(run,&o,[8;32],[6;32]).unwrap();
        b.callback_retired_local(ticket.id()).unwrap();b.callback_retired_local(stop.id()).unwrap();
        assert!(b.hot_busy());b.callback_retired_local(archive_ack).unwrap();assert!(!b.hot_busy());
    }
}
