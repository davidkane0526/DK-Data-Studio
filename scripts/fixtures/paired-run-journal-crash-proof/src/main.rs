//! Synthetic process-termination recovery proof only: no real user files,
//! network, device or measurement runtime. The owning parent creates every
//! temp directory; child paths remain restricted by the exact journal guard.
#[path="ledger.rs"]mod run_control_ledger;
#[path="journal.rs"]mod journal;
use run_control_ledger::{Completion,Ledger,Outcome,Scope,Shutdown,Token};
use journal::{DurableJournal,RecoveryState};
use std::{fs,io::{self,BufRead,Write},path::Path,process::{Command,Stdio},sync::mpsc,time::Duration};

type Result<T>=std::result::Result<T,Box<dyn std::error::Error>>;
fn err()->io::Error{io::Error::new(io::ErrorKind::InvalidData,"synthetic crash proof failed")}
fn need(b:bool)->Result<()>{if b{Ok(())}else{Err(err().into())}}
fn t(n:u8)->Token{Token::from_bytes([n;16]).expect("synthetic token")}
fn scope()->Scope{Scope{peer:[1;32],epoch:1,owner:[2;32],recipe:[3;32],binding:[4;32],selection:t(9)}}
#[derive(Clone,Copy)]
enum Mode{Committed,TerminalPending,UnknownShutdown,Archived}
impl Mode{
    fn parse(s:&str)->Result<Self>{match s{"committed"=>Ok(Self::Committed),"pending-archive"=>Ok(Self::TerminalPending),"unknown-shutdown"=>Ok(Self::UnknownShutdown),"archived"=>Ok(Self::Archived),_=>Err(err().into())}}
    fn label(self)->&'static str{match self{Self::Committed=>"committed",Self::TerminalPending=>"pending-archive",Self::UnknownShutdown=>"unknown-shutdown",Self::Archived=>"archived"}}
    fn count(self)->usize{match self{Self::Committed=>2,Self::TerminalPending=>4,Self::UnknownShutdown|Self::Archived=>5}}
    fn recovery(self)->RecoveryState{match self{Self::Committed=>RecoveryState::CommittedUncertain,Self::TerminalPending=>RecoveryState::TerminalArchivePending,Self::UnknownShutdown=>RecoveryState::ShutdownBlocked,Self::Archived=>RecoveryState::TerminalHistory}}
}
fn ld<T>(r:std::result::Result<T,run_control_ledger::Error>)->Result<T>{r.map_err(|_|err().into())}
fn marker(mode:Mode)->String{format!("DURABLE CHILD READY {} records={}",mode.label(),mode.count())}
fn worker(root:&Path,mode:Mode)->Result<()>{
    let s=scope();
    let mut ledger=ld(Ledger::new(s.clone(),DurableJournal::create(root,s.clone())?))?;
    ld(ledger.reserve(&s,t(1),t(9)))?;
    ld(ledger.claim(&s,t(1),t(2)))?;
    if !matches!(mode,Mode::Committed){
        ld(ledger.bind_local(t(1),t(2),t(3)))?;
        let unknown=matches!(mode,Mode::UnknownShutdown);
        ld(ledger.terminal_local(t(3),Completion{outcome:if unknown{Outcome::Failed}else{Outcome::Completed},
            shutdown:if unknown{Shutdown::Unknown}else{Shutdown::NotStarted},rows:40}))?;
        if !matches!(mode,Mode::TerminalPending){ld(ledger.archived_local(t(3),t(4)))?;}
    }
    need(ledger.journal().events().len()==mode.count())?;
    // Marker only after every journal+anchor flush and sync_all returned.
    // Deliberately retain the exclusive writer forever until parent kills us.
    println!("{}",marker(mode));io::stdout().flush()?;
    loop{
        // Keep the concrete ledger and exclusive lock observably live.
        std::hint::black_box(&ledger);
        std::thread::park_timeout(Duration::from_secs(60));
    }
}
fn inspect(root:&Path,mode:Mode)->Result<()>{
    let s=scope();
    let log=root.join("paired-run-control-v1.log");
    let anchor=root.join("paired-run-control-v1.anchor");
    let before=(fs::read(&log)?,fs::read(&anchor)?);
    let j=DurableJournal::reopen_for_inspection(root,s.clone())?;
    need(j.events().len()==mode.count()&&j.recovery_state()==mode.recovery()&&j.is_recovery_only())?;
    // Demonstrate the exact reopened journal cannot be reused by a newly
    // constructed blank ledger to reserve/claim any new measurement.
    let mut fresh=ld(Ledger::new(s.clone(),j))?;
    need(fresh.reserve(&s,t(7),t(9)).is_err()&&fresh.hot_busy())?;
    need(fresh.claim(&s,t(7),t(8)).is_err())?;
    drop(fresh);
    let after=(fs::read(&log)?,fs::read(&anchor)?);
    need(before==after)?;
    let j=DurableJournal::reopen_for_inspection(root,s)?;
    need(j.events().len()==mode.count()&&j.recovery_state()==mode.recovery())?;
    println!("RECOVERY REOPEN {} state={:?} records={} bytesUnchanged=true emptyLedgerBlocked=true",mode.label(),mode.recovery(),mode.count());
    Ok(())
}
fn prove(mode:Mode)->Result<()>{
    let root=tempfile::Builder::new().prefix("paired-run-journal-crash-").tempdir()?;
    let exe=std::env::current_exe()?;
    let mut child=Command::new(&exe).arg("worker").arg(root.path()).arg(mode.label())
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
    let stdout=child.stdout.take().ok_or_else(err)?;
    let(tx,rx)=mpsc::sync_channel(1);
    let reader=std::thread::spawn(move||{
        let mut line=String::new();let result=io::BufReader::new(stdout).read_line(&mut line);
        let _=tx.send(result.map(|_|line));
    });
    let ready=rx.recv_timeout(Duration::from_secs(15));
    let ready=matches!(ready,Ok(Ok(ref line)) if line.trim_end()==marker(mode));
    if !ready{
        let _=child.kill();let _=child.wait();let _=reader.join();return Err(err().into())
    }
    // No ordinary process exit/Drop. On Unix Child::kill sends SIGKILL;
    // on Windows it uses TerminateProcess. Confirm process really is live.
    if child.try_wait()?.is_some(){return Err(err().into())}
    child.kill()?;let status=child.wait()?;let _=reader.join();
    need(!status.success())?;
    #[cfg(unix)]{use std::os::unix::process::ExitStatusExt;need(status.signal()==Some(9))?;}
    #[cfg(windows)]{
        // std Child::kill uses TerminateProcess(handle, 1). A successful
        // normal process exit is separately rejected above.
        need(status.code()==Some(1))?;
        println!("WINDOWS TERMINATEPROCESS EXIT CODE 1 {}",mode.label());
    }
    println!("PARENT FORCED TERMINATION {} records={}",mode.label(),mode.count());
    let inspected=Command::new(&exe).arg("inspect").arg(root.path()).arg(mode.label())
        .stdin(Stdio::null()).stderr(Stdio::null()).output()?;
    need(inspected.status.success())?;
    let expected=format!("RECOVERY REOPEN {} state={:?} records={} bytesUnchanged=true emptyLedgerBlocked=true",mode.label(),mode.recovery(),mode.count());
    let actual=String::from_utf8(inspected.stdout)?;
    need(actual.trim_end()==expected)?;println!("{expected}");
    Ok(())
}
fn main()->Result<()>{
    let args=std::env::args_os().collect::<Vec<_>>();
    match args.len(){
        1=>{for mode in [Mode::Committed,Mode::TerminalPending,Mode::UnknownShutdown,Mode::Archived]{prove(mode)?;}
            println!("CRASH RECOVERY PROOF 4/4 realForcedTermination=true reopenSeparateProcess=true");Ok(())}
        4=>{
            let mode=Mode::parse(args[3].to_str().ok_or_else(err)?)?;
            let root=Path::new(&args[2]);
            match args[1].to_str(){Some("worker")=>worker(root,mode),Some("inspect")=>inspect(root,mode),_=>Err(err().into())}
        }
        _=>Err(err().into())
    }
}
