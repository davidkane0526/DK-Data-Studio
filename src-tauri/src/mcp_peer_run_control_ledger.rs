//! Synthetic selected-routine receipt/owner state machine. std-only.
//! No networking, I/O, instruments, driver, filesystem or authorization UI.
//! All mutating methods are called under one external serial actor. Journal
//! implementations must append atomically/durably before returning Ok;
//! MemoryJournal models ordering only and proves nothing about fsync/crash.
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Token([u8; 16]);
impl Token {
    /// Production caller supplies independently generated CSPRNG bytes.
    pub fn from_bytes(bytes: [u8;16]) -> Result<Self, Error> {
        if bytes == [0;16] { Err(Error::InvalidToken) } else { Ok(Self(bytes)) }
    }
    pub fn as_bytes(&self)->&[u8;16]{&self.0}
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Scope {
    pub peer: [u8;32],
    pub epoch: u64,
    pub owner: [u8;32],       // project/tab/mount/native document fingerprint
    pub recipe: [u8;32],      // exact saved selected routine, including loops
    pub binding: [u8;32],     // local device/session/topology/signed component
    pub selection: Token,     // approved opaque public selection token
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error { InvalidToken, InvalidScope, Revoked, Offline, Busy, ShutdownBlocked,
    Conflict, UnknownRequest, WrongRun, WrongPermit, AlreadyClaimed, InvalidStage, JournalFailed }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage { Reserved, Committed, Running, Stopping, TerminalPendingArchive, Archived, Rejected, Uncertain }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome { Completed, Stopped, Failed }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shutdown { NotStarted, Confirmed, CommandsSent, Unknown, Failed }
impl Shutdown {
    fn blocks(self)->bool { matches!(self,Self::Unknown|Self::Failed) }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Completion { pub outcome:Outcome, pub shutdown:Shutdown, pub rows:u64 }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Receipt {
    pub request:Token, pub stage:Stage, pub run:Option<Token>, pub completion:Option<Completion>,
    pub stop_pending:bool, pub stop_requested:bool,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Operation { Start{selection:Token}, Stop{run:Token} }
#[derive(Clone, Copy, Debug)]
struct Record { operation:Operation, start:Token }
#[derive(Clone, Copy, Debug)]
struct Job {
    stage:Stage, permit:Option<Token>, reserved_run:Option<Token>, run:Option<Token>, completion:Option<Completion>,
    stop_latched:bool, stop_requested:bool, archive_receipt:Option<Token>,
}
impl Job {
    fn receipt(self, request:Token)->Receipt {
        Receipt{request,stage:self.stage,run:self.run,completion:self.completion,
            stop_pending:self.stop_latched&&!self.stop_requested&&self.completion.is_none(),
            stop_requested:self.stop_requested}
    }
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    Reserve{request:Token,selection:Token},
    Claim{request:Token,permit:Token},
    /// V2 preserves a preallocated native identity before any launch permit leaves native. Still not a running identity.
    ClaimV2{request:Token,permit:Token,run:Token},
    Bind{request:Token,permit:Token,run:Token},
    NoLaunch{request:Token,permit:Token},
    StopIntent{request:Token,run:Token,start:Token},
    Revoke{start:Option<Token>},
    StopRequested{start:Token,run:Token},
    Terminal{start:Token,run:Token,completion:Completion},
    Archived{start:Token,run:Token,archive_receipt:Token},
    Uncertain{start:Token},
    AbandonReserved{start:Token},
    /// Recovery-only positive original terminal/archive evidence. The live
    /// Ledger never emits this event and cannot use it to create a run.
    RecoveredArchive{start:Token,run:Token,completion:Completion,evidence:Token},
}
pub trait Journal {
    /// An Err means the write could not be confirmed, not that it definitely
    /// did not reach the real durable medium. Ledger fails closed.
    fn append(&mut self, scope:&Scope, event:Event)->Result<(),()>;
}
#[derive(Default, Debug)]
pub struct MemoryJournal { pub events:Vec<(Scope,Event)>, pub refuse_next:bool }
impl Journal for MemoryJournal{
    fn append(&mut self, scope:&Scope,event:Event)->Result<(),()>{
        if std::mem::take(&mut self.refuse_next){return Err(())}
        self.events.push((scope.clone(),event));Ok(())
    }
}
/// Single use return value. Never serialize or expose this to the peer.
#[derive(Debug, PartialEq, Eq)]
pub struct Commit { request:Token, permit:Token }
impl Commit{
    pub fn request(&self)->Token{self.request}
    pub fn permit(&self)->Token{self.permit}
}
/// Local exact run stop request; not a physical shutdown receipt.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StopInstruction { pub start:Token, pub run:Token }

pub struct Ledger<J:Journal> {
    scope:Scope, journal:J, revoked:bool, online:bool, shutdown_blocked:bool, journal_fault:bool,
    records:BTreeMap<Token,Record>, jobs:BTreeMap<Token,Job>, active:Option<Token>,
    seen_permits:BTreeSet<Token>, reserved_runs:BTreeSet<Token>, seen_runs:BTreeSet<Token>, activity:BTreeSet<Token>,
}
impl<J:Journal> Ledger<J>{
    pub fn new(scope:Scope,journal:J)->Result<Self,Error>{
        if scope.epoch==0||[scope.peer,scope.owner,scope.recipe,scope.binding].iter().any(|x|*x==[0;32]){return Err(Error::InvalidScope)}
        Ok(Self{scope,journal,revoked:false,online:true,shutdown_blocked:false,journal_fault:false,
            records:BTreeMap::new(),jobs:BTreeMap::new(),active:None,seen_permits:BTreeSet::new(),reserved_runs:BTreeSet::new(),seen_runs:BTreeSet::new(),activity:BTreeSet::new()})
    }
    pub fn journal(&self)->&J{&self.journal}
    pub fn journal_mut(&mut self)->&mut J{&mut self.journal}
    fn scope_ok(&self,scope:&Scope)->Result<(),Error>{
        if self.scope!=*scope{return Err(Error::InvalidScope)}
        if self.revoked{return Err(Error::Revoked)}
        if self.journal_fault{return Err(Error::JournalFailed)}
        Ok(())
    }
    fn emit(&mut self,event:Event)->Result<(),Error>{
        if self.journal.append(&self.scope,event).is_err(){
            self.journal_fault=true;
            // Fail closed for all future starts. If a prior commit may have
            // resulted in a run, preserve the stop latch, never erase it.
            if let Some(id)=self.active{if let Some(job)=self.jobs.get_mut(&id){
                if matches!(job.stage,Stage::Committed|Stage::Running|Stage::Stopping|Stage::Uncertain){job.stop_latched=true;}
            }}
            return Err(Error::JournalFailed)
        }
        Ok(())
    }
    fn receipt(&self,request:Token)->Result<Receipt,Error>{
        let rec=self.records.get(&request).ok_or(Error::UnknownRequest)?;
        let job=self.jobs.get(&rec.start).ok_or(Error::UnknownRequest)?;
        Ok(job.receipt(request))
    }
    fn lookup_run(&self,run:Token)->Result<Token,Error>{
        self.jobs.iter().find_map(|(&id,j)|(j.run==Some(run)).then_some(id)).ok_or(Error::WrongRun)
    }
    pub fn reserve(&mut self,scope:&Scope,request:Token,selection:Token)->Result<Receipt,Error>{
        self.scope_ok(scope)?;
        let operation=Operation::Start{selection};
        if let Some(rec)=self.records.get(&request){
            return if rec.operation==operation{self.receipt(request)}else{Err(Error::Conflict)}
        }
        if selection!=self.scope.selection{return Err(Error::InvalidScope)}
        if !self.online{return Err(Error::Offline)}
        if self.shutdown_blocked{return Err(Error::ShutdownBlocked)}
        if self.active.is_some()||!self.activity.is_empty(){return Err(Error::Busy)}
        self.emit(Event::Reserve{request,selection})?;
        self.records.insert(request,Record{operation,start:request});
        self.jobs.insert(request,Job{stage:Stage::Reserved,permit:None,reserved_run:None,run:None,completion:None,stop_latched:false,stop_requested:false,archive_receipt:None});
        self.active=Some(request);self.receipt(request)
    }
    /// Linearization against revoke. Return Commit exactly once and only
    /// after append succeeded. Caller must use exact local saved recipe and
    /// current native owner, not a renderer-supplied routine.
    pub fn claim(&mut self,scope:&Scope,request:Token,permit:Token)->Result<Commit,Error>{
        self.claim_inner(scope,request,permit,None)
    }
    /// New native path: atomically persist the exact preallocated run token
    /// with the one-time claim. The token is not public until actual Bind.
    pub fn claim_v2(&mut self,scope:&Scope,request:Token,permit:Token,run:Token)->Result<Commit,Error>{
        self.claim_inner(scope,request,permit,Some(run))
    }
    fn claim_inner(&mut self,scope:&Scope,request:Token,permit:Token,reserved_run:Option<Token>)->Result<Commit,Error>{
        self.scope_ok(scope)?;
        if !self.online{return Err(Error::Offline)}
        let job=self.jobs.get(&request).ok_or(Error::UnknownRequest)?;
        if job.stage!=Stage::Reserved{return Err(Error::AlreadyClaimed)}
        if self.active!=Some(request)||self.seen_permits.contains(&permit){return Err(Error::WrongPermit)}
        if let Some(run)=reserved_run{
            if self.seen_runs.contains(&run)||self.reserved_runs.contains(&run){return Err(Error::WrongRun)}
            self.emit(Event::ClaimV2{request,permit,run})?;
            self.reserved_runs.insert(run);
        }else{self.emit(Event::Claim{request,permit})?;}
        self.seen_permits.insert(permit);
        let job=self.jobs.get_mut(&request).unwrap();job.permit=Some(permit);job.reserved_run=reserved_run;job.stage=Stage::Committed;
        Ok(Commit{request,permit})
    }
    /// Owner-only callback after the one committed launch binds its opaque run
    /// identity. Allowed after revoke, so stop-after-binding cannot be lost.
    /// If bind persistence fails, retain known identity in memory, mark
    /// uncertain, and expose exact local pending_stop; never issue new start.
    pub fn bind_local(&mut self,request:Token,permit:Token,run:Token)->Result<Receipt,Error>{
        let job=self.jobs.get(&request).ok_or(Error::UnknownRequest)?;
        if job.permit!=Some(permit){return Err(Error::WrongPermit)}
        if job.run==Some(run){return self.receipt(request)}
        if self.active!=Some(request)||!matches!(job.stage,Stage::Committed|Stage::Uncertain)||job.run.is_some()||self.seen_runs.contains(&run){return Err(Error::WrongRun)}
        if job.reserved_run.is_some_and(|expected|expected!=run)||job.reserved_run.is_none()&&self.reserved_runs.contains(&run){return Err(Error::WrongRun)}
        let uncertain=job.stage==Stage::Uncertain;
        let wrote=self.emit(Event::Bind{request,permit,run});
        let job=self.jobs.get_mut(&request).unwrap();
        job.run=Some(run);self.seen_runs.insert(run);
        if wrote.is_err(){job.stage=Stage::Uncertain;job.stop_latched=true;return Err(Error::JournalFailed)}
        job.stage=if uncertain{Stage::Uncertain}else{Stage::Running};
        if uncertain{job.stop_latched=true;}
        self.receipt(request)
    }
    /// Owner-only exact negative launch evidence. A private local bridge
    /// must prove runtime was never invoked AND permanently retire its
    /// single-use launch permit. No network error, COM timeout, lost
    /// callback, unknown launch result or remote input qualifies.
    pub fn reject_before_launch_local(&mut self,request:Token,permit:Token)->Result<Receipt,Error>{
        let job=self.jobs.get(&request).ok_or(Error::UnknownRequest)?;
        if job.permit!=Some(permit){return Err(Error::WrongPermit)}
        if job.stage==Stage::Rejected&&job.run.is_none(){return self.receipt(request)}
        if self.active!=Some(request)||job.run.is_some()||!matches!(job.stage,Stage::Committed|Stage::Uncertain){
            return Err(Error::InvalidStage)
        }
        // Do not clear ownership if journal append is unconfirmed.
        // Recording genuine no-launch is not a physical shutdown claim.
        self.emit(Event::NoLaunch{request,permit})?;
        let job=self.jobs.get_mut(&request).unwrap();
        job.stage=Stage::Rejected;job.stop_latched=false;job.stop_requested=false;
        self.active=None;
        // A prior unknown physical shutdown could not have admitted this
        // request. Only this unbound uncertain commit may have set the
        // blocker; positive no-launch evidence retires that uncertainty.
        self.shutdown_blocked=false;
        self.receipt(request)
    }
    /// Remote request, scoped to the exact bound remote-owned run only.
    /// The returned receipt does not mean the output has physically stopped.
    pub fn request_stop(&mut self,scope:&Scope,request:Token,run:Token)->Result<Receipt,Error>{
        self.scope_ok(scope)?;
        let operation=Operation::Stop{run};
        if let Some(rec)=self.records.get(&request){
            return if rec.operation==operation{self.receipt(request)}else{Err(Error::Conflict)}
        }
        if !self.online{return Err(Error::Offline)}
        let start=self.lookup_run(run)?;
        let job=self.jobs[&start];
        if !matches!(job.stage,Stage::Running|Stage::Stopping|Stage::TerminalPendingArchive|Stage::Archived|Stage::Uncertain){return Err(Error::InvalidStage)}
        self.emit(Event::StopIntent{request,run,start})?;
        self.records.insert(request,Record{operation,start});
        let job=self.jobs.get_mut(&start).unwrap();
        if self.active==Some(start)&&job.completion.is_none(){job.stop_latched=true;}
        self.receipt(request)
    }
    /// Local user/owner revocation, or detected immutable scope change. Deny
    /// remote calls immediately even if append fails. No dropping owned run.
    pub fn revoke_local(&mut self)->Result<(),Error>{
        if self.revoked{return Ok(())}
        self.revoked=true;
        let result=self.emit(Event::Revoke{start:self.active});
        if let Some(id)=self.active{
            let job=self.jobs.get_mut(&id).unwrap();
            match job.stage{
                Stage::Reserved=>{job.stage=Stage::Rejected;self.active=None;},
                Stage::Committed|Stage::Running|Stage::Stopping|Stage::Uncertain=>job.stop_latched=true,
                _=>{}
            }
        }
        result
    }
    pub fn observe_scope(&mut self,current:&Scope)->Result<(),Error>{
        if self.scope!=*current{self.revoke_local()?;return Err(Error::InvalidScope)}
        self.scope_ok(current)
    }
    /// Loss of the authenticated peer transport never implies user stop.
    /// No new commits while offline; an already committed owner remains.
    pub fn network_lost(&mut self)->Result<(),Error>{
        self.online=false;
        if let Some(start)=self.active{
            if self.jobs[&start].stage==Stage::Reserved{
                // No committed work: retire the unclaimed intent. Reconnect
                // and querying the same request must not become a new start.
                let r=self.emit(Event::AbandonReserved{start});
                self.jobs.get_mut(&start).unwrap().stage=Stage::Rejected;
                self.active=None;return r
            }
        }
        Ok(())
    }
    /// Only the transport's successful exact authenticated revalidation
    /// calls this; no automatic replay of queued intents or launches.
    pub fn network_restored(&mut self,scope:&Scope)->Result<(),Error>{self.scope_ok(scope)?;self.online=true;Ok(())}
    /// Read-only exact local instruction, retrievable until acknowledged.
    /// Adapter must make delivery idempotent for the exact owned run.
    pub fn pending_stop(&self)->Option<StopInstruction>{
        let start=self.active?;let job=self.jobs.get(&start)?;
        if job.stop_latched&&!job.stop_requested&&job.completion.is_none(){
            Some(StopInstruction{start,run:job.run?})
        }else{None}
    }
    pub fn stop_requested_local(&mut self,instruction:StopInstruction)->Result<(),Error>{
        let id=instruction.start;
        let job=self.jobs.get(&id).ok_or(Error::UnknownRequest)?;
        if job.run!=Some(instruction.run){return Err(Error::WrongRun)}
        if job.stop_requested{return Ok(())}
        if self.pending_stop()!=Some(instruction){return Err(Error::InvalidStage)}
        // This receipt acknowledges a stop request, not physical output.
        self.emit(Event::StopRequested{start:id,run:instruction.run})?;
        let job=self.jobs.get_mut(&id).unwrap();job.stop_requested=true;
        if job.stage!=Stage::Uncertain{job.stage=Stage::Stopping;}
        Ok(())
    }
    pub fn terminal_local(&mut self,run:Token,completion:Completion)->Result<(),Error>{
        if completion.rows>9_007_199_254_740_991{return Err(Error::InvalidStage)}
        let start=self.lookup_run(run)?;
        let job=self.jobs.get(&start).unwrap();
        if let Some(old)=job.completion{return if old==completion{Ok(())}else{Err(Error::Conflict)}}
        if self.active!=Some(start)||!matches!(job.stage,Stage::Running|Stage::Stopping|Stage::Uncertain){return Err(Error::InvalidStage)}
        if completion.shutdown.blocks(){self.shutdown_blocked=true}
        self.emit(Event::Terminal{start,run,completion})?;
        let job=self.jobs.get_mut(&start).unwrap();job.stage=Stage::TerminalPendingArchive;job.completion=Some(completion);
        Ok(())
    }
    /// Local append-only result/archive receipt. Never sends raw data. Failed
    /// archive retains active busy and may be retried by the local owner.
    pub fn archived_local(&mut self,run:Token,archive_receipt:Token)->Result<(),Error>{
        let start=self.lookup_run(run)?;
        let job=self.jobs.get(&start).unwrap();
        if job.stage==Stage::Archived{return if job.archive_receipt==Some(archive_receipt){Ok(())}else{Err(Error::Conflict)}}
        if job.stage!=Stage::TerminalPendingArchive||self.active!=Some(start){return Err(Error::InvalidStage)}
        self.emit(Event::Archived{start,run,archive_receipt})?;
        let job=self.jobs.get_mut(&start).unwrap();job.stage=Stage::Archived;job.archive_receipt=Some(archive_receipt);
        self.active=None;Ok(())
    }
    /// Crash/restart recovery must never resurrect a commit token or start.
    /// This helper models a recovered in-memory receipt; persistent replay
    /// construction and proof are deliberately not implemented here.
    pub fn recover_uncertain_local(&mut self)->Result<(),Error>{
        self.revoked=true;
        if let Some(start)=self.active{
            let stage=self.jobs[&start].stage;
            if stage==Stage::Reserved{
                // A reservation never authorizes actual execution.
                return self.recover_reserved(start)
            }
            if matches!(stage,Stage::Committed|Stage::Running|Stage::Stopping|Stage::Uncertain){
                let result=self.emit(Event::Uncertain{start});
                let job=self.jobs.get_mut(&start).unwrap();job.stage=Stage::Uncertain;job.stop_latched=true;
                self.shutdown_blocked=true;return result
            }
        }
        Ok(())
    }
    fn recover_reserved(&mut self,start:Token)->Result<(),Error>{
        let r=self.emit(Event::Revoke{start:Some(start)});
        self.jobs.get_mut(&start).unwrap().stage=Stage::Rejected;self.active=None;r
    }
    pub fn status_by_request(&self,scope:&Scope,request:Token)->Result<Receipt,Error>{
        self.scope_ok(scope)?;self.receipt(request)
    }
    pub fn status_by_run(&self,scope:&Scope,run:Token)->Result<Receipt,Error>{
        self.scope_ok(scope)?;self.receipt(self.lookup_run(run)?)
    }
    pub fn local_receipt(&self,request:Token)->Result<Receipt,Error>{self.receipt(request)}
    /// External native callbacks/monitor/archive tasks keep opaque activity
    /// receipts until actual retirement. No remote caller can release these.
    pub fn activity_begin_local(&mut self,token:Token)->Result<(),Error>{
        if !self.activity.insert(token){return Err(Error::Conflict)}Ok(())
    }
    pub fn activity_end_local(&mut self,token:Token)->Result<(),Error>{
        if !self.activity.remove(&token){return Err(Error::UnknownRequest)}Ok(())
    }
    /// Receipt ledger busy, separate from the surrounding transport listener
    /// and global hardware witness. Terminal persisted receipts are inert;
    /// uncertain durability/physical shutdown remain fail closed.
    pub fn hot_busy(&self)->bool{
        self.active.is_some()||!self.activity.is_empty()||self.journal_fault||self.shutdown_blocked
    }
    pub fn shutdown_blocked(&self)->bool{self.shutdown_blocked}
}

#[cfg(test)]
mod tests{
    use super::*;
    fn t(n:u8)->Token{Token::from_bytes([n;16]).unwrap()}
    fn scope()->Scope{Scope{peer:[1;32],epoch:1,owner:[2;32],recipe:[3;32],binding:[4;32],selection:t(9)}}
    fn fresh()->Ledger<MemoryJournal>{Ledger::new(scope(),MemoryJournal::default()).unwrap()}
    fn start(l:&mut Ledger<MemoryJournal>){let s=scope();l.reserve(&s,t(1),s.selection).unwrap();l.claim(&s,t(1),t(2)).unwrap();l.bind_local(t(1),t(2),t(3)).unwrap();}
    fn finish(l:&mut Ledger<MemoryJournal>,shutdown:Shutdown){l.terminal_local(t(3),Completion{outcome:Outcome::Completed,shutdown,rows:17}).unwrap();l.archived_local(t(3),t(8)).unwrap();}
    #[test] fn twenty_same_requests_one_reserve_one_commit(){
        let mut l=fresh();let s=scope();
        for _ in 0..20{assert_eq!(l.reserve(&s,t(1),s.selection).unwrap().stage,Stage::Reserved)}
        assert_eq!(l.claim(&s,t(1),t(2)).unwrap(),Commit{request:t(1),permit:t(2)});
        for _ in 0..20{assert_eq!(l.claim(&s,t(1),t(2)),Err(Error::AlreadyClaimed))}
        assert_eq!(l.journal().events.len(),2);
    }
    #[test] fn twenty_concurrent_requests_via_serial_actor_one_synthetic_launch(){
        use std::sync::{Arc,Mutex,Barrier,atomic::{AtomicUsize,Ordering}};
        let ledger=Arc::new(Mutex::new(fresh()));let ready=Arc::new(Barrier::new(20));
        let launches=Arc::new(AtomicUsize::new(0));let mut jobs=Vec::new();
        for _ in 0..20{
            let l=ledger.clone();let b=ready.clone();let c=launches.clone();
            jobs.push(std::thread::spawn(move||{
                let s=scope();b.wait();let mut l=l.lock().unwrap();
                l.reserve(&s,t(1),s.selection).unwrap();
                if let Ok(commit)=l.claim(&s,t(1),t(2)){
                    assert!(matches!(l.journal().events.last(),Some((_,Event::Claim{..}))));
                    c.fetch_add(1,Ordering::SeqCst);
                    l.bind_local(commit.request(),commit.permit(),t(3)).unwrap();
                }
            }));
        }
        for j in jobs{j.join().unwrap();}
        assert_eq!(launches.load(Ordering::SeqCst),1);
        assert_eq!(ledger.lock().unwrap().journal().events.len(),3);
    }
    #[test] fn simultaneous_distinct_intent_and_conflicting_request(){
        let mut l=fresh();let s=scope();start(&mut l);
        assert_eq!(l.reserve(&s,t(5),s.selection),Err(Error::Busy));
        assert_eq!(l.reserve(&s,t(1),t(7)),Err(Error::Conflict));
        assert_eq!(l.request_stop(&s,t(1),t(3)),Err(Error::Conflict));
    }
    #[test] fn revoke_before_claim_rejects_zero_commit(){
        let mut l=fresh();let s=scope();l.reserve(&s,t(1),s.selection).unwrap();l.revoke_local().unwrap();
        assert_eq!(l.claim(&s,t(1),t(2)),Err(Error::Revoked));
        assert_eq!(l.local_receipt(t(1)).unwrap().stage,Stage::Rejected);assert!(!l.hot_busy());
    }
    #[test] fn revoke_after_commit_latches_exact_stop_after_binding(){
        let mut l=fresh();let s=scope();l.reserve(&s,t(1),s.selection).unwrap();l.claim(&s,t(1),t(2)).unwrap();l.revoke_local().unwrap();
        assert!(l.hot_busy());assert!(l.pending_stop().is_none());
        assert_eq!(l.bind_local(t(1),t(7),t(3)),Err(Error::WrongPermit));
        l.bind_local(t(1),t(2),t(3)).unwrap();
        assert_eq!(l.pending_stop(),Some(StopInstruction{start:t(1),run:t(3)}));
        l.stop_requested_local(l.pending_stop().unwrap()).unwrap();assert!(l.pending_stop().is_none());assert!(l.hot_busy());
        finish(&mut l,Shutdown::CommandsSent);assert!(!l.hot_busy());
        assert_eq!(l.status_by_request(&s,t(1)),Err(Error::Revoked));
    }
    #[test] fn edit_or_switch_scope_irrevocable_even_return_to_a(){
        for kind in 0..4{let mut l=fresh();let s=scope();let mut b=s.clone();l.reserve(&s,t(1),s.selection).unwrap();
            match kind{0=>b.recipe=[7;32],1=>b.owner=[7;32],2=>b.binding=[7;32],_=>b.epoch=2}
            assert_eq!(l.observe_scope(&b),Err(Error::InvalidScope));assert_eq!(l.claim(&s,t(1),t(2)),Err(Error::Revoked));}
    }
    #[test] fn wrong_peer_and_selection_rejected_without_receipt(){
        let mut l=fresh();let s=scope();let mut b=s.clone();b.peer=[7;32];
        assert_eq!(l.reserve(&b,t(1),s.selection),Err(Error::InvalidScope));
        assert_eq!(l.reserve(&s,t(1),t(7)),Err(Error::InvalidScope));assert!(l.journal().events.is_empty());
    }
    #[test] fn wrong_run_and_deferred_stop(){
        let mut l=fresh();let s=scope();start(&mut l);
        assert_eq!(l.request_stop(&s,t(4),t(7)),Err(Error::WrongRun));assert!(l.pending_stop().is_none());
        for _ in 0..20{l.request_stop(&s,t(4),t(3)).unwrap();}
        let inst=l.pending_stop().unwrap();l.stop_requested_local(inst).unwrap();l.stop_requested_local(inst).unwrap();
        assert_eq!(l.local_receipt(t(1)).unwrap().stage,Stage::Stopping);assert!(l.hot_busy());
        assert_eq!(l.journal().events.iter().filter(|(_,e)|matches!(e,Event::StopIntent{..})).count(),1);
        finish(&mut l,Shutdown::Confirmed);assert!(!l.hot_busy());
    }
    #[test] fn network_loss_not_a_stop_or_replay(){
        let mut l=fresh();let s=scope();start(&mut l);l.network_lost().unwrap();
        assert!(l.pending_stop().is_none());assert_eq!(l.local_receipt(t(1)).unwrap().stage,Stage::Running);
        assert_eq!(l.reserve(&s,t(7),s.selection),Err(Error::Offline));l.network_restored(&s).unwrap();
        assert_eq!(l.reserve(&s,t(1),s.selection).unwrap().stage,Stage::Running);
    }
    #[test] fn archive_pending_and_failure_keep_busy(){
        let mut l=fresh();start(&mut l);
        l.terminal_local(t(3),Completion{outcome:Outcome::Completed,shutdown:Shutdown::CommandsSent,rows:10}).unwrap();
        assert!(l.hot_busy());l.journal_mut().refuse_next=true;
        assert_eq!(l.archived_local(t(3),t(8)),Err(Error::JournalFailed));assert!(l.hot_busy());
        assert_eq!(l.local_receipt(t(1)).unwrap().stage,Stage::TerminalPendingArchive);
        l.archived_local(t(3),t(8)).unwrap();assert_eq!(l.local_receipt(t(1)).unwrap().stage,Stage::Archived);
        assert!(l.hot_busy(),"uncertain durability is conservatively still busy");
    }
    #[test] fn archived_receipt_inert_and_new_intent_possible(){
        let mut l=fresh();start(&mut l);finish(&mut l,Shutdown::CommandsSent);assert!(!l.hot_busy());
        l.archived_local(t(3),t(8)).unwrap();
        assert_eq!(l.archived_local(t(3),t(7)),Err(Error::Conflict));
        let s=scope();assert_eq!(l.reserve(&s,t(1),s.selection).unwrap().stage,Stage::Archived);
        assert_eq!(l.reserve(&s,t(7),s.selection).unwrap().stage,Stage::Reserved);
        assert_eq!(l.request_stop(&s,t(4),t(3)).unwrap().stage,Stage::Archived);assert!(l.pending_stop().is_none());
    }
    #[test] fn unknown_shutdown_blocks_next_even_archived(){
        let mut l=fresh();start(&mut l);finish(&mut l,Shutdown::Unknown);assert!(l.hot_busy());assert!(l.shutdown_blocked());
        let s=scope();assert_eq!(l.reserve(&s,t(7),s.selection),Err(Error::ShutdownBlocked));
    }
    #[test] fn lost_reply_recovery_no_new_commit(){
        let mut l=fresh();let s=scope();l.reserve(&s,t(1),s.selection).unwrap();l.claim(&s,t(1),t(2)).unwrap();
        l.recover_uncertain_local().unwrap();assert_eq!(l.local_receipt(t(1)).unwrap().stage,Stage::Uncertain);
        assert_eq!(l.claim(&s,t(1),t(2)),Err(Error::Revoked));assert!(l.hot_busy());
        // An already committed launch may report its actual binding late.
        l.bind_local(t(1),t(2),t(3)).unwrap();
        assert_eq!(l.pending_stop(),Some(StopInstruction{start:t(1),run:t(3)}));
        assert_eq!(l.local_receipt(t(1)).unwrap().stage,Stage::Uncertain);
    }
    #[test] fn lost_network_retires_unclaimed_intent_without_replay(){
        let mut l=fresh();let s=scope();l.reserve(&s,t(1),s.selection).unwrap();
        l.network_lost().unwrap();assert!(!l.hot_busy());l.network_restored(&s).unwrap();
        assert_eq!(l.reserve(&s,t(1),s.selection).unwrap().stage,Stage::Rejected);
        assert_eq!(l.claim(&s,t(1),t(2)),Err(Error::AlreadyClaimed));
        assert_eq!(l.reserve(&s,t(7),s.selection).unwrap().stage,Stage::Reserved);
    }
    #[test] fn append_failure_before_claim_returns_no_commit(){
        let mut l=fresh();let s=scope();l.reserve(&s,t(1),s.selection).unwrap();l.journal_mut().refuse_next=true;
        assert_eq!(l.claim(&s,t(1),t(2)),Err(Error::JournalFailed));
        assert_eq!(l.local_receipt(t(1)).unwrap().stage,Stage::Reserved);assert!(l.hot_busy());
        assert_eq!(l.claim(&s,t(1),t(2)),Err(Error::JournalFailed));
    }
    #[test] fn bind_append_failure_retains_exact_run_and_stop_latch(){
        let mut l=fresh();let s=scope();l.reserve(&s,t(1),s.selection).unwrap();l.claim(&s,t(1),t(2)).unwrap();l.journal_mut().refuse_next=true;
        assert_eq!(l.bind_local(t(1),t(2),t(3)),Err(Error::JournalFailed));
        assert_eq!(l.pending_stop(),Some(StopInstruction{start:t(1),run:t(3)}));assert!(l.hot_busy());
    }
    #[test] fn callbacks_are_busy_even_after_archive_and_no_mutation_on_bad_end(){
        let mut l=fresh();start(&mut l);l.activity_begin_local(t(4)).unwrap();finish(&mut l,Shutdown::Confirmed);
        assert!(l.hot_busy());assert_eq!(l.activity_end_local(t(6)),Err(Error::UnknownRequest));
        assert!(l.hot_busy());l.activity_end_local(t(4)).unwrap();assert!(!l.hot_busy());
    }
    #[test] fn revoke_after_claim_before_invocation_exact_no_launch_retires(){
        let mut l=fresh();let s=scope();l.reserve(&s,t(1),s.selection).unwrap();
        let commit=l.claim(&s,t(1),t(2)).unwrap();l.revoke_local().unwrap();
        assert_eq!(l.reject_before_launch_local(commit.request(),t(7)),Err(Error::WrongPermit));
        assert!(l.hot_busy());
        let r=l.reject_before_launch_local(commit.request(),commit.permit()).unwrap();
        assert_eq!(r.stage,Stage::Rejected);assert!(r.run.is_none());assert!(!r.stop_pending);
        assert!(!l.hot_busy());assert!(l.pending_stop().is_none());
        assert_eq!(l.reject_before_launch_local(t(1),t(2)).unwrap(),r);
        assert_eq!(l.bind_local(t(1),t(2),t(3)),Err(Error::WrongRun));
        assert_eq!(l.journal().events.iter().filter(|(_,e)|matches!(e,Event::NoLaunch{..})).count(),1);
    }
    #[test] fn no_launch_rejects_actual_already_bound_run(){
        let mut l=fresh();start(&mut l);
        assert_eq!(l.reject_before_launch_local(t(1),t(2)),Err(Error::InvalidStage));
        assert!(l.hot_busy());assert_eq!(l.local_receipt(t(1)).unwrap().stage,Stage::Running);
    }
    #[test] fn exact_local_negative_evidence_can_resolve_unbound_uncertainty(){
        let mut l=fresh();let s=scope();l.reserve(&s,t(1),s.selection).unwrap();l.claim(&s,t(1),t(2)).unwrap();
        l.recover_uncertain_local().unwrap();assert!(l.shutdown_blocked());
        l.reject_before_launch_local(t(1),t(2)).unwrap();
        assert!(!l.hot_busy());assert!(!l.shutdown_blocked());assert_eq!(l.local_receipt(t(1)).unwrap().stage,Stage::Rejected);
        assert_eq!(l.reserve(&s,t(7),s.selection),Err(Error::Revoked));
    }
    #[test] fn no_launch_journal_failure_is_sticky_and_keeps_ownership(){
        let mut l=fresh();let s=scope();l.reserve(&s,t(1),s.selection).unwrap();l.claim(&s,t(1),t(2)).unwrap();
        l.journal_mut().refuse_next=true;
        assert_eq!(l.reject_before_launch_local(t(1),t(2)),Err(Error::JournalFailed));assert!(l.hot_busy());
        assert_eq!(l.local_receipt(t(1)).unwrap().stage,Stage::Committed);
        l.reject_before_launch_local(t(1),t(2)).unwrap();
        assert_eq!(l.local_receipt(t(1)).unwrap().stage,Stage::Rejected);assert!(l.hot_busy());
        assert_eq!(l.reserve(&s,t(7),s.selection),Err(Error::JournalFailed));
    }
    #[test] fn not_started_is_not_confirmed_but_does_not_block_next_preflight(){
        let mut l=fresh();start(&mut l);finish(&mut l,Shutdown::NotStarted);
        assert_eq!(l.local_receipt(t(1)).unwrap().completion.unwrap().shutdown,Shutdown::NotStarted);
        assert!(!l.shutdown_blocked());assert!(!l.hot_busy());
        let s=scope();assert_eq!(l.reserve(&s,t(7),s.selection).unwrap().stage,Stage::Reserved);
    }
    #[test]fn claim_v2_is_durable_exact_not_public_running_identity(){
        let mut l=fresh();let s=scope();l.reserve(&s,t(1),s.selection).unwrap();
        let c=l.claim_v2(&s,t(1),t(2),t(3)).unwrap();assert_eq!(c.permit(),t(2));
        assert_eq!(l.journal().events.last().unwrap().1,Event::ClaimV2{request:t(1),permit:t(2),run:t(3)});
        assert_eq!(l.status_by_request(&s,t(1)).unwrap().run,None);assert_eq!(l.status_by_run(&s,t(3)),Err(Error::WrongRun));
        assert!(l.pending_stop().is_none());assert_eq!(l.claim_v2(&s,t(1),t(2),t(3)),Err(Error::AlreadyClaimed));
        assert_eq!(l.bind_local(t(1),t(2),t(4)),Err(Error::WrongRun));assert_eq!(l.journal().events.len(),2);
        assert_eq!(l.request_stop(&s,t(7),t(3)),Err(Error::WrongRun));
        assert_eq!(l.bind_local(t(1),t(2),t(3)).unwrap().run,Some(t(3)));assert_eq!(l.bind_local(t(1),t(2),t(3)).unwrap().run,Some(t(3)));
        assert_eq!(l.journal().events.len(),3);
    }
    #[test]fn claim_v2_no_launch_requires_exact_live_proof_and_never_reuses_identity(){
        let mut l=fresh();let s=scope();l.reserve(&s,t(1),s.selection).unwrap();l.claim_v2(&s,t(1),t(2),t(3)).unwrap();
        assert_eq!(l.reject_before_launch_local(t(1),t(4)),Err(Error::WrongPermit));
        assert_eq!(l.reject_before_launch_local(t(1),t(2)).unwrap().run,None);assert!(!l.hot_busy());
        l.reserve(&s,t(5),s.selection).unwrap();assert_eq!(l.claim_v2(&s,t(5),t(6),t(3)),Err(Error::WrongRun));
        l.claim_v2(&s,t(5),t(6),t(7)).unwrap();assert_eq!(l.bind_local(t(5),t(6),t(3)),Err(Error::WrongRun));
        l.bind_local(t(5),t(6),t(7)).unwrap();assert_eq!(l.reject_before_launch_local(t(5),t(6)),Err(Error::InvalidStage));
    }
    #[test]fn claim_v2_failed_durable_write_never_issues_permit(){
        let mut l=fresh();let s=scope();l.reserve(&s,t(1),s.selection).unwrap();l.journal_mut().refuse_next=true;
        assert_eq!(l.claim_v2(&s,t(1),t(2),t(3)),Err(Error::JournalFailed));assert!(l.hot_busy());
        assert_eq!(l.claim_v2(&s,t(1),t(2),t(3)),Err(Error::JournalFailed));assert_eq!(l.journal().events.len(),1);
        assert!(l.bind_local(t(1),t(2),t(3)).is_err());
    }

}
