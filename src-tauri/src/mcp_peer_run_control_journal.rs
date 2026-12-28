//! Isolated durable journal candidate. No production directory, real device,
//! credentials, networking, raw measurement data or automatic replay.
//! Current threat boundary: torn/partial writes, one-file truncation or
//! modification, concurrent writer and non-coincident valid-tail rollback.
//! SHA256 is not keyed: an attacker who can coherently rewrite both files can
//! make a new valid history. An external authenticated monotonic anchor and
//! stronger directory-handle containment are prerequisites for production.
use super::run_control_ledger::{Completion,Event,Journal,Outcome,Scope,Shutdown,Token};
use ring::{digest::{digest,SHA256},rand::{SecureRandom,SystemRandom}};
use std::{collections::{BTreeMap,BTreeSet},fs::{self,File,OpenOptions},io::{self,Read,Seek,SeekFrom,Write},path::Path};

const LOG:&str="paired-run-control-v1.log";
const ANCHOR:&str="paired-run-control-v1.anchor";
const LOCK:&str="paired-run-control-v1.lock";
const VERSION:u16=1;
const LOG_MAGIC:&[u8;8]=b"DKPRLOG1";
const ANCHOR_MAGIC:&[u8;8]=b"DKPRANC1";
const HEADER_SIZE:usize=210; // magic8 + version2 + scope152 + nonce16 + SHA32
const FRAME_SIZE:usize=136; // sequence8 + previous32 + payload64 + SHA32
const ANCHOR_SIZE:usize=104; // sequence8 + frame hash32 + previous32 + SHA32
const MAX_RECORDS:u64=8192;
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
        Event::RecoveredArchive{..}=>return Err(bad("recovered archive unsupported in synthetic journal")),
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
        13=>return Err(bad("recovered archive unsupported in synthetic journal")),
        _=>return Err(bad("unknown event tag"))
    };
    // Reject every noncanonical padding/reserved byte, even if rehashed.
    if encode_event(&e)?!=p{return Err(bad("noncanonical event"))}Ok(e)
}
fn frame(seq:u64,prev:[u8;32],record:[u8;64])->Vec<u8>{
    let mut b=Vec::with_capacity(FRAME_SIZE);b.extend_from_slice(&seq.to_le_bytes());b.extend_from_slice(&prev);b.extend_from_slice(&record);
    let h=hash(&b);b.extend_from_slice(&h);b
}
fn anchor(seq:u64,record_hash:[u8;32],prev:[u8;32])->Vec<u8>{
    let mut b=Vec::with_capacity(ANCHOR_SIZE);b.extend_from_slice(&seq.to_le_bytes());b.extend_from_slice(&record_hash);b.extend_from_slice(&prev);
    let h=hash(&b);b.extend_from_slice(&h);b
}

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum Phase{Reserved,Committed,Bound,Stopping,Uncertain,Terminal,Archived,Rejected}
#[derive(Clone,Copy)]
struct Run{phase:Phase,permit:Option<Token>,reserved_run:Option<Token>,run:Option<Token>,stop_latched:bool}
#[derive(Clone,Default)]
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
impl History{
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
    fn active_job(&mut self,id:Token)->io::Result<&mut Run>{
        if self.active!=Some(id){return Err(bad("event not owned by active start"))}
        self.jobs.get_mut(&id).ok_or_else(||bad("missing active start"))
    }
    fn apply(&mut self,scope:&Scope,e:&Event)->io::Result<()>{
        macro_rules! require {($q:expr)=>{if !$q{return Err(bad("invalid journal event transition"))}}}
        match *e{
            Event::Reserve{request,selection}=>{
                require!(!self.revoked&&!self.shutdown_blocked&&self.active.is_none()&&selection==scope.selection&&self.requests.insert(request));
                self.jobs.insert(request,Run{phase:Phase::Reserved,permit:None,reserved_run:None,run:None,stop_latched:false});self.active=Some(request);
            }
            Event::Claim{request,permit}=>{
                require!(!self.revoked&&self.permits.insert(permit));let job=self.active_job(request)?;
                require!(job.phase==Phase::Reserved);job.phase=Phase::Committed;job.permit=Some(permit);
            }
            Event::ClaimV2{request,permit,run}=>{
                require!(!self.revoked&&self.permits.insert(permit)&&!self.runs.contains(&run)&&self.reserved_runs.insert(run));
                let job=self.active_job(request)?;require!(job.phase==Phase::Reserved);job.phase=Phase::Committed;job.permit=Some(permit);job.reserved_run=Some(run);
            }
            Event::Bind{request,permit,run}=>{
                require!(self.runs.insert(run));let reserved=self.reserved_runs.contains(&run);let job=self.active_job(request)?;
                require!(matches!(job.phase,Phase::Committed|Phase::Uncertain)&&job.permit==Some(permit)&&job.run.is_none());
                require!(job.reserved_run.map_or(!reserved,|expected|expected==run));
                job.run=Some(run);if job.phase!=Phase::Uncertain{job.phase=Phase::Bound;}
            }
            Event::NoLaunch{request,permit}=>{
                let job=self.active_job(request)?;
                require!(matches!(job.phase,Phase::Committed|Phase::Uncertain)&&job.permit==Some(permit)&&job.run.is_none());
                job.phase=Phase::Rejected;self.active=None;self.shutdown_blocked=false;
            }
            Event::StopIntent{request,run,start}=>{
                require!(!self.revoked&&self.requests.insert(request));let job=self.jobs.get_mut(&start).ok_or_else(||bad("missing stop owner"))?;
                require!(job.run==Some(run)&&matches!(job.phase,Phase::Bound|Phase::Stopping|Phase::Uncertain|Phase::Terminal|Phase::Archived));
                if self.active==Some(start)&&job.phase!=Phase::Terminal{job.stop_latched=true}
            }
            Event::Revoke{start}=>{
                require!(!self.revoked&&start==self.active);self.revoked=true;
                if let Some(id)=start{let j=self.active_job(id)?;
                    match j.phase{Phase::Reserved=>{j.phase=Phase::Rejected;self.active=None},Phase::Committed|Phase::Bound|Phase::Stopping|Phase::Uncertain=>j.stop_latched=true,_=>{}}
                }
            }
            Event::StopRequested{start,run}=>{
                let j=self.active_job(start)?;
                require!(j.run==Some(run)&&j.stop_latched&&matches!(j.phase,Phase::Bound|Phase::Uncertain));
                if j.phase!=Phase::Uncertain{j.phase=Phase::Stopping;}
            }
            Event::Terminal{start,run,completion}=>{
                let j=self.active_job(start)?;require!(j.run==Some(run)&&matches!(j.phase,Phase::Bound|Phase::Stopping|Phase::Uncertain));
                j.phase=Phase::Terminal;
                self.shutdown_blocked|=matches!(completion.shutdown,Shutdown::Unknown|Shutdown::Failed);
            }
            Event::Archived{start,run,..}=>{
                let j=self.active_job(start)?;require!(j.run==Some(run)&&j.phase==Phase::Terminal);
                j.phase=Phase::Archived;self.active=None;
            }
            Event::Uncertain{start}=>{
                let j=self.active_job(start)?;require!(matches!(j.phase,Phase::Committed|Phase::Bound|Phase::Stopping|Phase::Uncertain));
                j.phase=Phase::Uncertain;j.stop_latched=true;self.revoked=true;self.shutdown_blocked=true;
            }
            Event::RecoveredArchive{..}=>return Err(bad("recovered archive unsupported in synthetic journal")),
            Event::AbandonReserved{start}=>{
                let j=self.active_job(start)?;require!(j.phase==Phase::Reserved);
                j.phase=Phase::Rejected;self.active=None;
            }
        }
        Ok(())
    }
}
fn reparse_or_link(meta:&fs::Metadata)->bool{
    if meta.file_type().is_symlink(){return true}
    #[cfg(windows)]{use std::os::windows::fs::MetadataExt;if meta.file_attributes()&0x400!=0{return true}}
    false
}
fn checked_root(root:&Path)->io::Result<()>{
    // Restrict this candidate to an immediate synthetic child of the OS
    // temp directory. No API accepts arbitrary data paths or filenames.
    let tmp=fs::canonicalize(std::env::temp_dir())?;
    let name=root.file_name().and_then(|n|n.to_str()).ok_or_else(||bad("invalid scratch root name"))?;
    if !name.starts_with("paired-run-journal-")||name.len()>"paired-run-journal-".len()+64{return Err(bad("not a synthetic journal root"))}
    let m=fs::symlink_metadata(root)?;
    if !m.is_dir()||reparse_or_link(&m)||fs::canonicalize(root)?.parent()!=Some(tmp.as_path()){
        return Err(bad("unsafe scratch root"))
    }
    Ok(())
}
fn open_file(root:&Path,name:&str,create:bool,append:bool)->io::Result<File>{
    checked_root(root)?;
    let path=root.join(name);
    if !create{
        let m=fs::symlink_metadata(&path)?;
        if !m.is_file()||reparse_or_link(&m){return Err(bad("not an ordinary journal file"))}
    }
    let mut options=OpenOptions::new();
    options.read(true).write(true).create_new(create);
    if append{options.append(true);}
    #[cfg(unix)]{use std::os::unix::fs::OpenOptionsExt;options.custom_flags(libc::O_NOFOLLOW).mode(0o600);}
    #[cfg(windows)]{use std::os::windows::fs::OpenOptionsExt;options.share_mode(0).custom_flags(0x0020_0000);}
    let file=options.open(&path)?;
    let m=file.metadata()?;
    if !m.is_file()||reparse_or_link(&m){return Err(bad("unsafe opened journal file"))}
    #[cfg(unix)]{use std::os::unix::fs::MetadataExt;if m.nlink()!=1{return Err(bad("hard-linked journal file"))}}
    #[cfg(windows)]{
        use std::os::windows::{fs::MetadataExt,io::AsRawHandle};
        use windows_sys::Win32::Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION,GetFileInformationByHandle,GetFinalPathNameByHandleW};
        if m.file_attributes()&0x400!=0{return Err(bad("reparse journal file"))}
        // SAFETY: handle is borrowed from this still-open File, and the
        // OS initializes the caller-owned metadata on a successful return.
        let mut info=std::mem::MaybeUninit::<BY_HANDLE_FILE_INFORMATION>::uninit();
        if unsafe{GetFileInformationByHandle(file.as_raw_handle().cast(),info.as_mut_ptr())}==0{
            return Err(io::Error::last_os_error())
        }
        let info=unsafe{info.assume_init()};
        if info.nNumberOfLinks!=1||info.dwFileAttributes&0x400!=0{return Err(bad("hard-linked or reparse journal file"))}
        // Confirm actual opened handle resides in the original canonical
        // scratch directory; no arbitrary path input and no relative files.
        use std::os::windows::ffi::OsStringExt;
        let mut buf=vec![0u16;32768];
        let n=unsafe{GetFinalPathNameByHandleW(file.as_raw_handle().cast(),buf.as_mut_ptr(),buf.len() as u32,0)};
        if n==0||n as usize>=buf.len(){return Err(bad("opened file path unavailable"))}
        let final_path=std::path::PathBuf::from(std::ffi::OsString::from_wide(&buf[..n as usize]));
        let expected_root=fs::canonicalize(root)?;
        if final_path.parent()!=Some(expected_root.as_path())||final_path.file_name()!=Some(std::ffi::OsStr::new(name)){
            return Err(bad("opened file escaped canonical scratch root"))
        }
    }
    Ok(file)
}
fn sync_directory(root:&Path)->io::Result<()>{
    #[cfg(unix)]{File::open(root)?.sync_all()?;}
    #[cfg(not(unix))]let _=root;
    // Windows directory entry durability not claimed: sync_all on files and
    // exclusive share modes only; missing any entry is a refusal on reopen.
    Ok(())
}
fn write_sync(file:&mut File,bytes:&[u8])->io::Result<()>{
    file.write_all(bytes)?;file.flush()?;file.sync_all()
}

pub struct DurableJournal{
    _lock:File,log:File,anchor:File,scope:Scope,history:History,events:Vec<Event>,
    log_tail:[u8;32],anchor_tail:[u8;32],count:u64,sticky:bool,reopened:bool,
}
impl DurableJournal{
    /// Create exclusively; NEVER overwrites or cleans up earlier evidence.
    pub fn create(root:&Path,scope:Scope)->io::Result<Self>{
        if !valid_scope(&scope){return Err(bad("invalid exact scope"))}
        let lock=open_file(root,LOCK,true,false)?;
        lock.try_lock().map_err(|_|bad("exclusive journal writer unavailable"))?;lock.sync_all()?;
        let mut log=open_file(root,LOG,true,true)?;
        let mut anchor_file=open_file(root,ANCHOR,true,true)?;
        let mut nonce=[0u8;16];SystemRandom::new().fill(&mut nonce).map_err(|_|bad("random nonce unavailable"))?;
        if nonce==[0;16]{return Err(bad("invalid random nonce"))}
        let lh=header(LOG_MAGIC,&scope,nonce);let ah=header(ANCHOR_MAGIC,&scope,nonce);
        write_sync(&mut log,&lh)?;write_sync(&mut anchor_file,&ah)?;sync_directory(root)?;
        Ok(Self{_lock:lock,log,anchor:anchor_file,scope,history:History::default(),events:Vec::new(),log_tail:arr(&lh[178..])?,anchor_tail:arr(&ah[178..])?,count:0,sticky:false,reopened:false})
    }
    /// Existing history is recovery-only: never hand a blank Ledger with a
    /// reopened journal to a start actor. This type refuses all appends on
    /// reopened history; a later explicit recovery layer must adjudicate
    /// exact local run identity and any physical uncertainty.
    pub fn reopen_for_inspection(root:&Path,scope:Scope)->io::Result<Self>{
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
        if count>MAX_RECORDS||abody/ANCHOR_SIZE as u64!=count{return Err(bad("journal/anchor count mismatch or limit"))}
        log.seek(SeekFrom::Start(0))?;anchor_file.seek(SeekFrom::Start(0))?;
        let mut lh=[0u8;HEADER_SIZE];let mut ah=[0u8;HEADER_SIZE];
        log.read_exact(&mut lh)?;anchor_file.read_exact(&mut ah)?;
        let(ln,mut log_tail)=verified_header(&lh,LOG_MAGIC,&scope)?;
        let(an,mut anchor_tail)=verified_header(&ah,ANCHOR_MAGIC,&scope)?;
        if ln!=an{return Err(bad("journal/anchor incarnation mismatch"))}
        let mut history=History::default();let mut events=Vec::with_capacity(count as usize);
        for seq in 1..=count{
            let mut bytes=[0u8;FRAME_SIZE];let mut witness=[0u8;ANCHOR_SIZE];
            log.read_exact(&mut bytes)?;anchor_file.read_exact(&mut witness)?;
            let payload=arr(&bytes[40..104])?;
            if bytes.as_slice()!=frame(seq,log_tail,payload){return Err(bad("invalid journal sequence/hash chain"))}
            let next_log=arr(&bytes[104..136])?;
            if witness.as_slice()!=anchor(seq,next_log,anchor_tail){return Err(bad("invalid commit anchor sequence/hash chain"))}
            let e=decode_event(payload)?;history.apply(&scope,&e)?;
            events.push(e);log_tail=next_log;anchor_tail=arr(&witness[72..104])?;
        }
        if log.metadata()?.len()!=len||anchor_file.metadata()?.len()!=alen{return Err(bad("journal changed during recovery inspection"))}
        Ok(Self{_lock:lock,log,anchor:anchor_file,scope,history,events,log_tail,anchor_tail,count,sticky:false,reopened:true})
    }
    pub fn events(&self)->&[Event]{&self.events}
    pub fn recovery_state(&self)->RecoveryState{self.history.state()}
    pub fn unbound_claim(&self)->Option<UnboundClaim>{self.history.unbound_claim()}
    /// Native only: exact bound or durably reserved token, not evidence
    /// the runtime started. None is never evidence of no launch.
    pub fn recovery_run(&self)->Option<Token>{self.history.recovery_run()}
    pub fn is_sticky(&self)->bool{self.sticky}
    pub fn is_recovery_only(&self)->bool{self.reopened}
    fn append_checked(&mut self,scope:&Scope,event:Event)->io::Result<()>{
        if self.reopened||self.sticky||self.scope!=*scope||self.count>=MAX_RECORDS{return Err(bad("journal is not appendable"))}
        let mut next=self.history.clone();next.apply(scope,&event)?;
        let payload=encode_event(&event)?;
        let seq=self.count+1;
        if self.log.metadata()?.len()!=HEADER_SIZE as u64+self.count*FRAME_SIZE as u64||
            self.anchor.metadata()?.len()!=HEADER_SIZE as u64+self.count*ANCHOR_SIZE as u64{return Err(bad("journal length changed externally"))}
        let f=frame(seq,self.log_tail,payload);let next_log=arr(&f[104..136])?;
        let a=anchor(seq,next_log,self.anchor_tail);let next_anchor=arr(&a[72..104])?;
        // First durable intent, then independent durable high-water receipt.
        // A crash between them is deliberately a mismatch, never an inferred
        // success or silent truncation.
        write_sync(&mut self.log,&f)?;
        write_sync(&mut self.anchor,&a)?;
        self.history=next;self.events.push(event);self.log_tail=next_log;self.anchor_tail=next_anchor;self.count=seq;Ok(())
    }
}
impl Journal for DurableJournal{
    fn append(&mut self,scope:&Scope,event:Event)->Result<(),()>{
        match self.append_checked(scope,event){Ok(())=>Ok(()),Err(_)=>{self.sticky=true;Err(())}}
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    use super::super::run_control_ledger::{Ledger,Stage};
    fn t(n:u8)->Token{Token::from_bytes([n;16]).unwrap()}
    fn scope()->Scope{Scope{peer:[1;32],epoch:1,owner:[2;32],recipe:[3;32],binding:[4;32],selection:t(9)}}
    fn root()->tempfile::TempDir{tempfile::Builder::new().prefix("paired-run-journal-").tempdir().unwrap()}
    fn reserve(j:&mut DurableJournal){j.append(&scope(),Event::Reserve{request:t(1),selection:t(9)}).unwrap();}
    fn committed(root:&Path){let mut j=DurableJournal::create(root,scope()).unwrap();reserve(&mut j);j.append(&scope(),Event::Claim{request:t(1),permit:t(2)}).unwrap();}
    fn change(path:&Path,offset:u64){let mut f=OpenOptions::new().read(true).write(true).open(path).unwrap();f.seek(SeekFrom::Start(offset)).unwrap();let mut b=[0];f.read_exact(&mut b).unwrap();b[0]^=1;f.seek(SeekFrom::Start(offset)).unwrap();f.write_all(&b).unwrap();f.sync_all().unwrap();}
    #[test]fn durable_ledger_roundtrip_and_no_blank_restart(){
        let r=root();let s=scope();
        {let mut l=Ledger::new(s.clone(),DurableJournal::create(r.path(),s.clone()).unwrap()).unwrap();
         l.reserve(&s,t(1),t(9)).unwrap();l.claim(&s,t(1),t(2)).unwrap();l.bind_local(t(1),t(2),t(3)).unwrap();
         l.terminal_local(t(3),Completion{outcome:Outcome::Completed,shutdown:Shutdown::NotStarted,rows:40}).unwrap();l.archived_local(t(3),t(4)).unwrap();}
        let j=DurableJournal::reopen_for_inspection(r.path(),s.clone()).unwrap();
        assert_eq!(j.events().len(),5);assert_eq!(j.recovery_state(),RecoveryState::TerminalHistory);assert!(j.is_recovery_only());
        let mut l=Ledger::new(s.clone(),j).unwrap();assert!(l.reserve(&s,t(7),t(9)).is_err());assert!(l.hot_busy());
    }
    #[test]fn committed_crash_stays_uncertain_and_no_overwrite(){
        let r=root();committed(r.path());let original=fs::read(r.path().join(LOG)).unwrap();
        assert!(DurableJournal::create(r.path(),scope()).is_err());assert_eq!(fs::read(r.path().join(LOG)).unwrap(),original);
        let j=DurableJournal::reopen_for_inspection(r.path(),scope()).unwrap();
        assert_eq!(j.recovery_state(),RecoveryState::CommittedUncertain);assert_eq!(j.events().len(),2);
    }
    #[test]fn exclusive_writer_refuses_second_open(){
        let r=root();let _j=DurableJournal::create(r.path(),scope()).unwrap();
        assert!(DurableJournal::reopen_for_inspection(r.path(),scope()).is_err());
        assert!(DurableJournal::create(r.path(),scope()).is_err());
    }
    #[test]fn exact_scope_and_missing_or_corrupt_header_rejected(){
        let r=root();committed(r.path());let mut s=scope();s.epoch=2;
        assert!(DurableJournal::reopen_for_inspection(r.path(),s).is_err());
        change(&r.path().join(LOG),9);assert!(DurableJournal::reopen_for_inspection(r.path(),scope()).is_err());
    }
    #[test]fn torn_frame_and_whole_tail_loss_each_side_rejected(){
        for (name,cut) in [(LOG,1),(LOG,FRAME_SIZE as u64),(ANCHOR,1),(ANCHOR,ANCHOR_SIZE as u64)]{
            let r=root();committed(r.path());let p=r.path().join(name);let f=OpenOptions::new().write(true).open(&p).unwrap();
            f.set_len(f.metadata().unwrap().len()-cut).unwrap();f.sync_all().unwrap();drop(f);
            let before=fs::read(&p).unwrap();assert!(DurableJournal::reopen_for_inspection(r.path(),scope()).is_err());
            assert_eq!(fs::read(&p).unwrap(),before,"recovery must not silently repair");
        }
    }
    #[test]fn modified_payload_or_anchor_hash_rejected(){
        for(name,offset)in [(LOG,HEADER_SIZE as u64+41),(ANCHOR,HEADER_SIZE as u64+75)]{
            let r=root();committed(r.path());change(&r.path().join(name),offset);
            assert!(DurableJournal::reopen_for_inspection(r.path(),scope()).is_err());
        }
    }
    #[test]fn journal_append_without_anchor_is_uncertain_not_repaired(){
        let r=root();committed(r.path());
        let p=r.path().join(LOG);let bytes=fs::read(&p).unwrap();let prev=arr(&bytes[bytes.len()-32..]).unwrap();
        let mut f=OpenOptions::new().append(true).open(&p).unwrap();let extra=frame(3,prev,encode_event(&Event::Bind{request:t(1),permit:t(2),run:t(3)}).unwrap());
        write_sync(&mut f,&extra).unwrap();drop(f);
        assert!(DurableJournal::reopen_for_inspection(r.path(),scope()).is_err());
    }
    #[test]fn semantic_transition_and_exact_padding_rejected(){
        let mut bytes=encode_event(&Event::Reserve{request:t(1),selection:t(9)}).unwrap();bytes[63]=1;assert!(decode_event(bytes).is_err());
        let r=root();let mut j=DurableJournal::create(r.path(),scope()).unwrap();
        assert!(j.append(&scope(),Event::Claim{request:t(1),permit:t(2)}).is_err());assert!(j.is_sticky());
        assert!(j.append(&scope(),Event::Reserve{request:t(1),selection:t(9)}).is_err());assert!(j.events().is_empty());
    }
    #[test]fn recovery_pending_archive_and_unknown_shutdown_distinct(){
        let r=root();let s=scope();
        {let mut l=Ledger::new(s.clone(),DurableJournal::create(r.path(),s.clone()).unwrap()).unwrap();
         l.reserve(&s,t(1),t(9)).unwrap();l.claim(&s,t(1),t(2)).unwrap();l.bind_local(t(1),t(2),t(3)).unwrap();
         l.terminal_local(t(3),Completion{outcome:Outcome::Failed,shutdown:Shutdown::Unknown,rows:5}).unwrap();}
        let j=DurableJournal::reopen_for_inspection(r.path(),s).unwrap();assert_eq!(j.recovery_state(),RecoveryState::TerminalArchivePending);
    }
    #[test]fn revoke_before_launch_exact_receipt_persisted(){
        let r=root();let s=scope();
        {let mut l=Ledger::new(s.clone(),DurableJournal::create(r.path(),s.clone()).unwrap()).unwrap();
         l.reserve(&s,t(1),t(9)).unwrap();l.claim(&s,t(1),t(2)).unwrap();l.revoke_local().unwrap();
         assert_eq!(l.reject_before_launch_local(t(1),t(2)).unwrap().stage,Stage::Rejected);}
        let j=DurableJournal::reopen_for_inspection(r.path(),s).unwrap();assert!(matches!(j.events().last(),Some(Event::NoLaunch{..})));
    }
    #[cfg(unix)]
    #[test]fn rejects_symlink_or_hardlink_paths(){
        use std::os::unix::fs::symlink;
        let r=root();committed(r.path());let p=r.path().join(LOG);let target=r.path().join("synthetic-saved");
        fs::rename(&p,&target).unwrap();symlink(&target,&p).unwrap();
        assert!(DurableJournal::reopen_for_inspection(r.path(),scope()).is_err());
        fs::remove_file(&p).unwrap();fs::hard_link(&target,&p).unwrap();
        assert!(DurableJournal::reopen_for_inspection(r.path(),scope()).is_err());
    }
    #[test]fn actual_anchor_write_error_is_sticky_and_reopen_refuses_unanchored_intent(){
        let r=root();let mut j=DurableJournal::create(r.path(),scope()).unwrap();
        // Replace only the candidate's own anchor descriptor with a real
        // read-only file descriptor. The intent append succeeds; the commit
        // anchor write gets a genuine OS error (not a simulated bool).
        #[cfg(windows)]{
            let placeholder=r.path().join("disposable-proof-placeholder");fs::write(&placeholder,b"").unwrap();
            let old=std::mem::replace(&mut j.anchor,File::open(&placeholder).unwrap());drop(old);
        }
        j.anchor=File::open(r.path().join(ANCHOR)).unwrap();
        assert!(j.append(&scope(),Event::Reserve{request:t(1),selection:t(9)}).is_err());
        assert!(j.is_sticky());assert!(j.events().is_empty());
        assert_eq!(j.log.metadata().unwrap().len(),(HEADER_SIZE+FRAME_SIZE) as u64);
        assert_eq!(j.anchor.metadata().unwrap().len(),HEADER_SIZE as u64);
        assert!(j.append(&scope(),Event::Reserve{request:t(7),selection:t(9)}).is_err());
        drop(j);assert!(DurableJournal::reopen_for_inspection(r.path(),scope()).is_err());
    }
    #[test]fn exact_bound_stopping_and_archived_unknown_recovery(){
        let r=root();let s=scope();
        {let mut l=Ledger::new(s.clone(),DurableJournal::create(r.path(),s.clone()).unwrap()).unwrap();
         l.reserve(&s,t(1),t(9)).unwrap();l.claim(&s,t(1),t(2)).unwrap();l.bind_local(t(1),t(2),t(3)).unwrap();
         l.request_stop(&s,t(4),t(3)).unwrap();l.stop_requested_local(l.pending_stop().unwrap()).unwrap();
         l.terminal_local(t(3),Completion{outcome:Outcome::Stopped,shutdown:Shutdown::Unknown,rows:5}).unwrap();
         l.archived_local(t(3),t(5)).unwrap();}
        let j=DurableJournal::reopen_for_inspection(r.path(),s).unwrap();assert_eq!(j.recovery_state(),RecoveryState::ShutdownBlocked);
        assert_eq!(j.events().len(),7);
    }
    #[test]fn rejects_nested_or_wrong_name_scratch_root(){
        let outer=root();let nested=outer.path().join("paired-run-journal-nested");
        fs::create_dir(&nested).unwrap();assert!(DurableJournal::create(&nested,scope()).is_err());
        assert!(!nested.join(LOG).exists());
        let wrong=tempfile::Builder::new().prefix("not-a-paired-run-journal-").tempdir().unwrap();
        assert!(DurableJournal::create(wrong.path(),scope()).is_err());assert!(!wrong.path().join(LOG).exists());
    }
    #[cfg(windows)]
    #[test]fn windows_hardlink_rejected_by_opened_handle(){
        let r=root();committed(r.path());let original=r.path().join(LOG);let other=r.path().join("synthetic-hardlink");
        fs::hard_link(&original,&other).expect("hosted filesystem must support hardlinks");
        assert!(DurableJournal::reopen_for_inspection(r.path(),scope()).is_err());
        println!("WINDOWS HARDLINK REFUSED (real file handle nNumberOfLinks)");
    }
    #[cfg(windows)]
    #[test]fn windows_reparse_file_and_directory_refused_when_privileged(){
        use std::os::windows::fs::{symlink_file,symlink_dir};
        fn privilege(e:&io::Error)->bool{matches!(e.raw_os_error(),Some(1314|5))}
        let r=root();committed(r.path());let original=r.path().join(LOG);let other=r.path().join("synthetic-original");
        fs::rename(&original,&other).unwrap();
        match symlink_file(&other,&original){
            Ok(())=>{assert!(DurableJournal::reopen_for_inspection(r.path(),scope()).is_err());println!("WINDOWS REPARSE FILE REFUSED (real symlink)");}
            Err(e) if privilege(&e)=>println!("WINDOWS REPARSE FILE NOT TESTED: symlink privilege unavailable ({:?})",e.raw_os_error()),
            Err(e)=>panic!("unexpected symlink error: {e}"),
        }
        let dir=root();let alias=root();let alias_path=alias.path().to_path_buf();
        // Reuse only this test's empty TempDir name, never another directory.
        fs::remove_dir(&alias_path).unwrap();
        match symlink_dir(dir.path(),&alias_path){
            Ok(())=>{assert!(DurableJournal::create(&alias_path,scope()).is_err());println!("WINDOWS REPARSE ROOT REFUSED (real directory symlink)");fs::remove_dir(&alias_path).unwrap();}
            Err(e) if privilege(&e)=>println!("WINDOWS REPARSE ROOT NOT TESTED: symlink privilege unavailable ({:?})",e.raw_os_error()),
            Err(e)=>panic!("unexpected directory symlink error: {e}"),
        }
        assert!(!dir.path().join(LOG).exists());
    }
    #[test]fn claim_v2_canonical_legacy_tag_preserved_and_wrong_bind_refused(){
        let legacy=Event::Claim{request:t(1),permit:t(2)};let v2=Event::ClaimV2{request:t(1),permit:t(2),run:t(3)};
        let mut old=[0;64];old[0]=2;old[1..17].fill(1);old[17..33].fill(2);assert_eq!(encode_event(&legacy).unwrap(),old);assert_eq!(decode_event(old).unwrap(),legacy);
        let mut new=old;new[0]=12;new[33..49].fill(3);assert_eq!(encode_event(&v2).unwrap(),new);assert_eq!(decode_event(new).unwrap(),v2);
        let mut malformed=new;malformed[49]=1;assert!(decode_event(malformed).is_err());
        let r=root();let s=scope();let mut j=DurableJournal::create(r.path(),s.clone()).unwrap();reserve(&mut j);j.append(&s,v2).unwrap();
        #[cfg(windows)] assert_eq!(fs::read(r.path().join(LOG)).unwrap_err().raw_os_error(),Some(32));
        let pos=j.log.stream_position().unwrap();j.log.seek(SeekFrom::Start(0)).unwrap();let mut original=Vec::new();j.log.read_to_end(&mut original).unwrap();j.log.seek(SeekFrom::Start(pos)).unwrap();
        assert!(j.append(&s,Event::Bind{request:t(1),permit:t(2),run:t(4)}).is_err());assert!(j.is_sticky());drop(j);
        let j=DurableJournal::reopen_for_inspection(r.path(),s).unwrap();assert_eq!(j.recovery_state(),RecoveryState::CommittedUncertain);
        assert_eq!(j.recovery_run(),Some(t(3)));assert_eq!(j.unbound_claim(),Some(UnboundClaim{request:t(1),permit:t(2),reserved_run:Some(t(3))}));drop(j);assert_eq!(fs::read(r.path().join(LOG)).unwrap(),original);
    }
    #[test]fn old_unbound_claim_never_inferred_no_launch(){
        let r=root();committed(r.path());let old=fs::read(r.path().join(LOG)).unwrap();let s=scope();
        let mut j=DurableJournal::reopen_for_inspection(r.path(),s.clone()).unwrap();assert_eq!(j.recovery_state(),RecoveryState::CommittedUncertain);
        assert_eq!(j.recovery_run(),None);assert_eq!(j.unbound_claim(),Some(UnboundClaim{request:t(1),permit:t(2),reserved_run:None}));
        #[cfg(windows)] assert_eq!(fs::read(r.path().join(LOG)).unwrap_err().raw_os_error(),Some(32));
        assert!(j.append(&s,Event::NoLaunch{request:t(1),permit:t(2)}).is_err());drop(j);assert_eq!(fs::read(r.path().join(LOG)).unwrap(),old);
    }

    #[test]fn synthetic_journal_explicitly_rejects_recovery_tag13(){
        let event=Event::RecoveredArchive{start:t(1),run:t(3),completion:Completion{outcome:Outcome::Completed,shutdown:Shutdown::CommandsSent,rows:40},evidence:t(5)};
        assert!(encode_event(&event).is_err());let mut payload=[0u8;64];payload[0]=13;assert!(decode_event(payload).is_err());
        let r=root();let s=scope();let mut j=DurableJournal::create(r.path(),s.clone()).unwrap();reserve(&mut j);
        j.append(&s,Event::ClaimV2{request:t(1),permit:t(2),run:t(3)}).unwrap();assert!(j.append(&s,event).is_err());assert!(j.is_sticky());assert_eq!(j.events().len(),2);
    }

}
