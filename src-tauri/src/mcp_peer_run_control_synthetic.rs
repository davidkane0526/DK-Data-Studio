//! Disposable hosted synthetic owner only. No real measurement runtime,
//! instrument, project data, command, network, file or authorization code.
//! The containing native fixture must independently attest owner and lease.
use super::{Result,reject,run_control_ledger as ledger,run_control_codec as codec};
use ring::rand::{SecureRandom,SystemRandom};
use std::{collections::BTreeSet,sync::Arc,time::Duration};
use tokio::{sync::Mutex,task::JoinHandle};

const POINTS:u64=40;
const TICK:Duration=Duration::from_millis(200);
const OLD:[FixtureRecord;2]=[FixtureRecord::Legacy(31,47),FixtureRecord::Legacy(59,71)];
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum FixtureRecord{Legacy(u64,u64),Terminal{rows:u64,outcome:ledger::Outcome}}
#[derive(Clone,Copy,Debug)]
struct Progress{run:ledger::Token,rows:u64}

pub(super) fn fresh_token()->Result<ledger::Token>{
    let mut bytes=[0u8;16];
    SystemRandom::new().fill(&mut bytes).map_err(|_|reject())?;
    ledger::Token::from_bytes(bytes).map_err(|_|reject().into())
}
pub(super) fn token_hex(t:ledger::Token)->String{
    const HEX:&[u8;16]=b"0123456789abcdef";
    let mut s=String::with_capacity(32);
    for b in t.as_bytes(){s.push(HEX[(b>>4)as usize]as char);s.push(HEX[(b&15)as usize]as char)}
    s
}
fn token(s:&str)->Result<ledger::Token>{
    if s.len()!=32||!s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){return Err(reject().into())}
    let mut bytes=[0u8;16];
    for (i,b) in bytes.iter_mut().enumerate(){*b=u8::from_str_radix(&s[i*2..i*2+2],16).map_err(|_|reject())?}
    ledger::Token::from_bytes(bytes).map_err(|_|reject().into())
}
fn ld<T>(r:std::result::Result<T,ledger::Error>)->Result<T>{r.map_err(|_|reject().into())}

#[derive(Clone,Debug,PartialEq,Eq,serde::Serialize)]
#[serde(rename_all="camelCase")]
pub(super) struct SyntheticSummary{
    pub starts:u64,
    pub completed:u64,
    pub stopped:u64,
    pub appended:u64,
    pub legacy_count:u64,
    pub legacy_unchanged:bool,
    pub busy:bool,
    pub retired:bool,
}
struct State{
    scope:ledger::Scope,
    ledger:ledger::Ledger<ledger::MemoryJournal>,
    selection:codec::SelectedRoutine,
    records:Vec<FixtureRecord>,
    progress:Option<Progress>,
    task:Option<JoinHandle<()>>,
    starts:u64,
    start_requests:BTreeSet<ledger::Token>,
    retired:bool,
}
impl State{
    fn busy(&self)->bool{
        self.ledger.hot_busy()||self.task.as_ref().is_some_and(|t|!t.is_finished())
    }
    fn summary(&self)->SyntheticSummary{
        let appended=&self.records[OLD.len()..];
        let count=|outcome|appended.iter().filter(|row|matches!(row,FixtureRecord::Terminal{outcome:o,..} if *o==outcome)).count() as u64;
        SyntheticSummary{starts:self.starts,completed:count(ledger::Outcome::Completed),stopped:count(ledger::Outcome::Stopped),
            appended:appended.len() as u64,legacy_count:OLD.len() as u64,legacy_unchanged:self.records.get(..OLD.len())==Some(OLD.as_slice()),busy:self.busy(),retired:self.retired}
    }
    fn selected(&self)->codec::SelectedRoutine{
        let mut selected=self.selection.clone();
        if self.retired{selected.can_start=false;selected.blocker=codec::Blocker::StaleSelection;selected.stop_capability=codec::StopCapability::Unavailable}
        else if self.ledger.shutdown_blocked(){selected.can_start=false;selected.blocker=codec::Blocker::ShutdownUnknown}
        else if self.busy(){selected.can_start=false;selected.blocker=codec::Blocker::Busy}
        selected
    }
    fn receipt(&self,r:ledger::Receipt)->codec::Receipt{
        use ledger::Stage;
        let state=match r.stage{
            Stage::Reserved=>codec::ReceiptState::Reserved,Stage::Committed=>codec::ReceiptState::Committed,
            Stage::Running=>codec::ReceiptState::Running,Stage::Stopping=>codec::ReceiptState::Stopping,
            Stage::TerminalPendingArchive|Stage::Archived=>codec::ReceiptState::Terminal,
            Stage::Rejected=>codec::ReceiptState::Rejected,Stage::Uncertain=>codec::ReceiptState::Uncertain,
        };
        let outcome=r.completion.map(|c|match c.outcome{ledger::Outcome::Completed=>codec::Outcome::Completed,
            ledger::Outcome::Stopped=>codec::Outcome::Stopped,ledger::Outcome::Failed=>codec::Outcome::Failed});
        let rows=r.completion.map(|c|c.rows).or_else(||self.progress.filter(|p|Some(p.run)==r.run).map(|p|p.rows));
        // Synthetic runner produces only a known fixed count, no data values.
        let points=r.run.map(|_|POINTS);
        let shutdown=if let Some(c)=r.completion{
            match c.shutdown{ledger::Shutdown::NotStarted=>codec::Shutdown::NotStarted,
                ledger::Shutdown::Confirmed=>codec::Shutdown::Confirmed,ledger::Shutdown::CommandsSent=>codec::Shutdown::CommandsSent,
                ledger::Shutdown::Unknown=>codec::Shutdown::Unknown,ledger::Shutdown::Failed=>codec::Shutdown::Failed}
        }else if r.stage==Stage::Rejected||r.stage==Stage::Reserved{codec::Shutdown::NotApplicable}
        else if r.stage==Stage::Uncertain{codec::Shutdown::Unknown}else{codec::Shutdown::Pending};
        let archive=match r.stage{Stage::TerminalPendingArchive=>codec::Archive::Pending,Stage::Archived=>codec::Archive::Archived,
            Stage::Reserved|Stage::Rejected=>codec::Archive::NotApplicable,_=>codec::Archive::Pending};
        codec::Receipt{state,outcome,run_token:r.run.map(token_hex),rows,points,shutdown,archive,stop_pending:r.stop_pending,stop_requested:r.stop_requested}
    }
    fn request_ack(&mut self)->Result<()>{
        if let Some(inst)=self.ledger.pending_stop(){ld(self.ledger.stop_requested_local(inst))?;}
        Ok(())
    }
    fn append_terminal(&mut self,run:ledger::Token,rows:u64,outcome:ledger::Outcome)->Result<()>{
        let archive=fresh_token()?;
        // No device exists, so this cannot claim real physical shutdown or
        // even real shutdown commands. Append count-only synthetic result.
        ld(self.ledger.terminal_local(run,ledger::Completion{outcome,shutdown:ledger::Shutdown::NotStarted,rows}))?;
        self.records.push(FixtureRecord::Terminal{rows,outcome});
        ld(self.ledger.archived_local(run,archive))?;
        self.progress=None;
        Ok(())
    }
}
pub(super) struct SyntheticRunActor{
    state:Arc<Mutex<State>>,
    // All peer dispatch and local retire linearize through this serial lock.
    // The finite worker owns only state, allowing retire to await it.
    serial:Mutex<()>,
    activity:Arc<()>,
}
impl SyntheticRunActor{
    pub(super) fn new(scope:ledger::Scope,selection:codec::SelectedRoutine,activity:Arc<()>)->Result<Self>{
        if !selection.checked()||!selection.can_start||selection.selection_token!=token_hex(scope.selection){return Err(reject().into())}
        let ledger=ld(ledger::Ledger::new(scope.clone(),ledger::MemoryJournal::default()))?;
        Ok(Self{state:Arc::new(Mutex::new(State{scope,ledger,selection,records:OLD.to_vec(),progress:None,task:None,starts:0,start_requests:BTreeSet::new(),retired:false})),serial:Mutex::new(()),activity})
    }
    pub(super) async fn dispatch(&self,op:codec::Op)->Result<codec::Output>{
        let _serial=self.serial.lock().await;
        let mut s=self.state.lock().await;
        if s.retired{return Err(reject().into())}
        let scope=s.scope.clone();
        let output=match op{
            codec::Op::SelectedRoutine=>codec::Output::Selected(s.selected()),
            codec::Op::Start{request_id,selection_token}=>{
                let request=token(&request_id)?;let selection=token(&selection_token)?;
                // Exact receipt replays must never launch even if terminal.
                // If no prior receipt, a previous local task still unwinding
                // bars a new reservation until its activity really retires.
                if s.ledger.local_receipt(request).is_err()&&s.busy(){return Err(reject().into())}
                let permit=fresh_token()?;let run=fresh_token()?;
                let r=ld(s.ledger.reserve(&scope,request,selection))?;
                s.start_requests.insert(request);
                if r.stage==ledger::Stage::Reserved{
                    // The single-use commit is appended before the sole
                    // synthetic launch boundary. There is no actual driver.
                    let commit=ld(s.ledger.claim(&scope,request,permit))?;
                    let r=ld(s.ledger.bind_local(commit.request(),commit.permit(),run))?;
                    s.starts+=1;
                    s.progress=Some(Progress{run,rows:0});
                    let state=self.state.clone();let activity=self.activity.clone();
                    s.task=Some(tokio::spawn(async move{
                        let _activity=activity;
                        loop{
                            tokio::time::sleep(TICK).await;
                            let mut s=state.lock().await;
                            let Some(progress)=s.progress else{break};
                            if progress.run!=run{break}
                            if s.request_ack().is_err(){break}
                            let Ok(receipt)=s.ledger.local_receipt(request)else{break};
                            let stopping=receipt.stop_requested;
                            let rows=if stopping{progress.rows}else{(progress.rows+1).min(POINTS)};
                            s.progress=Some(Progress{run,rows});
                            if stopping||rows==POINTS{
                                let outcome=if stopping{ledger::Outcome::Stopped}else{ledger::Outcome::Completed};
                                if s.append_terminal(run,rows,outcome).is_err(){break}
                                break
                            }
                        }
                    }));
                    codec::Output::Receipt(s.receipt(r))
                }else{codec::Output::Receipt(s.receipt(r))}
            }
            codec::Op::Stop{request_id,run_token}=>{
                let request=token(&request_id)?;let run=token(&run_token)?;
                // Request and acknowledge the actual synthetic owner only.
                // Stopping remains distinct from terminal until a worker tick.
                ld(s.ledger.request_stop(&scope,request,run))?;s.request_ack()?;
                codec::Output::Receipt(s.receipt(ld(s.ledger.local_receipt(request))?))
            }
            codec::Op::Status{lookup}=>{
                let r=match lookup{
                    codec::RunLookup::RunToken(run)=>ld(s.ledger.status_by_run(&scope,token(&run)?))?,
                    codec::RunLookup::StartRequestId(request)=>{
                        let request=token(&request)?;
                        if !s.start_requests.contains(&request){return Err(reject().into())}
                        ld(s.ledger.status_by_request(&scope,request))?
                    },
                };
                codec::Output::Receipt(s.receipt(r))
            }
            // Protocol-only ops are answered by codec, never this actor.
            codec::Op::Init|codec::Op::Ping|codec::Op::List=>return Err(reject().into()),
        };
        let valid=match &output{codec::Output::Selected(s)=>s.checked(),codec::Output::Receipt(r)=>r.checked()};
        if !valid{return Err(reject().into())}Ok(output)
    }
    /// Local owner revoke, not a short network request ending. The exact
    /// started synthetic run stops at its next safe tick, records terminal,
    /// archives, and the worker is awaited before returning.
    pub(super) async fn retire(&self)->Result<SyntheticSummary>{
        let _serial=self.serial.lock().await;
        let task={
            let mut s=self.state.lock().await;
            s.retired=true;ld(s.ledger.revoke_local())?;s.request_ack()?;s.task.take()
        };
        if let Some(task)=task{task.await.map_err(|_|reject())?}
        let summary=self.state.lock().await.summary();
        if summary.busy||!summary.legacy_unchanged{return Err(reject().into())}Ok(summary)
    }
    pub(super) async fn summary(&self)->SyntheticSummary{
        // In particular do not report an idle snapshot while retire has
        // removed a task handle and is still awaiting its actual shutdown.
        let _serial=self.serial.lock().await;
        self.state.lock().await.summary()
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    fn t(n:u8)->ledger::Token{ledger::Token::from_bytes([n;16]).unwrap()}
    fn fixture()->SyntheticRunActor{
        let scope=ledger::Scope{peer:[1;32],epoch:1,owner:[2;32],recipe:[3;32],binding:[4;32],selection:t(9)};
        let selection=codec::SelectedRoutine{selection_token:token_hex(t(9)),steps:vec![codec::RoutineStep::DcSystem,codec::RoutineStep::DcPointByPoint],loop_count:1,
            can_start:true,blocker:codec::Blocker::None,stop_capability:codec::StopCapability::OwnedRunOnly};
        SyntheticRunActor::new(scope,selection,Arc::new(())).unwrap()
    }
    fn start(id:u8)->codec::Op{codec::Op::Start{request_id:token_hex(t(id)),selection_token:token_hex(t(9))}}
    fn receipt(out:codec::Output)->codec::Receipt{let codec::Output::Receipt(r)=out else{panic!("receipt required")};r}
    #[tokio::test]
    async fn synthetic_owner_explicit_stop_and_revoke_exact_two_launches(){
        let actor=Arc::new(fixture());let mut requests=Vec::new();
        for _ in 0..20{let actor=actor.clone();requests.push(tokio::spawn(async move{receipt(actor.dispatch(start(1)).await.unwrap())}));}
        let first=requests.remove(0).await.unwrap();let first_run=first.run_token.clone().unwrap();
        for request in requests{assert_eq!(request.await.unwrap().run_token.as_deref(),Some(first_run.as_str()));}
        assert_eq!(actor.summary().await.starts,1);assert_eq!(actor.summary().await.appended,0);
        assert!(actor.dispatch(start(2)).await.is_err());
        assert!(actor.dispatch(codec::Op::Stop{request_id:token_hex(t(4)),run_token:token_hex(t(7))}).await.is_err());
        tokio::time::sleep(Duration::from_millis(220)).await;
        let stop=codec::Op::Stop{request_id:token_hex(t(4)),run_token:first_run.clone()};
        let r=receipt(actor.dispatch(stop.clone()).await.unwrap());assert!(r.stop_requested);assert_eq!(r.state,codec::ReceiptState::Stopping);
        assert_eq!(receipt(actor.dispatch(stop).await.unwrap()).run_token.as_deref(),Some(first_run.as_str()));
        assert!(actor.dispatch(codec::Op::Status{lookup:codec::RunLookup::StartRequestId(token_hex(t(4)))}).await.is_err(),"a stop request cannot masquerade as the original start id");
        let end=tokio::time::Instant::now()+Duration::from_secs(3);
        while actor.summary().await.busy{assert!(tokio::time::Instant::now()<end);tokio::time::sleep(Duration::from_millis(25)).await;}
        let r=receipt(actor.dispatch(start(1)).await.unwrap());assert_eq!(r.state,codec::ReceiptState::Terminal);assert_eq!(r.shutdown,codec::Shutdown::NotStarted);
        let r=receipt(actor.dispatch(start(2)).await.unwrap());assert_ne!(r.run_token.as_deref(),Some(first_run.as_str()));
        let final_state=actor.retire().await.unwrap();
        assert_eq!(final_state.starts,2);assert_eq!(final_state.stopped,2);assert_eq!(final_state.appended,2);
        assert!(final_state.legacy_unchanged&&!final_state.busy&&final_state.retired);
        assert!(actor.dispatch(start(3)).await.is_err());
    }
    #[tokio::test]
    async fn synthetic_finite_autonomous_run_completes_and_appends_only_terminal(){
        let actor=fixture();
        let r=receipt(actor.dispatch(start(1)).await.unwrap());assert_eq!(r.points,Some(40));assert_eq!(r.rows,Some(0));
        let end=tokio::time::Instant::now()+Duration::from_secs(12);
        loop{
            let s=actor.summary().await;assert!(s.legacy_unchanged);
            if !s.busy{assert_eq!(s.completed,1);assert_eq!(s.appended,1);break}
            assert!(tokio::time::Instant::now()<end);
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        let r=receipt(actor.dispatch(start(1)).await.unwrap());assert_eq!(r.rows,Some(40));
        assert_eq!(r.shutdown,codec::Shutdown::NotStarted);assert_eq!(r.archive,codec::Archive::Archived);
        assert!(!actor.retire().await.unwrap().busy);
    }
    #[tokio::test]
    async fn rejects_wrong_selection_and_unknown_run_without_start(){
        let actor=fixture();assert!(actor.dispatch(codec::Op::Start{request_id:token_hex(t(1)),selection_token:token_hex(t(7))}).await.is_err());
        assert!(actor.dispatch(codec::Op::Status{lookup:codec::RunLookup::RunToken(token_hex(t(5)))}).await.is_err());
        assert_eq!(actor.summary().await.starts,0);assert!(!actor.retire().await.unwrap().busy);
    }
}
