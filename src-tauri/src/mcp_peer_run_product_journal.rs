//! Isolated durable journal candidate. No production directory, real device,
//! credentials, networking, raw measurement data or automatic replay.
//! Current threat boundary: torn/partial writes, one-file truncation or
//! modification, concurrent writer and non-coincident valid-tail rollback.
//! SHA256 is not keyed: an attacker who can coherently rewrite both files can
//! make a new valid history. An external authenticated monotonic anchor and
//! stronger directory-handle containment are prerequisites for production.
use super::run_control_ledger::{Completion,Event,Journal,Outcome,Scope,Shutdown,Token};
use ring::{digest::{digest,SHA256},rand::{SecureRandom,SystemRandom}};
use std::{collections::{BTreeMap,BTreeSet},fs::File,io::{self,Read,Seek,SeekFrom,Write},path::{Path,PathBuf}};

const LOG:&str="paired-run-control-v1.log";
const ANCHOR:&str="paired-run-control-v1.anchor";
const LOCK:&str="paired-run-control-v1.lock";
const VERSION:u16=1;
const LOG_MAGIC:&[u8;8]=b"DKPRLOG1";
const ANCHOR_MAGIC:&[u8;8]=b"DKPRANC1";
const HEADER_SIZE:usize=210; // magic8 + version2 + scope152 + nonce16 + SHA32
const FRAME_SIZE:usize=136; // sequence8 + previous32 + payload64 + SHA32
const ANCHOR_SIZE:usize=104; // sequence8 + frame hash32 + previous32 + SHA32
// No user authorization count/time limit and no fixed record-count cap.
// Frame sizes, u64 arithmetic, actual filesystem and memory remain limits.
const MAX_ROWS:u64=9_007_199_254_740_991;
fn bad(message:&'static str)->io::Error{io::Error::new(io::ErrorKind::InvalidData,message)}
fn hash(bytes:&[u8])->[u8;32]{digest(&SHA256,bytes).as_ref().try_into().expect("SHA256 size")}
fn arr<const N:usize>(bytes:&[u8])->io::Result<[u8;N]>{bytes.try_into().map_err(|_|bad("invalid fixed length"))}
fn valid_scope(s:&Scope)->bool{s.epoch!=0&&[s.peer,s.owner,s.recipe,s.binding].iter().all(|b|*b!=[0;32])}
fn encode_scope(s:&Scope,out:&mut Vec<u8>){
    out.extend_from_slice(&s.peer);out.extend_from_slice(&s.epoch.to_le_bytes());out.extend_from_slice(&s.owner);
    out.extend_from_slice(&s.recipe);out.extend_from_slice(&s.binding);out.extend_from_slice(s.selection.as_bytes());
}
fn header(magic:&[u8;8],scope:&Scope,nonce:[u8;16])->Vec<u8>{
    let mut bytes=Vec::with_capacity(HEADER_SIZE);
    bytes.extend_from_slice(magic);bytes.extend_from_slice(&VERSION.to_le_bytes());
    encode_scope(scope,&mut bytes);bytes.extend_from_slice(&nonce);let h=hash(&bytes);bytes.extend_from_slice(&h);bytes
}
fn verified_header(bytes:&[u8],magic:&[u8;8],scope:&Scope)->io::Result<([u8;16],[u8;32])>{
    if bytes.len()!=HEADER_SIZE{return Err(bad("invalid header length"))}
    let nonce=arr(&bytes[162..178])?;
    if nonce==[0;16]||bytes!=header(magic,scope,nonce){return Err(bad("header identity/version/hash mismatch"))}
    Ok((nonce,arr(&bytes[178..210])?))
}
fn outcome_byte(v:Outcome)->u8{match v{Outcome::Completed=>1,Outcome::Stopped=>2,Outcome::Failed=>3}}
fn shutdown_byte(v:Shutdown)->u8{match v{Shutdown::NotStarted=>1,Shutdown::Confirmed=>2,Shutdown::CommandsSent=>3,Shutdown::Unknown=>4,Shutdown::Failed=>5}}
fn valid_recovered_completion(c:Completion)->bool{
    c.rows<=MAX_ROWS&&matches!(c.shutdown,Shutdown::CommandsSent|Shutdown::Confirmed|Shutdown::NotStarted)&&
    (c.shutdown!=Shutdown::NotStarted||c.rows==0)&&(c.outcome!=Outcome::Completed||c.rows!=0)
}
fn encode_event(event:&Event)->io::Result<[u8;64]>{
    let mut p=Vec::with_capacity(64);
    let add=|p:&mut Vec<u8>,t:Token|p.extend_from_slice(t.as_bytes());
    match *event{
        Event::Reserve{request,selection}=>{p.push(1);add(&mut p,request);add(&mut p,selection)}
        Event::Claim{request,permit}=>{p.push(2);add(&mut p,request);add(&mut p,permit)}
        Event::ClaimV2{request,permit,run}=>{p.push(12);add(&mut p,request);add(&mut p,permit);add(&mut p,run)}
        Event::Bind{request,permit,run}=>{p.push(3);add(&mut p,request);add(&mut p,permit);add(&mut p,run)}
        Event::NoLaunch{request,permit}=>{p.push(4);add(&mut p,request);add(&mut p,permit)}
        Event::StopIntent{request,run,start}=>{p.push(5);add(&mut p,request);add(&mut p,run);add(&mut p,start)}
        Event::Revoke{start}=>{p.push(6);if let Some(t)=start{add(&mut p,t)}else{p.extend_from_slice(&[0u8;16])}}
        Event::StopRequested{start,run}=>{p.push(7);add(&mut p,start);add(&mut p,run)}
        Event::Terminal{start,run,completion}=>{
            if completion.rows>MAX_ROWS{return Err(bad("row count out of range"))}
            p.push(8);add(&mut p,start);add(&mut p,run);p.push(outcome_byte(completion.outcome));p.push(shutdown_byte(completion.shutdown));p.extend_from_slice(&completion.rows.to_le_bytes())
        }
        Event::Archived{start,run,archive_receipt}=>{p.push(9);add(&mut p,start);add(&mut p,run);add(&mut p,archive_receipt)}
        Event::Uncertain{start}=>{p.push(10);add(&mut p,start)}
        Event::AbandonReserved{start}=>{p.push(11);add(&mut p,start)}
        Event::RecoveredArchive{start,run,completion,evidence}=>{
            if !valid_recovered_completion(completion){return Err(bad("invalid recovered completion"))}
            p.push(13);add(&mut p,start);add(&mut p,run);p.push(outcome_byte(completion.outcome));p.push(shutdown_byte(completion.shutdown));p.extend_from_slice(&completion.rows.to_le_bytes());add(&mut p,evidence);
        }
    }
    p.resize(64,0);arr(&p)
}
fn decode_event(p:[u8;64])->io::Result<Event>{
    let t=|n:usize|Token::from_bytes(arr(&p[n..n+16])?).map_err(|_|bad("invalid opaque token"));
    let e=match p[0]{
        1=>Event::Reserve{request:t(1)?,selection:t(17)?},
        2=>Event::Claim{request:t(1)?,permit:t(17)?},
        3=>Event::Bind{request:t(1)?,permit:t(17)?,run:t(33)?},
        4=>Event::NoLaunch{request:t(1)?,permit:t(17)?},
        5=>Event::StopIntent{request:t(1)?,run:t(17)?,start:t(33)?},
        6=>Event::Revoke{start:if p[1..17]==[0;16]{None}else{Some(t(1)?)}},
        7=>Event::StopRequested{start:t(1)?,run:t(17)?},
        8=>{
            let outcome=match p[33]{1=>Outcome::Completed,2=>Outcome::Stopped,3=>Outcome::Failed,_=>return Err(bad("invalid outcome"))};
            let shutdown=match p[34]{1=>Shutdown::NotStarted,2=>Shutdown::Confirmed,3=>Shutdown::CommandsSent,4=>Shutdown::Unknown,5=>Shutdown::Failed,_=>return Err(bad("invalid shutdown"))};
            Event::Terminal{start:t(1)?,run:t(17)?,completion:Completion{outcome,shutdown,rows:u64::from_le_bytes(arr(&p[35..43])?)}}
        }
        9=>Event::Archived{start:t(1)?,run:t(17)?,archive_receipt:t(33)?},
        10=>Event::Uncertain{start:t(1)?},
        11=>Event::AbandonReserved{start:t(1)?},
        12=>Event::ClaimV2{request:t(1)?,permit:t(17)?,run:t(33)?},
        13=>{
            let outcome=match p[33]{1=>Outcome::Completed,2=>Outcome::Stopped,3=>Outcome::Failed,_=>return Err(bad("invalid recovered outcome"))};
            let shutdown=match p[34]{1=>Shutdown::NotStarted,2=>Shutdown::Confirmed,3=>Shutdown::CommandsSent,_=>return Err(bad("invalid recovered shutdown"))};
            Event::RecoveredArchive{start:t(1)?,run:t(17)?,completion:Completion{outcome,shutdown,rows:u64::from_le_bytes(arr(&p[35..43])?)},evidence:t(43)?}
        }
        _=>return Err(bad("unknown event tag"))
    };
    // Reject every noncanonical padding/reserved byte, even if rehashed.
    if encode_event(&e)?!=p{return Err(bad("noncanonical event"))}Ok(e)
}
fn frame(seq:u64,prev:[u8;32],record:[u8;64])->Vec<u8>{
    let mut b=Vec::with_capacity(FRAME_SIZE);b.extend_from_slice(&seq.to_le_bytes());b.extend_from_slice(&prev);b.extend_from_slice(&record);
    let h=hash(&b);b.extend_from_slice(&h);b
}
fn expected_len(count:u64,frame_size:usize)->io::Result<u64>{
    count.checked_mul(frame_size as u64).and_then(|n|n.checked_add(HEADER_SIZE as u64)).ok_or_else(||bad("journal length overflow"))
}
fn anchor(seq:u64,record_hash:[u8;32],prev:[u8;32])->Vec<u8>{
    let mut b=Vec::with_capacity(ANCHOR_SIZE);b.extend_from_slice(&seq.to_le_bytes());b.extend_from_slice(&record_hash);b.extend_from_slice(&prev);
    let h=hash(&b);b.extend_from_slice(&h);b
}

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum Phase{Reserved,Committed,Bound,Stopping,Uncertain,Terminal,Archived,Rejected}
#[derive(Clone,Copy)]
struct Run{phase:Phase,permit:Option<Token>,reserved_run:Option<Token>,run:Option<Token>,completion:Option<Completion>,stop_latched:bool,stop_requested:bool}
#[derive(Default)]
struct History{
    active:Option<Token>, revoked:bool, shutdown_blocked:bool,
    jobs:BTreeMap<Token,Run>, requests:BTreeSet<Token>, permits:BTreeSet<Token>, reserved_runs:BTreeSet<Token>, runs:BTreeSet<Token>,
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub enum RecoveryState{Empty,TerminalHistory,UnclaimedReservation,CommittedUncertain,BoundUncertain,TerminalArchivePending,ShutdownBlocked}
/// Read-only native evidence for an unresolved, unbound commit. Legacy
/// Claim has no exact reserved identity; never infer no-launch from None.
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub struct UnboundClaim{pub request:Token,pub permit:Token,pub reserved_run:Option<Token>}
/// Exact native V2 claim identity, never serialized to an MCP peer.
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub struct RecoveryTarget{pub start:Token,pub run:Token}
impl History{
    fn recoverable_target(&self)->Option<RecoveryTarget>{
        let start=self.active?;let j=self.jobs.get(&start)?;let run=j.reserved_run?;
        if j.permit.is_none()||j.run.is_some_and(|r|r!=run)||!matches!(j.phase,Phase::Committed|Phase::Bound|Phase::Stopping|Phase::Uncertain|Phase::Terminal){return None}
        // Explicit original uncertain/failed physical terminal may NEVER be
        // rewritten. Only missing native ACK uncertainty may be resolved.
        if j.completion.is_some_and(|c|!valid_recovered_completion(c)){return None}
        Some(RecoveryTarget{start,run})
    }
    /// Complete replay and current active state must prove that no native
    /// Claim (legacy or V2) has ever authorized this reserved request.
    fn unclaimed_start(&self)->Option<Token>{
        let start=self.active?;let j=self.jobs.get(&start)?;
        (!self.revoked&&!self.shutdown_blocked&&j.phase==Phase::Reserved&&j.permit.is_none()&&j.reserved_run.is_none()&&j.run.is_none()&&!j.stop_latched&&!j.stop_requested).then_some(start)
    }
    fn recovery_run(&self)->Option<Token>{
        let job=self.jobs.get(&self.active?)?;
        if matches!(job.phase,Phase::Committed|Phase::Bound|Phase::Stopping|Phase::Uncertain|Phase::Terminal){job.run.or(job.reserved_run)}else{None}
    }
    fn unbound_claim(&self)->Option<UnboundClaim>{
        let request=self.active?;let job=self.jobs.get(&request)?;
        if !matches!(job.phase,Phase::Committed|Phase::Uncertain)||job.run.is_some(){return None}
        Some(UnboundClaim{request,permit:job.permit?,reserved_run:job.reserved_run})
    }
    fn state(&self)->RecoveryState{
        if let Some(id)=self.active{
            match self.jobs[&id].phase{
                Phase::Reserved=>RecoveryState::UnclaimedReservation,
                Phase::Committed=>RecoveryState::CommittedUncertain,
                Phase::Bound|Phase::Stopping=>RecoveryState::BoundUncertain,
                Phase::Uncertain=>if self.jobs[&id].run.is_some(){RecoveryState::BoundUncertain}else{RecoveryState::CommittedUncertain},
                Phase::Terminal=>RecoveryState::TerminalArchivePending,
                _=>RecoveryState::ShutdownBlocked,
            }
        }else if self.shutdown_blocked{RecoveryState::ShutdownBlocked}
        else if self.requests.is_empty(){RecoveryState::Empty}else{RecoveryState::TerminalHistory}
    }
    fn active_job(&self,id:Token)->io::Result<&Run>{
        if self.active!=Some(id){return Err(bad("event not owned by active start"))}
        self.jobs.get(&id).ok_or_else(||bad("missing active start"))
    }
    // Read-only validation before disk append. Do not clone the growing
    // entire receipt index for every event and do not mutate it before
    // both durable writes acknowledge. The same validator is used on replay.
    fn validate(&self,scope:&Scope,e:&Event)->io::Result<()>{
        macro_rules! require {($q:expr)=>{if !$q{return Err(bad("invalid journal event transition"))}}}
        match *e{
            Event::Reserve{request,selection}=>require!(!self.revoked&&!self.shutdown_blocked&&self.active.is_none()&&selection==scope.selection&&!self.requests.contains(&request)),
            Event::Claim{request,permit}=>{
                require!(!self.revoked&&!self.permits.contains(&permit));let job=self.active_job(request)?;
                require!(job.phase==Phase::Reserved)
            }
            Event::ClaimV2{request,permit,run}=>{
                require!(!self.revoked&&!self.permits.contains(&permit)&&!self.runs.contains(&run)&&!self.reserved_runs.contains(&run));
                require!(self.active_job(request)?.phase==Phase::Reserved);
            }
            Event::Bind{request,permit,run}=>{
                require!(!self.runs.contains(&run));let job=self.active_job(request)?;
                require!(matches!(job.phase,Phase::Committed|Phase::Uncertain)&&job.permit==Some(permit)&&job.run.is_none());
                require!(job.reserved_run.map_or(!self.reserved_runs.contains(&run),|expected|expected==run));
            }
            Event::NoLaunch{request,permit}=>{
                let job=self.active_job(request)?;
                require!(matches!(job.phase,Phase::Committed|Phase::Uncertain)&&job.permit==Some(permit)&&job.run.is_none());
            }
            Event::StopIntent{request,run,start}=>{
                require!(!self.revoked&&!self.requests.contains(&request));let job=self.jobs.get(&start).ok_or_else(||bad("missing stop owner"))?;
                require!(job.run==Some(run)&&matches!(job.phase,Phase::Bound|Phase::Stopping|Phase::Uncertain|Phase::Terminal|Phase::Archived));
            }
            Event::Revoke{start}=>require!(!self.revoked&&start==self.active),
            Event::StopRequested{start,run}=>{
                let j=self.active_job(start)?;
                require!(j.run==Some(run)&&j.stop_latched&&!j.stop_requested&&matches!(j.phase,Phase::Bound|Phase::Uncertain));
            }
            Event::Terminal{start,run,completion}=>{
                let j=self.active_job(start)?;
                require!(completion.rows<=MAX_ROWS&&j.run==Some(run)&&matches!(j.phase,Phase::Bound|Phase::Stopping|Phase::Uncertain));
            }
            Event::Archived{start,run,..}=>{
                let j=self.active_job(start)?;require!(j.run==Some(run)&&j.phase==Phase::Terminal);
            }
            Event::Uncertain{start}=>{
                let j=self.active_job(start)?;require!(matches!(j.phase,Phase::Committed|Phase::Bound|Phase::Stopping|Phase::Uncertain));
            }
            Event::AbandonReserved{start}=>{
                require!(self.unclaimed_start()==Some(start));
            }
            Event::RecoveredArchive{start,run,completion,..}=>{
                require!(valid_recovered_completion(completion)&&self.recoverable_target()==Some(RecoveryTarget{start,run}));
                let j=self.active_job(start)?;
                require!(j.completion.map_or(true,|old|old==completion));
            }
        }
        Ok(())
    }
    fn apply(&mut self,scope:&Scope,e:&Event)->io::Result<()>{
        self.validate(scope,e)?;
        match *e{
            Event::Reserve{request,..}=>{
                self.requests.insert(request);
                self.jobs.insert(request,Run{phase:Phase::Reserved,permit:None,reserved_run:None,run:None,completion:None,stop_latched:false,stop_requested:false});self.active=Some(request);
            }
            Event::Claim{request,permit}=>{
                self.permits.insert(permit);let j=self.jobs.get_mut(&request).ok_or_else(||bad("missing validated owner"))?;
                j.phase=Phase::Committed;j.permit=Some(permit);
            }
            Event::ClaimV2{request,permit,run}=>{
                self.permits.insert(permit);self.reserved_runs.insert(run);
                let j=self.jobs.get_mut(&request).ok_or_else(||bad("missing validated owner"))?;
                j.phase=Phase::Committed;j.permit=Some(permit);j.reserved_run=Some(run);
            }
            Event::Bind{request,run,..}=>{
                self.runs.insert(run);let j=self.jobs.get_mut(&request).ok_or_else(||bad("missing validated owner"))?;
                j.run=Some(run);if j.phase!=Phase::Uncertain{j.phase=Phase::Bound}
            }
            Event::NoLaunch{request,..}=>{
                self.jobs.get_mut(&request).ok_or_else(||bad("missing validated owner"))?.phase=Phase::Rejected;
                self.active=None;self.shutdown_blocked=false;
            }
            Event::StopIntent{request,start,..}=>{
                self.requests.insert(request);let j=self.jobs.get_mut(&start).ok_or_else(||bad("missing validated owner"))?;
                if self.active==Some(start)&&j.phase!=Phase::Terminal{j.stop_latched=true}
            }
            Event::Revoke{start}=>{
                self.revoked=true;if let Some(id)=start{let j=self.jobs.get_mut(&id).ok_or_else(||bad("missing validated owner"))?;
                    match j.phase{Phase::Reserved=>{j.phase=Phase::Rejected;self.active=None},Phase::Committed|Phase::Bound|Phase::Stopping|Phase::Uncertain=>j.stop_latched=true,_=>{}}
                }
            }
            Event::StopRequested{start,..}=>{
                let j=self.jobs.get_mut(&start).ok_or_else(||bad("missing validated owner"))?;
                j.stop_requested=true;
                if j.phase!=Phase::Uncertain{j.phase=Phase::Stopping;}
            }
            Event::Terminal{start,completion,..}=>{
                let j=self.jobs.get_mut(&start).ok_or_else(||bad("missing validated owner"))?;j.phase=Phase::Terminal;j.completion=Some(completion);
                self.shutdown_blocked|=matches!(completion.shutdown,Shutdown::Unknown|Shutdown::Failed);
            }
            Event::Archived{start,..}=>{
                self.jobs.get_mut(&start).ok_or_else(||bad("missing validated owner"))?.phase=Phase::Archived;self.active=None;
            }
            Event::Uncertain{start}=>{
                let j=self.jobs.get_mut(&start).ok_or_else(||bad("missing validated owner"))?;
                j.phase=Phase::Uncertain;j.stop_latched=true;self.revoked=true;self.shutdown_blocked=true;
            }
            Event::AbandonReserved{start}=>{
                self.jobs.get_mut(&start).ok_or_else(||bad("missing validated owner"))?.phase=Phase::Rejected;self.active=None;
            }
            Event::RecoveredArchive{start,completion,..}=>{
                let j=self.jobs.get_mut(&start).ok_or_else(||bad("missing validated owner"))?;
                j.phase=Phase::Archived;j.completion=Some(completion);
                // Do not invent Bind or StopRequested. Positive verified
                // archive retires only the missing-ACK owner, permanently.
                self.active=None;self.revoked=true;self.shutdown_blocked=false;
            }
        }
        Ok(())
    }
}
fn open_file(root:&Path,name:&str,create:bool,append:bool)->io::Result<File>{
    // The enclosing manager owns the protected directory chain and the
    // global exclusive writer. The low-level journal is not an IPC API.
    super::private_fs::open_scope_file(root,name,create,append)
}
fn sync_directory(root:&Path)->io::Result<()>{
    #[cfg(unix)]{File::open(root)?.sync_all()?;}
    #[cfg(not(unix))]let _=root;
    // Windows directory entry durability not claimed: sync_all on files and
    // exclusive share modes only; missing any entry is a refusal on reopen.
    Ok(())
}
fn write_sync(file:&mut File,bytes:&[u8])->io::Result<()>{
    file.seek(SeekFrom::End(0))?;file.write_all(bytes)?;file.flush()?;file.sync_all()
}

pub struct DurableJournal{
    _lock:File,log:File,anchor:File,root:PathBuf,scope:Scope,history:History,events:Vec<Event>,
    log_tail:[u8;32],anchor_tail:[u8;32],count:u64,sticky:bool,reopened:bool,
}
impl DurableJournal{
    /// Create exclusively; NEVER overwrites or cleans up earlier evidence.
    pub(super) fn create(root:&Path,scope:Scope)->io::Result<Self>{
        if !valid_scope(&scope){return Err(bad("invalid exact scope"))}
        let lock=open_file(root,LOCK,true,false)?;
        lock.try_lock().map_err(|_|bad("exclusive journal writer unavailable"))?;lock.sync_all()?;
        let mut log=open_file(root,LOG,true,true)?;
        let mut anchor_file=open_file(root,ANCHOR,true,true)?;
        let mut nonce=[0u8;16];SystemRandom::new().fill(&mut nonce).map_err(|_|bad("random nonce unavailable"))?;
        if nonce==[0;16]{return Err(bad("invalid random nonce"))}
        let lh=header(LOG_MAGIC,&scope,nonce);let ah=header(ANCHOR_MAGIC,&scope,nonce);
        write_sync(&mut log,&lh)?;write_sync(&mut anchor_file,&ah)?;sync_directory(root)?;
        Ok(Self{_lock:lock,log,anchor:anchor_file,root:root.to_path_buf(),scope,history:History::default(),events:Vec::new(),log_tail:arr(&lh[178..])?,anchor_tail:arr(&ah[178..])?,count:0,sticky:false,reopened:false})
    }
    /// Existing history is recovery-only: never hand a blank Ledger with a
    /// reopened journal to a start actor. This type refuses all appends on
    /// reopened history; a later explicit recovery layer must adjudicate
    /// exact local run identity and any physical uncertainty.
    pub(super) fn reopen_for_inspection(root:&Path,scope:Scope)->io::Result<Self>{
        if !valid_scope(&scope){return Err(bad("invalid exact scope"))}
        let lock=open_file(root,LOCK,false,false)?;
        lock.try_lock().map_err(|_|bad("exclusive journal writer unavailable"))?;
        if lock.metadata()?.len()!=0{return Err(bad("unexpected lock content"))}
        let mut log=open_file(root,LOG,false,true)?;let mut anchor_file=open_file(root,ANCHOR,false,true)?;
        let len=log.metadata()?.len();let alen=anchor_file.metadata()?.len();
        if len<HEADER_SIZE as u64||alen<HEADER_SIZE as u64{return Err(bad("missing/torn header"))}
        let body=len-HEADER_SIZE as u64;let abody=alen-HEADER_SIZE as u64;
        if body%FRAME_SIZE as u64!=0||abody%ANCHOR_SIZE as u64!=0{return Err(bad("torn journal/anchor frame"))}
        let count=body/FRAME_SIZE as u64;
        if abody/ANCHOR_SIZE as u64!=count{return Err(bad("journal/anchor count mismatch"))}
        if expected_len(count,FRAME_SIZE)?!=len||expected_len(count,ANCHOR_SIZE)?!=alen{return Err(bad("journal length mismatch"))}
        log.seek(SeekFrom::Start(0))?;anchor_file.seek(SeekFrom::Start(0))?;
        let mut lh=[0u8;HEADER_SIZE];let mut ah=[0u8;HEADER_SIZE];
        log.read_exact(&mut lh)?;anchor_file.read_exact(&mut ah)?;
        let(ln,mut log_tail)=verified_header(&lh,LOG_MAGIC,&scope)?;
        let(an,mut anchor_tail)=verified_header(&ah,ANCHOR_MAGIC,&scope)?;
        if ln!=an{return Err(bad("journal/anchor incarnation mismatch"))}
        let mut history=History::default();let mut events=Vec::new();
        for seq in 1..=count{
            let mut bytes=[0u8;FRAME_SIZE];let mut witness=[0u8;ANCHOR_SIZE];
            log.read_exact(&mut bytes)?;anchor_file.read_exact(&mut witness)?;
            let payload=arr(&bytes[40..104])?;
            if bytes.as_slice()!=frame(seq,log_tail,payload){return Err(bad("invalid journal sequence/hash chain"))}
            let next_log=arr(&bytes[104..136])?;
            if witness.as_slice()!=anchor(seq,next_log,anchor_tail){return Err(bad("invalid commit anchor sequence/hash chain"))}
            let e=decode_event(payload)?;
            events.try_reserve(1).map_err(|_|bad("receipt history memory unavailable"))?;
            history.apply(&scope,&e)?;events.push(e);log_tail=next_log;anchor_tail=arr(&witness[72..104])?;
        }
        let mut end=[0u8;1];
        if log.read(&mut end)?!=0||anchor_file.read(&mut end)?!=0||log.metadata()?.len()!=len||anchor_file.metadata()?.len()!=alen{
            return Err(bad("journal changed during recovery inspection"))
        }
        Ok(Self{_lock:lock,log,anchor:anchor_file,root:root.to_path_buf(),scope,history,events,log_tail,anchor_tail,count,sticky:false,reopened:true})
    }
    pub fn events(&self)->&[Event]{&self.events}
    // Test-only byte witness through the already-owned exclusive handle.
    // Windows intentionally rejects opening the same path while held.
    #[cfg(test)]
    pub(super) fn proof_owned_log_snapshot(&mut self)->io::Result<Vec<u8>>{
        let pos=self.log.stream_position()?;self.log.seek(SeekFrom::Start(0))?;
        let mut bytes=Vec::new();let read=self.log.read_to_end(&mut bytes);
        self.log.seek(SeekFrom::Start(pos))?;read?;Ok(bytes)
    }
    pub fn recovery_state(&self)->RecoveryState{self.history.state()}
    pub fn unbound_claim(&self)->Option<UnboundClaim>{self.history.unbound_claim()}
    /// Native only: exact bound or durably reserved token, not evidence
    /// the runtime started. None is never evidence of no launch.
    pub fn recovery_run(&self)->Option<Token>{self.history.recovery_run()}
    pub(super) fn recoverable_target(&self)->Option<RecoveryTarget>{self.history.recoverable_target()}
    pub fn is_sticky(&self)->bool{self.sticky}
    pub fn is_recovery_only(&self)->bool{self.reopened}
    /// Exact recovered request existence, not authorization to execute it.
    pub fn contains_request(&self,request:Token)->bool{self.history.requests.contains(&request)}
    pub fn contains_run(&self,run:Token)->bool{self.history.runs.contains(&run)}
    fn append_checked(&mut self,scope:&Scope,event:Event)->io::Result<()>{
        if self.reopened||self.sticky||self.scope!=*scope||matches!(event,Event::RecoveredArchive{..}){return Err(bad("journal is not appendable"))}
        self.append_durable_event(scope,event)
    }
    /// The sole recovery write path. Reopened history remains read-only to
    /// Journal::append; only manager's exact proof may retire a reservation
    /// for which the fully verified WAL contains no native Claim at all.
    pub(super) fn retire_verified_unclaimed(&mut self,scope:&Scope)->io::Result<()> {
        if !self.reopened||self.sticky||self.scope!=*scope{return Err(bad("unverified recovery journal"))}
        let start=self.history.unclaimed_start().ok_or_else(||bad("no proven unclaimed reservation"))?;
        let result=self.append_durable_event(scope,Event::AbandonReserved{start});
        if result.is_err(){self.sticky=true;}
        result
    }
    /// Native exact verified evidence only, after exclusive recovery owner
    /// and v2 durable project identity verification by the manager. Neither
    /// live Journal nor remote/API can call this special recovery append.
    pub(super) fn adjudicate_verified_archive(&mut self,scope:&Scope,target:RecoveryTarget,completion:Completion,evidence:Token)->io::Result<()> {
        if !self.reopened||self.sticky||self.scope!=*scope||self.history.recoverable_target()!=Some(target){return Err(bad("unverified exact archive recovery target"))}
        let event=Event::RecoveredArchive{start:target.start,run:target.run,completion,evidence};
        self.history.validate(scope,&event)?; // invalid proof is not disk fault
        let result=self.append_durable_event(scope,event);
        if result.is_err(){self.sticky=true;}
        result
    }
    fn append_durable_event(&mut self,scope:&Scope,event:Event)->io::Result<()>{
        for(name,file)in [(LOCK,&self._lock),(LOG,&self.log),(ANCHOR,&self.anchor)]{
            super::private_fs::check_scope_file(&self.root,name,file)?;
        }
        self.history.validate(scope,&event)?;
        let payload=encode_event(&event)?;
        let seq=self.count.checked_add(1).ok_or_else(||bad("journal sequence overflow"))?;
        // Validate both current and next file lengths before any write.
        if self.log.metadata()?.len()!=expected_len(self.count,FRAME_SIZE)?||
            self.anchor.metadata()?.len()!=expected_len(self.count,ANCHOR_SIZE)?{return Err(bad("journal length changed externally"))}
        expected_len(seq,FRAME_SIZE)?;expected_len(seq,ANCHOR_SIZE)?;
        self.events.try_reserve(1).map_err(|_|bad("receipt history memory unavailable"))?;
        let f=frame(seq,self.log_tail,payload);let next_log=arr(&f[104..136])?;
        let a=anchor(seq,next_log,self.anchor_tail);let next_anchor=arr(&a[72..104])?;
        // First durable intent, then independent durable high-water receipt.
        // A crash between them is deliberately a mismatch, never an inferred
        // success or silent truncation.
        write_sync(&mut self.log,&f)?;
        write_sync(&mut self.anchor,&a)?;
        self.history.apply(scope,&event)?;self.events.push(event);self.log_tail=next_log;self.anchor_tail=next_anchor;self.count=seq;Ok(())
    }
}
impl Journal for DurableJournal{
    fn append(&mut self,scope:&Scope,event:Event)->Result<(),()>{
        match self.append_checked(scope,event){Ok(())=>Ok(()),Err(_)=>{self.sticky=true;Err(())}}
    }
}

#[cfg(test)]
mod recovered_archive_tests{
    use super::*;
    fn t(n:u8)->Token{Token::from_bytes([n;16]).unwrap()}
    #[test]fn tag13_canonical_exact_layout_and_invalid_completion_refusal(){
        let completion=Completion{outcome:Outcome::Completed,shutdown:Shutdown::CommandsSent,rows:40};
        let event=Event::RecoveredArchive{start:t(1),run:t(3),completion,evidence:t(5)};
        let mut payload=[0u8;64];payload[0]=13;payload[1..17].fill(1);payload[17..33].fill(3);payload[33]=1;payload[34]=3;payload[35..43].copy_from_slice(&40u64.to_le_bytes());payload[43..59].fill(5);
        assert_eq!(encode_event(&event).unwrap(),payload);assert_eq!(decode_event(payload).unwrap(),event);
        for (offset,b) in [(59,1),(63,1),(33,0),(34,4),(34,5)]{let mut bad=payload;bad[offset]=b;assert!(decode_event(bad).is_err());}
        let mut no_digest=payload;no_digest[43..59].fill(0);assert!(decode_event(no_digest).is_err());
        for c in [Completion{rows:0,..completion},Completion{shutdown:Shutdown::NotStarted,..completion},Completion{shutdown:Shutdown::Unknown,..completion},Completion{shutdown:Shutdown::Failed,..completion}]{assert!(encode_event(&Event::RecoveredArchive{start:t(1),run:t(3),completion:c,evidence:t(5)}).is_err());}
        assert!(encode_event(&Event::RecoveredArchive{start:t(1),run:t(3),completion:Completion{outcome:Outcome::Failed,shutdown:Shutdown::NotStarted,rows:0},evidence:t(5)}).is_ok());
    }
}
