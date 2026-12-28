//! Independent native profile manager candidate. No renderer/remote path or
//! production binding. All scope creation and observation are trusted native
//! calls, serialized under one profile-wide exclusive writer.
use super::{journal::{DurableJournal,RecoveryState,UnboundClaim,RecoveryTarget},private_fs,run_control_ledger::{Scope,Token,Journal,Event,Completion}};
use private_fs::{HeldDir,MANAGER};
use ring::{digest::{digest,SHA256},rand::{SecureRandom,SystemRandom}};
use std::{fs,io::{self,Read,Write},path::Path,sync::{Arc,Mutex}};
const META:&str="scope.meta";
const MAGIC:&[u8;8]=b"DKPRSCP1";
const MAGIC_V2:&[u8;8]=b"DKPRSCP2";
const META_LEN:usize=210; // magic8/version2/id16/scope152/hash32
const META_V2_LEN:usize=242; // additionally exact durable original-project hash32
const FILES:[&str;4]=["scope.meta","paired-run-control-v1.lock","paired-run-control-v1.log","paired-run-control-v1.anchor"];
fn bad(s:&'static str)->io::Error{io::Error::new(io::ErrorKind::InvalidData,s)}
fn hash(bytes:&[u8])->[u8;32]{digest(&SHA256,bytes).as_ref().try_into().expect("sha256")}
fn arr<const N:usize>(b:&[u8])->io::Result<[u8;N]>{b.try_into().map_err(|_|bad("invalid metadata length"))}
#[derive(Clone,Copy,PartialEq,Eq,PartialOrd,Ord)]
pub struct ScopeId([u8;16]);
impl ScopeId{
    fn fresh()->io::Result<Self>{
        let mut bytes=[0;16];SystemRandom::new().fill(&mut bytes).map_err(|_|bad("random scope identity unavailable"))?;
        if bytes==[0;16]{return Err(bad("invalid scope identity"))}Ok(Self(bytes))
    }
    fn parse_name(name:&str)->io::Result<Self>{
        if !private_fs::valid_scope_name(name){return Err(bad("invalid native scope directory"))}
        let mut b=[0;16];let s=&name[6..];
        for(i,x)in b.iter_mut().enumerate(){*x=u8::from_str_radix(&s[i*2..i*2+2],16).map_err(|_|bad("invalid scope id"))?}
        Ok(Self(b))
    }
    fn name(self)->String{format!("scope-{}",self.0.iter().map(|b|format!("{b:02x}")).collect::<String>())}
}
impl std::fmt::Debug for ScopeId{
    fn fmt(&self,f:&mut std::fmt::Formatter<'_>)->std::fmt::Result{f.write_str("ScopeId(<private>)")}
}
fn encode_meta(id:ScopeId,s:&Scope,durable_owner:Option<[u8;32]>)->io::Result<Vec<u8>>{
    if s.epoch==0||[s.peer,s.owner,s.recipe,s.binding].iter().any(|b|*b==[0;32]){return Err(bad("invalid native scope"))}
    if durable_owner==Some([0;32]){return Err(bad("invalid durable project owner"))}
    let (magic,version,len)=if durable_owner.is_some(){(MAGIC_V2,2u16,META_V2_LEN)}else{(MAGIC,1u16,META_LEN)};
    let mut b=Vec::with_capacity(len);b.extend_from_slice(magic);b.extend_from_slice(&version.to_le_bytes());b.extend_from_slice(&id.0);
    b.extend_from_slice(&s.peer);b.extend_from_slice(&s.epoch.to_le_bytes());b.extend_from_slice(&s.owner);
    b.extend_from_slice(&s.recipe);b.extend_from_slice(&s.binding);b.extend_from_slice(s.selection.as_bytes());
    if let Some(owner)=durable_owner{b.extend_from_slice(&owner);}
    let h=hash(&b);b.extend_from_slice(&h);Ok(b)
}
fn decode_meta(id:ScopeId,b:&[u8])->io::Result<(Scope,Option<[u8;32]>)>{
    let v2=b.len()==META_V2_LEN&&&b[..8]==MAGIC_V2&&b[8..10]==2u16.to_le_bytes();
    let v1=b.len()==META_LEN&&&b[..8]==MAGIC&&b[8..10]==1u16.to_le_bytes();
    if !v1&&!v2||b[10..26]!=id.0||hash(&b[..b.len()-32])!=b[b.len()-32..]{
        return Err(bad("invalid private scope metadata identity/hash/version"))
    }
    let durable_owner=if v2{Some(arr(&b[178..210])?)}else{None};
    let s=Scope{peer:arr(&b[26..58])?,epoch:u64::from_le_bytes(arr(&b[58..66])?),owner:arr(&b[66..98])?,
        recipe:arr(&b[98..130])?,binding:arr(&b[130..162])?,selection:Token::from_bytes(arr(&b[162..178])?).map_err(|_|bad("invalid selection token"))?};
    if encode_meta(id,&s,durable_owner)?!=b{return Err(bad("invalid canonical scope metadata"))}Ok((s,durable_owner))
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub struct HistoryEntry{pub id:ScopeId,pub state:RecoveryState,pub events:usize}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum DiagnosticState {None,Ready,Pending,Busy,Unavailable}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) struct RecoveryDiagnostic{
    pub state:DiagnosticState,pub stage:Option<RecoveryState>,pub pending:u32,pub archived:u32,
    pub current_project_match:Option<bool>,pub run_linked:Option<bool>,pub archive_recovery_eligible:bool,
}
impl RecoveryDiagnostic{
    pub(crate) fn state(state:DiagnosticState)->Self{Self{state,stage:None,pending:0,archived:0,current_project_match:None,run_linked:None,archive_recovery_eligible:false}}
}
impl HistoryEntry{
    pub fn blocks_new_scope(&self)->bool{!matches!(self.state,RecoveryState::Empty|RecoveryState::TerminalHistory)}
}
pub(crate) fn durable_owner_hash(project_id:&str)->Option<[u8;32]>{
    if project_id.is_empty()||project_id.len()>4096{return None}
    let mut bytes=Vec::with_capacity(44+project_id.len());
    bytes.extend_from_slice(b"DKDS selected-routine durable project v1\0");
    bytes.extend_from_slice(&(project_id.len() as u32).to_le_bytes());bytes.extend_from_slice(project_id.as_bytes());Some(hash(&bytes))
}
pub(crate) fn diagnostic_json(row:RecoveryDiagnostic)->serde_json::Value{
    use DiagnosticState as S;use RecoveryState as R;use serde_json::json;
    let state=match row.state{S::None=>"none",S::Ready=>"ready",S::Pending=>"pending",S::Busy=>"busy",S::Unavailable=>"unavailable"};
    let stage=match row.stage{Some(R::UnclaimedReservation)=>Some("unclaimed-reservation"),Some(R::CommittedUncertain)=>Some("committed-uncertain"),
        Some(R::BoundUncertain)=>Some("bound-uncertain"),Some(R::TerminalArchivePending)=>Some("terminal-archive-pending"),
        Some(R::ShutdownBlocked)=>Some("shutdown-blocked"),_=>None};
    json!({"schema":1,"state":state,"stage":stage,"counts":{"pending":row.pending,"archived":row.archived},
        "currentProjectMatch":row.current_project_match,"runLinked":row.run_linked,"archiveRecoveryEligible":row.archive_recovery_eligible})
}
struct Inner{
    // Keep global lock, manager and profile directory handles live for the
    // entire owner lifetime. ManagedJournal retains the Arc even if the
    // outer Manager value is dropped.
    _lock:fs::File,manager:HeldDir,profile:HeldDir,active:Mutex<bool>,
}
impl Inner{
    fn check(&self)->io::Result<()>{self.profile.check()?;self.manager.check()?;private_fs::check_private_file(&self.manager,"manager.lock",&self._lock)}
}
struct Activity(Arc<Inner>);
impl Drop for Activity{fn drop(&mut self){if let Ok(mut active)=self.0.active.lock(){*active=false;}}}
pub struct ProfileJournalManager{inner:Arc<Inner>}
impl ProfileJournalManager{
    /// Native host supplies its actual app-private data root. This candidate
    /// is tested only with self-created synthetic roots; no profile discovery.
    /// An unresolved scope is readable but create_scope/ensure_ready deny it.
    pub fn open_profile(profile_root:&Path)->io::Result<Self>{
        Self::open_profile_mode(profile_root,true)?.ok_or_else(||bad("profile manager missing"))
    }
    /// Inspection must never create a new manager, lock, scope or file.
    fn open_profile_mode(profile_root:&Path,create:bool)->io::Result<Option<Self>>{
        let profile=HeldDir::profile(profile_root)?;
        let path=profile.path().join(MANAGER);
        let newly_created=match fs::symlink_metadata(&path){
            Ok(_)=>false,Err(e)if e.kind()==io::ErrorKind::NotFound=>{if !create{return Ok(None)}true},Err(e)=>return Err(e)
        };
        let manager=if newly_created{profile.create_private_child(MANAGER)?}else{profile.open_private_child(MANAGER)?};
        // Existing manager missing its original lock means an incomplete
        // initialization, not permission to silently start a blank history.
        let lock=match private_fs::open_private_file(&manager,"manager.lock",newly_created,false){
            Ok(lock)=>lock,
            // Windows exclusive share_mode(0) rejects a second open before
            // try_lock. Report the actual manager-lock contention as Busy;
            // no ACL/open/lock permission is changed or bypassed.
            #[cfg(windows)]
            Err(e) if !newly_created&&e.raw_os_error()==Some(32)=>return Err(io::Error::new(io::ErrorKind::WouldBlock,"another profile journal manager owns the native lock")),
            Err(e)=>return Err(e),
        };
        match lock.try_lock(){
            Ok(())=>(),
            Err(fs::TryLockError::WouldBlock)=>return Err(io::Error::new(io::ErrorKind::WouldBlock,"another profile journal manager owns the native lock")),
            Err(fs::TryLockError::Error(e))=>return Err(e),
        }
        if lock.metadata()?.len()!=0{return Err(bad("unexpected profile lock contents"))}
        if newly_created{lock.sync_all()?;private_fs::sync_dir(&manager)?;private_fs::sync_dir(&profile)?;}
        let out=Self{inner:Arc::new(Inner{_lock:lock,manager,profile,active:Mutex::new(false)})};out.inner.check()?;Ok(Some(out))
    }
    fn acquire(&self)->io::Result<Activity>{
        let mut active=self.inner.active.lock().map_err(|_|bad("profile activity unknown"))?;
        if *active{return Err(bad("profile scope/history already held"))}
        self.inner.check()?;*active=true;Ok(Activity(self.inner.clone()))
    }
    fn read_scope(&self,id:ScopeId)->io::Result<(HeldDir,Scope,Option<[u8;32]>,DurableJournal)>{
        self.inner.check()?;
        let dir=self.inner.manager.open_private_child(&id.name())?;
        let mut names=Vec::new();
        for entry in fs::read_dir(dir.path())?{
            let name=entry?.file_name().into_string().map_err(|_|bad("invalid private scope filename"))?;
            if !FILES.contains(&name.as_str())||names.contains(&name){return Err(bad("unexpected scope file; no automatic repair"))}
            names.push(name);
        }
        if names.len()!=FILES.len(){return Err(bad("incomplete prior scope; no automatic repair"))}
        let mut meta=private_fs::open_private_file(&dir,META,false,false)?;
        let length=meta.metadata()?.len();
        if length!=META_LEN as u64&&length!=META_V2_LEN as u64{return Err(bad("invalid scope metadata length"))}
        let mut bytes=vec![0;length as usize];meta.read_exact(&mut bytes)?;let mut end=[0;1];
        if meta.read(&mut end)?!=0{return Err(bad("scope metadata changed"))}
        let (scope,durable_owner)=decode_meta(id,&bytes)?;private_fs::check_private_file(&dir,META,&meta)?;drop(meta);
        let journal=DurableJournal::reopen_for_inspection(dir.path(),scope.clone())?;
        if durable_owner.is_none()&&journal.events().iter().any(|e|matches!(e,Event::RecoveredArchive{..})){
            return Err(bad("recovered archive requires v2 durable project owner"));
        }
        dir.check()?;self.inner.check()?;Ok((dir,scope,durable_owner,journal))
    }
    fn histories_inner(&self)->io::Result<Vec<HistoryEntry>>{
        self.inner.check()?;let mut histories=Vec::new();
        for e in fs::read_dir(self.inner.manager.path())?{
            let e=e?;let name=e.file_name().into_string().map_err(|_|bad("invalid private manager entry"))?;
            if name=="manager.lock"{continue}
            let id=ScopeId::parse_name(&name)?;
            let(_dir,_scope,_durable_owner,j)=self.read_scope(id)?;
            histories.try_reserve(1).map_err(|_|bad("profile history index memory unavailable"))?;
            histories.push(HistoryEntry{id,state:j.recovery_state(),events:j.events().len()});
        }
        histories.sort_by_key(|h|h.id);self.inner.check()?;Ok(histories)
    }
    pub fn histories(&self)->io::Result<Vec<HistoryEntry>>{let _guard=self.acquire()?;self.histories_inner()}
    pub(crate) fn diagnose(profile_root:&Path,current_owner:Option<[u8;32]>)->RecoveryDiagnostic{
        let check=||->io::Result<RecoveryDiagnostic>{
            if current_owner==Some([0;32]){return Err(bad("invalid current project owner"))}
            // Missing root on ordinary first launch must not create one.
            match fs::symlink_metadata(profile_root){
                Err(e)if e.kind()==io::ErrorKind::NotFound=>return Ok(RecoveryDiagnostic::state(DiagnosticState::None)),
                Err(e)=>return Err(e),Ok(_)=>{}
            }
            let Some(manager)=Self::open_profile_mode(profile_root,false)? else{return Ok(RecoveryDiagnostic::state(DiagnosticState::None))};
            let _guard=manager.acquire()?;
            let mut out=RecoveryDiagnostic::state(DiagnosticState::Ready);let mut scopes=0u32;
            for e in fs::read_dir(manager.inner.manager.path())?{
                let name=e?.file_name().into_string().map_err(|_|bad("invalid private manager entry"))?;
                if name=="manager.lock"{continue}
                let id=ScopeId::parse_name(&name)?;
                let(_dir,_scope,owner,j)=manager.read_scope(id)?;
                scopes=scopes.checked_add(1).ok_or_else(||bad("diagnostic scope count overflow"))?;
                let stage=j.recovery_state();
                if stage==RecoveryState::TerminalHistory{out.archived=out.archived.checked_add(1).ok_or_else(||bad("diagnostic terminal count overflow"))?;}
                if matches!(stage,RecoveryState::Empty|RecoveryState::TerminalHistory){continue}
                // Normal owner cannot create a second unresolved scope. Do
                // not summarize corrupted/contradictory multiple pendings.
                if out.pending!=0{return Err(bad("multiple unresolved native scopes"))}
                out.state=DiagnosticState::Pending;out.pending=1;out.stage=Some(stage);
                out.current_project_match=owner.zip(current_owner).map(|(a,b)|a==b);
                out.run_linked=if stage==RecoveryState::ShutdownBlocked{None}else{Some(j.recovery_run().is_some())};
                out.archive_recovery_eligible=out.current_project_match==Some(true)&&j.recoverable_target().is_some();
            }
            manager.inner.check()?;
            if scopes==0{out.state=DiagnosticState::None;}
            Ok(out)
        };
        match check(){Ok(v)=>v,Err(e)if e.kind()==io::ErrorKind::WouldBlock=>RecoveryDiagnostic::state(DiagnosticState::Busy),Err(_)=>RecoveryDiagnostic::state(DiagnosticState::Unavailable)}
    }
    pub fn ensure_ready(&self)->io::Result<()>{
        if self.histories()?.iter().any(HistoryEntry::blocks_new_scope){return Err(bad("unresolved prior native scope; local recovery required"))}Ok(())
    }
    /// Accept trusted native Scope after explicit local purpose approval.
    /// Directory ID is independently random and never accepts path/name input.
    pub fn create_scope(&self,scope:Scope)->io::Result<ManagedJournal>{
        self.create_scope_meta(scope,None)
    }
    pub(crate) fn create_scope_attested(&self,scope:Scope,durable_owner:[u8;32])->io::Result<ManagedJournal>{
        self.create_scope_meta(scope,Some(durable_owner))
    }
    fn create_scope_meta(&self,scope:Scope,durable_owner:Option<[u8;32]>)->io::Result<ManagedJournal>{
        let guard=self.acquire()?;
        if self.histories_inner()?.iter().any(HistoryEntry::blocks_new_scope){return Err(bad("unresolved prior native scope; local recovery required"))}
        let id=ScopeId::fresh()?;let bytes=encode_meta(id,&scope,durable_owner)?;
        let dir=self.inner.manager.create_private_child(&id.name())?;
        let mut meta=private_fs::open_private_file(&dir,META,true,false)?;
        meta.write_all(&bytes)?;meta.flush()?;meta.sync_all()?;drop(meta);
        let journal=DurableJournal::create(dir.path(),scope.clone())?;
        private_fs::sync_dir(&dir)?;private_fs::sync_dir(&self.inner.manager)?;
        self.inner.check()?;dir.check()?;
        Ok(ManagedJournal{journal,dir,scope,id,sticky:false,_activity:guard})
    }
    /// Only native code can obtain a ScopeId from histories/create_scope.
    /// Existing journal is recovery-only. No automatic replay or execution.
    pub fn reopen_scope(&self,id:ScopeId)->io::Result<ManagedHistory>{
        let activity=self.acquire()?;let(dir,scope,durable_owner,journal)=self.read_scope(id)?;
        Ok(ManagedHistory{journal,_dir:dir,scope,durable_owner,id,_activity:activity})
    }
    /// Obtain the sole current owner's verified unclaimed reservation for
    /// the local confirmation. Keep this manager's global profile lock live
    /// until the checked retirement (or cancel) completes. Never create
    /// profile files or supply a renderer-selected ID.
    pub(crate) fn inspect_unclaimed_existing(profile_root:&Path,current_owner:[u8;32])->io::Result<(Self,ScopeId)>{
        if current_owner==[0;32]{return Err(bad("invalid current project owner"))}
        let manager=Self::open_profile_mode(profile_root,false)?.ok_or_else(||bad("no recovery history"))?;
        let id={
            let _activity=manager.acquire()?;
            let history=manager.histories_inner()?;
            let mut pending=history.iter().filter(|h|h.blocks_new_scope());
            let entry=pending.next().ok_or_else(||bad("no unclaimed scope"))?;
            if pending.next().is_some()||entry.state!=RecoveryState::UnclaimedReservation{return Err(bad("not sole unclaimed scope"))}
            let(_dir,_scope,owner,journal)=manager.read_scope(entry.id)?;
            if owner!=Some(current_owner)||journal.recovery_state()!=RecoveryState::UnclaimedReservation{
                return Err(bad("unclaimed reservation project owner unavailable or mismatched"))
            }
            manager.inner.check()?;
            entry.id
        };
        Ok((manager,id))
    }
    /// Explicit local native action only (never remote or ordinary diagnostic).
    /// Native caller must capture exact currently selected durable project ID
    /// and recheck it around this operation. No renderer supplied owner/id.
    /// Old v1 metadata cannot establish durable project identity, so remains
    /// unresolved. An actual committed/uncertain run is never retired here.
    pub(crate) fn retire_unclaimed_reserved(&self,id:ScopeId,current_owner:[u8;32])->io::Result<UnclaimedRetirement>{
        if current_owner==[0;32]{return Err(bad("invalid current project owner"))}
        let _activity=self.acquire()?;
        let histories=self.histories_inner()?;
        let pending:Vec<_>=histories.iter().filter(|h|h.blocks_new_scope()).collect();
        if pending.len()>1||pending.first().is_some_and(|h|h.id!=id||h.state!=RecoveryState::UnclaimedReservation){return Err(bad("not the sole exact unclaimed prior scope"))}
        let (_dir,scope,durable_owner,mut journal)=self.read_scope(id)?;
        if durable_owner!=Some(current_owner){return Err(bad("unclaimed reservation project owner mismatch or unavailable"))}
        if pending.is_empty(){
            return if journal.recovery_state()==RecoveryState::TerminalHistory&&matches!(journal.events().last(),Some(Event::AbandonReserved{..})){
                Ok(UnclaimedRetirement::AlreadyRetired)
            }else{Err(bad("no verified reserved retirement"))};
        }
        if journal.recovery_state()!=RecoveryState::UnclaimedReservation{return Err(bad("not a verified unclaimed reservation"))}
        self.inner.check()?;
        journal.retire_verified_unclaimed(&scope)?;
        // Verify exact completed durable state again, under the same profile
        // lock; the journal already synced both log and anchor. No new
        // ledger/permit/run is created and old historical bytes stay intact.
        drop(journal);drop(_dir);
        let(_dir,_scope,owner,verified)=self.read_scope(id)?;
        if owner!=Some(current_owner)||verified.recovery_state()!=RecoveryState::TerminalHistory||!matches!(verified.events().last(),Some(Event::AbandonReserved{..})){
            return Err(bad("unclaimed retirement durable recheck failed"));
        }
        self.inner.check()?;Ok(UnclaimedRetirement::Retired)
    }

    /// Inspect the sole pending exact V2 run. Return the profile manager so
    /// its exclusive native lock remains held while original archive bytes
    /// are verified by the separate signed local adapter. Never opens a new
    /// manager/profile if absent and never creates a run/permit.
    pub(crate) fn inspect_recoverable_existing(profile_root:&Path,current_owner:[u8;32])->io::Result<(Self,ScopeId,RecoveryTarget)>{
        if current_owner==[0;32]{return Err(bad("invalid current project owner"))}
        let manager=Self::open_profile_mode(profile_root,false)?.ok_or_else(||bad("no prior profile journal"))?;
        let (id,target)={
            let _activity=manager.acquire()?;let histories=manager.histories_inner()?;
            let mut pending=histories.iter().filter(|h|h.blocks_new_scope());
            let entry=pending.next().ok_or_else(||bad("no prior recoverable archive target"))?;
            if pending.next().is_some(){return Err(bad("not sole prior unresolved scope"))}
            let(_dir,_scope,owner,journal)=manager.read_scope(entry.id)?;
            if owner!=Some(current_owner){return Err(bad("recovery project owner unavailable or mismatched"))}
            let target=journal.recoverable_target().ok_or_else(||bad("no exact V2 recoverable run"))?;
            manager.inner.check()?;(entry.id,target)
        };
        Ok((manager,id,target))
    }
    /// The future trusted signed original-archive adapter must verify the
    /// exact original project acquisition record, real raw bytes, terminal
    /// completion and positive shutdown before invoking this internal method.
    /// This manager receives that native-bound proof only; no IPC/peer input
    /// and no automatic invocation based on diagnosis or missing evidence.
    pub(crate) fn adjudicate_verified_archive(&self,id:ScopeId,current_owner:[u8;32],target:RecoveryTarget,completion:Completion,evidence:Token)->io::Result<ArchiveAdjudication>{
        if current_owner==[0;32]{return Err(bad("invalid current project owner"))}
        let _activity=self.acquire()?;let histories=self.histories_inner()?;
        let mut pending=histories.iter().filter(|h|h.blocks_new_scope());let first=pending.next();
        if pending.next().is_some()||first.is_some_and(|h|h.id!=id){return Err(bad("not sole exact unresolved scope"))}
        let (_dir,scope,owner,mut journal)=self.read_scope(id)?;
        if owner!=Some(current_owner){return Err(bad("recovery project owner unavailable or mismatched"))}
        let expected=Event::RecoveredArchive{start:target.start,run:target.run,completion,evidence};
        if first.is_none(){
            return if journal.recovery_state()==RecoveryState::TerminalHistory&&journal.events().last()==Some(&expected){Ok(ArchiveAdjudication::AlreadyRecovered)}else{Err(bad("not exact original recovered archive evidence"))};
        }
        if journal.recoverable_target()!=Some(target){return Err(bad("not exact native V2 recovery target"))}
        self.inner.check()?;journal.adjudicate_verified_archive(&scope,target,completion,evidence)?;
        drop(journal);drop(_dir);
        let(_dir,_scope,owner,verified)=self.read_scope(id)?;
        if owner!=Some(current_owner)||verified.recovery_state()!=RecoveryState::TerminalHistory||verified.events().last()!=Some(&expected){return Err(bad("recovered archive durable recheck failed"))}
        self.inner.check()?;Ok(ArchiveAdjudication::Recovered)
    }

}
/// This does not attest a physical stop or archive. It retires only a
/// proven unclaimed reservation; the original request remains in history.
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum UnclaimedRetirement{Retired,AlreadyRetired}
/// No execution or actual stop is issued by this transition. Exact positive
/// original terminal/archive evidence has retired the durable missing ACK.
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) enum ArchiveAdjudication{Recovered,AlreadyRecovered}
pub struct ManagedJournal{
    journal:DurableJournal,dir:HeldDir,scope:Scope,id:ScopeId,sticky:bool,
    _activity:Activity, // drop last, after journal files and scope directory
}
impl ManagedJournal{
    pub fn id(&self)->ScopeId{self.id}
    pub fn scope(&self)->&Scope{&self.scope}
    pub fn events(&self)->&[Event]{self.journal.events()}
    pub fn recovery_state(&self)->RecoveryState{self.journal.recovery_state()}
    pub fn is_recovery_only(&self)->bool{self.journal.is_recovery_only()}
    pub fn is_sticky(&self)->bool{self.sticky||self.journal.is_sticky()}
}
impl Journal for ManagedJournal{
    fn append(&mut self,scope:&Scope,event:Event)->Result<(),()>{
        if self.is_sticky()||self.scope!=*scope||self._activity.0.check().is_err()||self.dir.check().is_err(){
            self.sticky=true;return Err(())
        }
        let result=self.journal.append(scope,event);if result.is_err(){self.sticky=true;}result
    }
}
pub struct ManagedHistory{
    journal:DurableJournal,_dir:HeldDir,scope:Scope,durable_owner:Option<[u8;32]>,id:ScopeId,_activity:Activity
}
impl ManagedHistory{
    pub fn id(&self)->ScopeId{self.id}
    pub fn scope(&self)->&Scope{&self.scope}
    pub fn events(&self)->&[Event]{self.journal.events()}
    pub fn recovery_state(&self)->RecoveryState{self.journal.recovery_state()}
    pub fn is_recovery_only(&self)->bool{self.journal.is_recovery_only()}
    pub(crate) fn durable_owner(&self)->Option<[u8;32]>{self.durable_owner}
    /// Native-only inspection; not an authorization to clear/restart.
    pub fn unbound_claim(&self)->Option<UnboundClaim>{self.journal.unbound_claim()}
    pub fn recovery_run(&self)->Option<Token>{self.journal.recovery_run()}
    pub fn contains_request(&self,request:Token)->bool{self.journal.contains_request(request)}
    pub fn contains_run(&self,run:Token)->bool{self.journal.contains_run(run)}
}

#[cfg(test)]
mod tests{
    use super::*;
    use super::super::run_control_ledger::{Ledger,Completion,Outcome,Shutdown};
    // libtest names omit the crate prefix but retain the actual module path.
    // The small Rust harness mounts manager directly; the normal Tauri app
    // mounts it under mcp_peer_run_product. Never select zero tests by using
    // a hard-coded path from the other build.
    fn child_test_path(leaf:&str)->String{
        let (_,module)=module_path!().split_once("::").expect("manager tests must have a module path");
        format!("{module}::{leaf}")
    }
    fn t(v:u8)->Token{Token::from_bytes([v;16]).unwrap()}
    fn scope(e:u64)->Scope{Scope{peer:[1;32],owner:[2;32],recipe:[3;32],binding:[4;32],epoch:e,selection:t(9)}}
    fn profile()->tempfile::TempDir{tempfile::Builder::new().prefix("synthetic-app-profile-").tempdir().unwrap()}
    fn start<J:Journal>(j:J,s:&Scope)->Ledger<J>{
        let mut l=Ledger::new(s.clone(),j).unwrap();l.reserve(s,t(1),s.selection).unwrap();l.claim(s,t(1),t(2)).unwrap();l.bind_local(t(1),t(2),t(3)).unwrap();l
    }
    fn finish<J:Journal>(l:&mut Ledger<J>,shutdown:Shutdown){l.terminal_local(t(3),Completion{outcome:Outcome::Completed,shutdown,rows:40}).unwrap();l.archived_local(t(3),t(4)).unwrap();}
    #[test]fn old_completed_history_preserved_and_not_busy_new_native_scope(){
        let p=profile();let s=scope(1);
        let m=ProfileJournalManager::open_profile(p.path()).unwrap();m.ensure_ready().unwrap();
        let j=m.create_scope(s.clone()).unwrap();let id=j.id();assert!(!j.is_recovery_only());assert_eq!(j.scope(),&s);
        assert!(m.histories().is_err());assert!(m.create_scope(scope(2)).is_err());
        let mut l=start(j,&s);finish(&mut l,Shutdown::CommandsSent);assert!(!l.hot_busy());drop(l);drop(m);
        let oldpath=p.path().join(MANAGER).join(id.name());let before=fs::read(oldpath.join("paired-run-control-v1.log")).unwrap();
        let m=ProfileJournalManager::open_profile(p.path()).unwrap();
        let history=m.histories().unwrap();assert_eq!(history.len(),1);assert!(!history[0].blocks_new_scope());
        let h=m.reopen_scope(id).unwrap();assert_eq!(h.id(),id);assert_eq!(h.scope(),&s);assert!(h.is_recovery_only());
        assert_eq!(h.events().len(),5);assert!(h.contains_request(t(1))&&h.contains_run(t(3)));
        assert_eq!(h.recovery_state(),RecoveryState::TerminalHistory);drop(h);
        m.ensure_ready().unwrap();let second=m.create_scope(scope(2)).unwrap();assert_ne!(second.id(),id);drop(second);
        assert_eq!(fs::read(oldpath.join("paired-run-control-v1.log")).unwrap(),before);
        assert_eq!(m.histories().unwrap().len(),2);
    }
    #[test]fn committed_old_scope_recovery_observation_never_auto_retry(){
        let p=profile();let s=scope(1);
        let id={let m=ProfileJournalManager::open_profile(p.path()).unwrap();let j=m.create_scope(s.clone()).unwrap();let id=j.id();
            let mut l=Ledger::new(s.clone(),j).unwrap();l.reserve(&s,t(1),s.selection).unwrap();l.claim(&s,t(1),t(2)).unwrap();id};
        let m=ProfileJournalManager::open_profile(p.path()).unwrap();assert!(m.ensure_ready().is_err());assert!(m.create_scope(scope(2)).is_err());
        let h=m.reopen_scope(id).unwrap();assert_eq!(h.recovery_state(),RecoveryState::CommittedUncertain);assert!(h.is_recovery_only());assert_eq!(h.events().len(),2);
    }
    #[test]fn pending_archive_unknown_shutdown_and_unclaimed_reservation_all_block(){
        for mode in 0..3{
            let p=profile();let s=scope(1);
            let id={let m=ProfileJournalManager::open_profile(p.path()).unwrap();let j=m.create_scope(s.clone()).unwrap();let id=j.id();
                if mode==2{let mut l=Ledger::new(s.clone(),j).unwrap();l.reserve(&s,t(1),s.selection).unwrap();}
                else{let mut l=start(j,&s);l.terminal_local(t(3),Completion{outcome:Outcome::Failed,shutdown:Shutdown::Unknown,rows:2}).unwrap();
                    if mode==1{l.archived_local(t(3),t(4)).unwrap();}}
                id};
            let m=ProfileJournalManager::open_profile(p.path()).unwrap();assert!(m.ensure_ready().is_err());assert!(m.create_scope(scope(2)).is_err());
            let h=m.reopen_scope(id).unwrap();assert_eq!(h.recovery_state(),[RecoveryState::TerminalArchivePending,RecoveryState::ShutdownBlocked,RecoveryState::UnclaimedReservation][mode]);
        }
    }
    #[test]fn profile_manager_lock_lives_until_owned_journal_retires(){
        let p=profile();let m=ProfileJournalManager::open_profile(p.path()).unwrap();let j=m.create_scope(scope(1)).unwrap();
        assert!(ProfileJournalManager::open_profile(p.path()).is_err());drop(m);
        assert!(ProfileJournalManager::open_profile(p.path()).is_err());drop(j);
        let next=ProfileJournalManager::open_profile(p.path()).unwrap();next.ensure_ready().unwrap();
    }
    #[test]fn invalid_metadata_missing_anchor_and_unexpected_entries_never_repair(){
        for mode in 0..3{
            let p=profile();let s=scope(1);
            let id={let m=ProfileJournalManager::open_profile(p.path()).unwrap();let j=m.create_scope(s.clone()).unwrap();let id=j.id();drop(j);id};
            let root=p.path().join(MANAGER);let d=root.join(id.name());
            let old=fs::read(d.join("paired-run-control-v1.log")).unwrap();
            match mode{
                0=>{let path=d.join(META);let mut f=fs::OpenOptions::new().write(true).open(path).unwrap();f.write_all(b"BAD").unwrap();f.sync_all().unwrap();},
                1=>fs::remove_file(d.join("paired-run-control-v1.anchor")).unwrap(),
                _=>fs::write(root.join("unrecognized-history"),b"do not overwrite").unwrap(),
            }
            let m=ProfileJournalManager::open_profile(p.path()).unwrap();assert!(m.histories().is_err());assert!(m.ensure_ready().is_err());assert!(m.create_scope(scope(2)).is_err());
            assert_eq!(fs::read(d.join("paired-run-control-v1.log")).unwrap(),old);
            if mode==1{assert!(!d.join("paired-run-control-v1.anchor").exists());}
            if mode==2{assert_eq!(fs::read(root.join("unrecognized-history")).unwrap(),b"do not overwrite");}
        }
    }
    #[test]fn incomplete_existing_manager_lock_not_recreated(){
        let p=profile();let dir=HeldDir::profile(p.path()).unwrap().create_private_child(MANAGER).unwrap();
        let path=dir.path().to_owned();drop(dir);assert!(ProfileJournalManager::open_profile(p.path()).is_err());assert!(!path.join("manager.lock").exists());
    }
    #[cfg(unix)]
    #[test]fn unix_current_user_private_modes_and_broad_permissions_refused(){
        use std::os::unix::fs::{PermissionsExt,MetadataExt};
        let p=profile();let m=ProfileJournalManager::open_profile(p.path()).unwrap();let j=m.create_scope(scope(1)).unwrap();let id=j.id();drop(j);drop(m);
        let root=p.path().join(MANAGER);let dir=root.join(id.name());
        for node in [&root,&dir]{assert_eq!(fs::metadata(node).unwrap().mode()&0o077,0);}
        for name in FILES{assert_eq!(fs::metadata(dir.join(name)).unwrap().mode()&0o077,0);}
        fs::set_permissions(dir.join(META),fs::Permissions::from_mode(0o644)).unwrap();
        let m=ProfileJournalManager::open_profile(p.path()).unwrap();assert!(m.histories().is_err());assert!(m.create_scope(scope(2)).is_err());drop(m);
        fs::set_permissions(root,fs::Permissions::from_mode(0o755)).unwrap();
        assert!(ProfileJournalManager::open_profile(p.path()).is_err());
    }
    #[cfg(unix)]
    #[test]fn symlink_hardlink_and_scope_path_replacement_are_refused(){
        use std::os::unix::fs::symlink;
        let p=profile();let q=profile();symlink(q.path(),p.path().join(MANAGER)).unwrap();
        assert!(ProfileJournalManager::open_profile(p.path()).is_err());assert!(fs::read_dir(q.path()).unwrap().next().is_none());
        fs::remove_file(p.path().join(MANAGER)).unwrap();
        let m=ProfileJournalManager::open_profile(p.path()).unwrap();let s=scope(1);let mut j=m.create_scope(s.clone()).unwrap();let id=j.id();
        let path=p.path().join(MANAGER).join(id.name());let moved=p.path().join(MANAGER).join("unexpected-moved");
        fs::rename(&path,&moved).unwrap();
        assert!(j.append(&s,Event::Reserve{request:t(1),selection:s.selection}).is_err());assert!(j.is_sticky());drop(j);
        assert!(m.ensure_ready().is_err());drop(m);
        fs::rename(&moved,&path).unwrap();
        let link=path.join("symlink-target");fs::hard_link(path.join(META),&link).unwrap();
        let m=ProfileJournalManager::open_profile(p.path()).unwrap();assert!(m.histories().is_err());
    }
    #[cfg(windows)]
    #[test]fn windows_real_protected_dacl_and_hardlink_refusal(){
        let p=profile();let m=ProfileJournalManager::open_profile(p.path()).unwrap();let j=m.create_scope(scope(1)).unwrap();let id=j.id();drop(j);
        assert!(m.histories().is_ok());println!("WINDOWS PRIVATE PROFILE ACL CHECKED (native current-user + LocalSystem)");
        let path=p.path().join(MANAGER).join(id.name());
        let outside=p.path().join("synthetic-hardlink");fs::hard_link(path.join(META),&outside).unwrap();
        assert!(m.histories().is_err());println!("WINDOWS PRIVATE PROFILE HARDLINK REFUSED");
    }
    #[cfg(unix)]
    #[test]fn changed_file_acl_or_hardlink_during_live_scope_is_sticky(){
        use std::os::unix::fs::PermissionsExt;
        for mode in 0..2{
            let p=profile();let m=ProfileJournalManager::open_profile(p.path()).unwrap();
            let s=scope(1);let mut j=m.create_scope(s.clone()).unwrap();let id=j.id();
            let path=p.path().join(MANAGER).join(id.name()).join("paired-run-control-v1.log");
            if mode==0{fs::set_permissions(&path,fs::Permissions::from_mode(0o644)).unwrap();}
            else{fs::hard_link(&path,p.path().join("synthetic-late-hardlink")).unwrap();}
            assert!(j.append(&s,Event::Reserve{request:t(1),selection:s.selection}).is_err());assert!(j.is_sticky());
            assert!(j.events().is_empty());drop(j);assert!(m.ensure_ready().is_err());
        }
    }
    #[test]fn claim_v2_mixed_history_exact_prefix_and_reopen_read_only(){
        let p=profile();let s=scope(1);let m=ProfileJournalManager::open_profile(p.path()).unwrap();let j=m.create_scope(s.clone()).unwrap();let id=j.id();
        let mut l=start(j,&s);finish(&mut l,Shutdown::CommandsSent);
        let path=p.path().join(MANAGER).join(id.name()).join("paired-run-control-v1.log");
        #[cfg(windows)] assert_eq!(fs::read(&path).unwrap_err().raw_os_error(),Some(32));
        let before=l.journal_mut().journal.proof_owned_log_snapshot().unwrap();assert!(matches!(l.journal().events()[1],Event::Claim{..}));
        l.reserve(&s,t(5),s.selection).unwrap();l.claim_v2(&s,t(5),t(6),t(7)).unwrap();drop(l);drop(m);
        let after=fs::read(&path).unwrap();assert_eq!(&after[..before.len()],&before[..]);
        let m=ProfileJournalManager::open_profile(p.path()).unwrap();assert!(m.ensure_ready().is_err());
        let h=m.reopen_scope(id).unwrap();assert_eq!(h.recovery_state(),RecoveryState::CommittedUncertain);assert_eq!(h.events().len(),7);
        assert_eq!(h.unbound_claim(),Some(UnboundClaim{request:t(5),permit:t(6),reserved_run:Some(t(7))}));assert_eq!(h.recovery_run(),Some(t(7)));
        assert!(h.contains_run(t(3)));assert!(!h.contains_run(t(7)));assert!(h.contains_request(t(5)));assert!(h.is_recovery_only());drop(h);drop(m);
        assert_eq!(fs::read(&path).unwrap(),after);
    }
    #[test]fn claim_v2_actual_child_kill_after_claim_before_bind(){
        use std::{process::Command,time::{Duration,Instant}};
        let outer=profile();let p=outer.path().join("profile");fs::create_dir(&p).unwrap();let marker=outer.path().join("claimed");
        let child_path=child_test_path("claim_v2_crash_child");
        let mut child=Command::new(std::env::current_exe().unwrap()).args(["--exact",child_path.as_str(),"--nocapture"])
            .env("DKDS_SYNTHETIC_CLAIM_V2_CHILD",&p).spawn().unwrap();
        let end=Instant::now()+Duration::from_secs(15);while !marker.exists()&&Instant::now()<end{if child.try_wait().unwrap().is_some(){panic!("child retired before claim marker")};std::thread::sleep(Duration::from_millis(10));}
        if !marker.exists(){let _=child.kill();let _=child.wait();panic!("child claim marker timed out")}
        child.kill().unwrap();assert!(!child.wait().unwrap().success());
        let m=ProfileJournalManager::open_profile(&p).unwrap();let histories=m.histories().unwrap();assert_eq!(histories.len(),1);assert!(m.ensure_ready().is_err());
        let h=m.reopen_scope(histories[0].id).unwrap();assert_eq!(h.recovery_state(),RecoveryState::CommittedUncertain);assert!(h.is_recovery_only());assert_eq!(h.events().len(),2);
        assert_eq!(h.unbound_claim(),Some(UnboundClaim{request:t(1),permit:t(2),reserved_run:Some(t(3))}));assert_eq!(h.recovery_run(),Some(t(3)));assert!(!h.contains_run(t(3)));
        println!("ACTUAL CHILD KILLED AFTER DURABLE CLAIMV2 BEFORE BIND; EXACT RESERVED RUN RECOVERED, NO RESTART");
    }
    #[test]fn claim_v2_crash_child(){
        let Some(p)=std::env::var_os("DKDS_SYNTHETIC_CLAIM_V2_CHILD")else{return};let p=std::path::PathBuf::from(p);
        assert_eq!(p.file_name().unwrap(),"profile");assert!(p.parent().unwrap().file_name().unwrap().to_string_lossy().starts_with("synthetic-app-profile-"));
        let s=scope(1);let m=ProfileJournalManager::open_profile(&p).unwrap();let j=m.create_scope(s.clone()).unwrap();let mut l=Ledger::new(s.clone(),j).unwrap();
        l.reserve(&s,t(1),s.selection).unwrap();l.claim_v2(&s,t(1),t(2),t(3)).unwrap();assert_eq!(l.status_by_request(&s,t(1)).unwrap().run,None);
        fs::write(p.parent().unwrap().join("claimed"),b"claim synced").unwrap();std::thread::sleep(std::time::Duration::from_secs(30));
        panic!("parent failed to kill after durable claim")
    }


    #[test]fn local_diagnosis_never_initializes_profile_or_manager(){
        let p=profile();let missing=p.path().join("not-created");
        let none=RecoveryDiagnostic::state(DiagnosticState::None);
        assert_eq!(ProfileJournalManager::diagnose(&missing,None),none);
        assert!(!missing.exists());
        assert_eq!(ProfileJournalManager::diagnose(p.path(),None),none);
        assert!(!p.path().join(MANAGER).exists());
        let m=ProfileJournalManager::open_profile(p.path()).unwrap();
        assert_eq!(ProfileJournalManager::diagnose(p.path(),None).state,DiagnosticState::Busy);
        drop(m);
        assert_eq!(ProfileJournalManager::diagnose(p.path(),None),none);
    }
    #[test]fn durable_owner_metadata_backward_compatible_exact_and_diagnostic_read_only(){
        let p=profile();let a=scope(1);let b=scope(2);let mut ids=vec![];
        let m=ProfileJournalManager::open_profile(p.path()).unwrap();
        let old=m.create_scope(a.clone()).unwrap();let old_id=old.id();
        let mut l=start(old,&a);finish(&mut l,Shutdown::CommandsSent);drop(l);
        let old_path=p.path().join(MANAGER).join(old_id.name()).join(META);
        let old_bytes=fs::read(&old_path).unwrap();
        assert_eq!(old_bytes.len(),META_LEN);
        let h=m.reopen_scope(old_id).unwrap();assert_eq!(h.durable_owner(),None);drop(h);
        let new=m.create_scope_attested(b.clone(),[8;32]).unwrap();let new_id=new.id();
        let new_path=p.path().join(MANAGER).join(new_id.name());
        let mut l=Ledger::new(b.clone(),new).unwrap();l.reserve(&b,t(1),b.selection).unwrap();
        l.claim_v2(&b,t(1),t(2),t(3)).unwrap();drop(l);drop(m);
        for name in [META,"paired-run-control-v1.log","paired-run-control-v1.anchor"]{
            let path=new_path.join(name);ids.push((path.clone(),fs::read(path).unwrap()));
        }
        let h=ProfileJournalManager::open_profile(p.path()).unwrap();
        let record=h.reopen_scope(new_id).unwrap();assert_eq!(record.scope(),&b);assert_eq!(record.durable_owner(),Some([8;32]));assert_eq!(record.recovery_run(),Some(t(3)));drop(record);
        assert!(h.ensure_ready().is_err());drop(h);
        for (owner,expected) in [(Some([8;32]),Some(true)),(Some([9;32]),Some(false)),(None,None)]{
            let d=ProfileJournalManager::diagnose(p.path(),owner);
            assert_eq!(d,RecoveryDiagnostic{state:DiagnosticState::Pending,stage:Some(RecoveryState::CommittedUncertain),pending:1,archived:1,current_project_match:expected,run_linked:Some(true),archive_recovery_eligible:expected==Some(true)});
        }
        assert_eq!(fs::read(old_path).unwrap(),old_bytes);
        for (path,bytes) in ids{assert_eq!(fs::read(path).unwrap(),bytes);}
        let raw_meta=fs::read(new_path.join(META)).unwrap();
        assert_eq!(raw_meta.len(),META_V2_LEN);assert_eq!(decode_meta(new_id,&raw_meta).unwrap(),(b,Some([8;32])));
    }
    #[test]fn old_uncertain_is_diagnostic_unknown_not_safe_to_retry(){
        let p=profile();let s=scope(1);let m=ProfileJournalManager::open_profile(p.path()).unwrap();
        let mut l=Ledger::new(s.clone(),m.create_scope(s.clone()).unwrap()).unwrap();
        l.reserve(&s,t(1),s.selection).unwrap();l.claim(&s,t(1),t(2)).unwrap();drop(l);drop(m);
        let d=ProfileJournalManager::diagnose(p.path(),Some([8;32]));
        assert_eq!(d.state,DiagnosticState::Pending);assert_eq!(d.stage,Some(RecoveryState::CommittedUncertain));
        assert_eq!(d.current_project_match,None);assert_eq!(d.run_linked,Some(false));
        let m=ProfileJournalManager::open_profile(p.path()).unwrap();assert!(m.ensure_ready().is_err());
    }
    #[test]fn local_diagnosis_terminal_pending_and_shutdown_are_distinct(){
        for (which,stage,linked) in [(0,RecoveryState::UnclaimedReservation,Some(false)),(1,RecoveryState::BoundUncertain,Some(true)),
            (2,RecoveryState::TerminalArchivePending,Some(true)),(3,RecoveryState::ShutdownBlocked,None),(4,RecoveryState::TerminalArchivePending,Some(true))]{
            let p=profile();let s=scope(1);let m=ProfileJournalManager::open_profile(p.path()).unwrap();
            let mut l=Ledger::new(s.clone(),m.create_scope_attested(s.clone(),[8;32]).unwrap()).unwrap();
            l.reserve(&s,t(1),s.selection).unwrap();
            if which>=1{l.claim_v2(&s,t(1),t(2),t(3)).unwrap();l.bind_local(t(1),t(2),t(3)).unwrap();}
            if which>=2{l.terminal_local(t(3),Completion{outcome:Outcome::Failed,shutdown:if which==2{Shutdown::CommandsSent}else{Shutdown::Unknown},rows:2}).unwrap();}
            if which==3{l.archived_local(t(3),t(4)).unwrap();}
            drop(l);drop(m);
            let d=ProfileJournalManager::diagnose(p.path(),Some([8;32]));
            assert_eq!(d.state,DiagnosticState::Pending);assert_eq!(d.stage,Some(stage));assert_eq!(d.run_linked,linked);assert_eq!(d.current_project_match,Some(true));
            assert_eq!(d.archive_recovery_eligible,which==1||which==2);
        }
    }
    #[test]fn corrupt_v2_durable_owner_diagnosis_preserves_all_bytes(){
        let p=profile();let s=scope(1);let m=ProfileJournalManager::open_profile(p.path()).unwrap();let j=m.create_scope_attested(s.clone(),[8;32]).unwrap();let id=j.id();drop(j);drop(m);
        let root=p.path().join(MANAGER).join(id.name());let path=root.join(META);
        let mut corrupt=fs::read(&path).unwrap();corrupt[178]^=1;
        let mut w=fs::OpenOptions::new().write(true).open(&path).unwrap();w.write_all(&corrupt).unwrap();w.sync_all().unwrap();drop(w);
        let before=fs::read(root.join("paired-run-control-v1.log")).unwrap();
        assert_eq!(ProfileJournalManager::diagnose(p.path(),Some([8;32])).state,DiagnosticState::Unavailable);
        assert_eq!(fs::read(&path).unwrap(),corrupt);
        assert_eq!(fs::read(root.join("paired-run-control-v1.log")).unwrap(),before);
        let m=ProfileJournalManager::open_profile(p.path()).unwrap();assert!(m.ensure_ready().is_err());
        assert!(decode_meta(id,&[0;3]).is_err());
    }

    #[test]fn exact_native_durable_project_digest_and_local_diagnostic_projection(){
        let a=durable_owner_hash("project-uuid-a").unwrap();
        // No session/document/tab in inputs; same persistent ID after process
        // restart is the same candidate witness, distinct exact ID differs.
        assert_eq!(a,durable_owner_hash("project-uuid-a").unwrap());
        assert_ne!(a,durable_owner_hash("project-uuid-b").unwrap());
        assert!(durable_owner_hash("").is_none());assert!(durable_owner_hash(&"x".repeat(4097)).is_none());
        assert_eq!(diagnostic_json(RecoveryDiagnostic::state(DiagnosticState::Busy)),serde_json::json!({
            "schema":1,"state":"busy","stage":null,"counts":{"pending":0,"archived":0},"currentProjectMatch":null,"runLinked":null,"archiveRecoveryEligible":false
        }));
        assert_eq!(diagnostic_json(RecoveryDiagnostic{state:DiagnosticState::Pending,stage:Some(RecoveryState::TerminalArchivePending),
            pending:1,archived:4,current_project_match:Some(false),run_linked:Some(true),archive_recovery_eligible:false}),serde_json::json!({
            "schema":1,"state":"pending","stage":"terminal-archive-pending","counts":{"pending":1,"archived":4},"currentProjectMatch":false,"runLinked":true,"archiveRecoveryEligible":false
        }));
    }
    fn scope_bytes(profile:&Path,id:ScopeId)->(Vec<u8>,Vec<u8>){
        let dir=profile.join(MANAGER).join(id.name());
        (fs::read(dir.join("paired-run-control-v1.log")).unwrap(),fs::read(dir.join("paired-run-control-v1.anchor")).unwrap())
    }
    fn prior_unclaimed(p:&Path,owner:Option<[u8;32]>)->ScopeId{
        let s=scope(1);let m=ProfileJournalManager::open_profile(p).unwrap();
        let j=match owner{Some(owner)=>m.create_scope_attested(s.clone(),owner).unwrap(),None=>m.create_scope(s.clone()).unwrap()};
        let id=j.id();let mut l=Ledger::new(s.clone(),j).unwrap();l.reserve(&s,t(1),s.selection).unwrap();id
    }
    #[test]fn local_candidate_discovery_no_create_mismatch_cancel_and_lock_through_ack(){
        let p=profile();let absent=p.path().join("missing");
        assert!(ProfileJournalManager::inspect_unclaimed_existing(&absent,[7;32]).is_err());
        assert!(!absent.exists());
        assert!(ProfileJournalManager::inspect_unclaimed_existing(p.path(),[7;32]).is_err());
        assert!(!p.path().join(MANAGER).exists());
        let id=prior_unclaimed(p.path(),Some([7;32]));let before=scope_bytes(p.path(),id);
        for owner in [[0;32],[8;32]]{
            assert!(ProfileJournalManager::inspect_unclaimed_existing(p.path(),owner).is_err());
            assert_eq!(scope_bytes(p.path(),id),before);
        }
        let(manager,candidate)=ProfileJournalManager::inspect_unclaimed_existing(p.path(),[7;32]).unwrap();
        assert_eq!(candidate,id);assert!(ProfileJournalManager::open_profile(p.path()).is_err());
        assert_eq!(scope_bytes(p.path(),id),before);
        // Cancel must release the continuous profile lock without a write.
        drop(manager);
        assert_eq!(scope_bytes(p.path(),id),before);
        let(manager,candidate)=ProfileJournalManager::inspect_unclaimed_existing(p.path(),[7;32]).unwrap();
        let finished=std::thread::spawn(move||manager.retire_unclaimed_reserved(candidate,[7;32])).join().unwrap().unwrap();
        assert_eq!(finished,UnclaimedRetirement::Retired);
        assert!(ProfileJournalManager::inspect_unclaimed_existing(p.path(),[7;32]).is_err());
        let now=scope_bytes(p.path(),id);
        assert_eq!(&now.0[..before.0.len()],&before.0[..]);assert_eq!(&now.1[..before.1.len()],&before.1[..]);
        let legacy=profile();prior_unclaimed(legacy.path(),None);assert!(ProfileJournalManager::inspect_unclaimed_existing(legacy.path(),[7;32]).is_err());
    }
    #[test]fn exact_unclaimed_retirement_preserves_old_frames_and_does_not_replay(){
        let p=profile();let id=prior_unclaimed(p.path(),Some([7;32]));let original=scope_bytes(p.path(),id);
        let m=ProfileJournalManager::open_profile(p.path()).unwrap();assert!(m.ensure_ready().is_err());
        let d=ProfileJournalManager::diagnose(p.path(),Some([7;32]));assert_eq!(d.state,DiagnosticState::Busy);
        assert!(m.retire_unclaimed_reserved(id,[8;32]).is_err());assert!(m.retire_unclaimed_reserved(id,[0;32]).is_err());assert_eq!(scope_bytes(p.path(),id),original);
        let h=m.reopen_scope(id).unwrap();assert!(m.retire_unclaimed_reserved(id,[7;32]).is_err());drop(h);
        assert_eq!(m.retire_unclaimed_reserved(id,[7;32]).unwrap(),UnclaimedRetirement::Retired);
        let after=scope_bytes(p.path(),id);assert_eq!(&after.0[..original.0.len()],&original.0[..]);assert_eq!(&after.1[..original.1.len()],&original.1[..]);
        assert_eq!(after.0.len(),original.0.len()+136);assert_eq!(after.1.len(),original.1.len()+104);
        assert_eq!(m.retire_unclaimed_reserved(id,[7;32]).unwrap(),UnclaimedRetirement::AlreadyRetired);assert_eq!(scope_bytes(p.path(),id),after);
        let mut h=m.reopen_scope(id).unwrap();assert_eq!(h.events(),&[Event::Reserve{request:t(1),selection:t(9)},Event::AbandonReserved{start:t(1)}]);assert!(h.contains_request(t(1)));assert!(h.is_recovery_only());assert!(h.recovery_run().is_none());
        assert!(h.journal.append(&scope(1),Event::ClaimV2{request:t(1),permit:t(2),run:t(3)}).is_err());drop(h);
        m.ensure_ready().unwrap();let next=m.create_scope_attested(scope(2),[7;32]).unwrap();assert_ne!(id,next.id());drop(next);drop(m);
        assert_eq!(scope_bytes(p.path(),id),after);
    }
    #[test]fn legacy_metadata_reserved_never_cleared_without_durable_owner(){
        let p=profile();let id=prior_unclaimed(p.path(),None);let before=scope_bytes(p.path(),id);
        let m=ProfileJournalManager::open_profile(p.path()).unwrap();assert!(m.retire_unclaimed_reserved(id,[7;32]).is_err());assert!(m.ensure_ready().is_err());drop(m);
        assert_eq!(scope_bytes(p.path(),id),before);let d=ProfileJournalManager::diagnose(p.path(),Some([7;32]));assert_eq!(d.stage,Some(RecoveryState::UnclaimedReservation));assert_eq!(d.current_project_match,None);
    }
    #[test]fn claimed_and_actual_runtime_or_unknown_shutdown_never_retired(){
        for mode in 0..6{
            let p=profile();let s=scope(1);let m=ProfileJournalManager::open_profile(p.path()).unwrap();let j=m.create_scope_attested(s.clone(),[7;32]).unwrap();let id=j.id();
            let mut l=Ledger::new(s.clone(),j).unwrap();l.reserve(&s,t(1),s.selection).unwrap();
            if mode==0{l.claim(&s,t(1),t(2)).unwrap();}else{l.claim_v2(&s,t(1),t(2),t(3)).unwrap();}
            if mode>=3{l.bind_local(t(1),t(2),t(3)).unwrap();}
            if mode==2{l.recover_uncertain_local().unwrap();}
            if mode>=4{l.terminal_local(t(3),Completion{outcome:Outcome::Failed,shutdown:Shutdown::Unknown,rows:2}).unwrap();}
            if mode==5{l.archived_local(t(3),t(4)).unwrap();}drop(l);drop(m);
            let before=scope_bytes(p.path(),id);let m=ProfileJournalManager::open_profile(p.path()).unwrap();assert!(m.retire_unclaimed_reserved(id,[7;32]).is_err());assert!(m.ensure_ready().is_err());drop(m);assert_eq!(scope_bytes(p.path(),id),before);
        }
    }
    #[test]fn torn_wal_reservation_is_not_no_launch_proof(){
        let p=profile();let id=prior_unclaimed(p.path(),Some([7;32]));let path=p.path().join(MANAGER).join(id.name()).join("paired-run-control-v1.anchor");
        let f=fs::OpenOptions::new().write(true).open(&path).unwrap();f.set_len(f.metadata().unwrap().len()-1).unwrap();f.sync_all().unwrap();drop(f);
        let before=scope_bytes(p.path(),id);let m=ProfileJournalManager::open_profile(p.path()).unwrap();assert!(m.retire_unclaimed_reserved(id,[7;32]).is_err());assert!(m.ensure_ready().is_err());drop(m);assert_eq!(scope_bytes(p.path(),id),before);
    }
    #[test]fn actual_child_killed_after_reserve_can_retire_only_exact_owner(){
        use std::{process::Command,time::{Duration,Instant}};
        let outer=profile();let p=outer.path().join("profile");fs::create_dir(&p).unwrap();let marker=outer.path().join("reserved");
        let child_path=child_test_path("reserved_crash_child");
        let mut child=Command::new(std::env::current_exe().unwrap()).args(["--exact",child_path.as_str(),"--nocapture"]).env("DKDS_SYNTHETIC_RESERVED_CHILD",&p).spawn().unwrap();
        let end=Instant::now()+Duration::from_secs(15);while !marker.exists()&&Instant::now()<end{if child.try_wait().unwrap().is_some(){panic!("child retired before reserve marker")};std::thread::sleep(Duration::from_millis(10));}
        if !marker.exists(){let _=child.kill();let _=child.wait();panic!("child reserve marker timed out")}
        assert!(ProfileJournalManager::open_profile(&p).is_err());child.kill().unwrap();assert!(!child.wait().unwrap().success());
        let m=ProfileJournalManager::open_profile(&p).unwrap();let histories=m.histories().unwrap();assert_eq!(histories.len(),1);let id=histories[0].id;
        assert_eq!(histories[0].state,RecoveryState::UnclaimedReservation);let before=scope_bytes(&p,id);assert!(m.retire_unclaimed_reserved(id,[8;32]).is_err());
        assert_eq!(m.retire_unclaimed_reserved(id,[7;32]).unwrap(),UnclaimedRetirement::Retired);let after=scope_bytes(&p,id);assert_eq!(&after.0[..before.0.len()],&before.0[..]);assert_eq!(&after.1[..before.1.len()],&before.1[..]);
        m.ensure_ready().unwrap();let h=m.reopen_scope(id).unwrap();assert!(h.contains_request(t(1)));assert_eq!(h.events().len(),2);assert!(h.recovery_run().is_none());
        println!("ACTUAL CHILD KILLED AFTER RESERVE BEFORE CLAIM; EXACT ORIGINAL INTENT RETIRED, HISTORY PRESERVED");
    }
    #[test]fn reserved_crash_child(){
        let Some(p)=std::env::var_os("DKDS_SYNTHETIC_RESERVED_CHILD")else{return};let p=std::path::PathBuf::from(p);
        assert_eq!(p.file_name().unwrap(),"profile");assert!(p.parent().unwrap().file_name().unwrap().to_string_lossy().starts_with("synthetic-app-profile-"));
        let s=scope(1);let m=ProfileJournalManager::open_profile(&p).unwrap();let j=m.create_scope_attested(s.clone(),[7;32]).unwrap();let mut l=Ledger::new(s.clone(),j).unwrap();l.reserve(&s,t(1),s.selection).unwrap();
        fs::write(p.parent().unwrap().join("reserved"),b"reserve synced").unwrap();std::thread::sleep(std::time::Duration::from_secs(30));panic!("parent failed to kill after durable reserve")
    }

    fn recovered_completion()->Completion{Completion{outcome:Outcome::Completed,shutdown:Shutdown::CommandsSent,rows:40}}
    fn recovered_target()->RecoveryTarget{RecoveryTarget{start:t(1),run:t(3)}}
    // Each mode represents a distinct previously persisted native stage.
    fn prior_archive_candidate(p:&Path,owner:Option<[u8;32]>,mode:u8)->ScopeId{
        let s=scope(1);let m=ProfileJournalManager::open_profile(p).unwrap();let j=match owner{Some(o)=>m.create_scope_attested(s.clone(),o).unwrap(),None=>m.create_scope(s.clone()).unwrap()};let id=j.id();
        let mut l=Ledger::new(s.clone(),j).unwrap();l.reserve(&s,t(1),s.selection).unwrap();
        if mode==7{l.claim(&s,t(1),t(2)).unwrap();}else if mode!=8{l.claim_v2(&s,t(1),t(2),t(3)).unwrap();}
        if matches!(mode,1|2|4|5|6|9){l.bind_local(t(1),t(2),t(3)).unwrap();}
        if mode==2{l.request_stop(&s,t(6),t(3)).unwrap();l.stop_requested_local(l.pending_stop().unwrap()).unwrap();}
        if mode==3{l.recover_uncertain_local().unwrap();}
        if mode==4{l.terminal_local(t(3),recovered_completion()).unwrap();}
        if mode==5{l.terminal_local(t(3),Completion{shutdown:Shutdown::Unknown,..recovered_completion()}).unwrap();}
        if mode==9{l.terminal_local(t(3),Completion{shutdown:Shutdown::Failed,..recovered_completion()}).unwrap();}
        if mode==6{l.terminal_local(t(3),recovered_completion()).unwrap();l.archived_local(t(3),t(4)).unwrap();}
        id
    }
    #[test]fn recovered_archive_all_allowed_phases_exact_append_and_same_proof_replay(){
        for mode in 0..=4{
            let p=profile();let id=prior_archive_candidate(p.path(),Some([7;32]),mode);let before=scope_bytes(p.path(),id);
            assert!(ProfileJournalManager::inspect_recoverable_existing(p.path(),[8;32]).is_err());
            let(m,got,target)=ProfileJournalManager::inspect_recoverable_existing(p.path(),[7;32]).unwrap();assert_eq!(got,id);assert_eq!(target,recovered_target());
            assert!(ProfileJournalManager::open_profile(p.path()).is_err());assert!(m.ensure_ready().is_err());
            assert!(m.adjudicate_verified_archive(id,[8;32],target,recovered_completion(),t(5)).is_err());
            assert!(m.adjudicate_verified_archive(id,[7;32],RecoveryTarget{start:t(2),run:t(3)},recovered_completion(),t(5)).is_err());
            assert!(m.adjudicate_verified_archive(id,[7;32],RecoveryTarget{start:t(1),run:t(8)},recovered_completion(),t(5)).is_err());
            assert_eq!(scope_bytes(p.path(),id),before);
            assert_eq!(m.adjudicate_verified_archive(id,[7;32],target,recovered_completion(),t(5)).unwrap(),ArchiveAdjudication::Recovered);
            let after=scope_bytes(p.path(),id);assert_eq!(&after.0[..before.0.len()],&before.0[..]);assert_eq!(&after.1[..before.1.len()],&before.1[..]);assert_eq!(after.0.len(),before.0.len()+136);assert_eq!(after.1.len(),before.1.len()+104);
            m.ensure_ready().unwrap();assert_eq!(m.adjudicate_verified_archive(id,[7;32],target,recovered_completion(),t(5)).unwrap(),ArchiveAdjudication::AlreadyRecovered);
            assert!(m.adjudicate_verified_archive(id,[7;32],target,recovered_completion(),t(8)).is_err());assert!(m.adjudicate_verified_archive(id,[7;32],target,Completion{rows:41,..recovered_completion()},t(5)).is_err());
            let h=m.reopen_scope(id).unwrap();assert!(h.is_recovery_only());assert!(h.contains_request(t(1)));assert_eq!(h.events().last(),Some(&Event::RecoveredArchive{start:t(1),run:t(3),completion:recovered_completion(),evidence:t(5)}));
            assert_eq!(h.contains_run(t(3)),matches!(mode,1|2|4));assert!(h.recovery_run().is_none());drop(h);drop(m);
            assert!(ProfileJournalManager::inspect_recoverable_existing(p.path(),[7;32]).is_err());
            let m=ProfileJournalManager::open_profile(p.path()).unwrap();m.ensure_ready().unwrap();assert_eq!(m.adjudicate_verified_archive(id,[7;32],target,recovered_completion(),t(5)).unwrap(),ArchiveAdjudication::AlreadyRecovered);drop(m);assert_eq!(scope_bytes(p.path(),id),after);
        }
    }
    #[test]fn recovered_archive_legacy_unclaimed_unknown_failed_normal_archive_and_foreign_refused(){
        for (owner,mode) in [(Some([7;32]),5),(Some([7;32]),6),(Some([7;32]),7),(Some([7;32]),8),(Some([7;32]),9),(None,0),(Some([8;32]),0)]{
            let p=profile();let id=prior_archive_candidate(p.path(),owner,mode);let before=scope_bytes(p.path(),id);
            assert!(ProfileJournalManager::inspect_recoverable_existing(p.path(),[7;32]).is_err());
            let m=ProfileJournalManager::open_profile(p.path()).unwrap();assert!(m.adjudicate_verified_archive(id,[7;32],recovered_target(),recovered_completion(),t(5)).is_err());drop(m);assert_eq!(scope_bytes(p.path(),id),before);
        }
    }
    #[test]fn recovered_archive_terminal_completion_mismatch_and_bad_shutdown_never_rewrite(){
        let p=profile();let id=prior_archive_candidate(p.path(),Some([7;32]),4);let before=scope_bytes(p.path(),id);
        let(m,_,target)=ProfileJournalManager::inspect_recoverable_existing(p.path(),[7;32]).unwrap();let c=recovered_completion();
        for other in [Completion{rows:41,..c},Completion{outcome:Outcome::Stopped,..c},Completion{shutdown:Shutdown::Confirmed,..c},Completion{shutdown:Shutdown::Unknown,..c}]{assert!(m.adjudicate_verified_archive(id,[7;32],target,other,t(5)).is_err());}
        assert_eq!(scope_bytes(p.path(),id),before);assert!(m.ensure_ready().is_err());
        assert_eq!(m.adjudicate_verified_archive(id,[7;32],target,c,t(5)).unwrap(),ArchiveAdjudication::Recovered);
    }
    #[test]fn recovered_archive_torn_wal_and_live_append_refused(){
        let p=profile();let s=scope(1);let m=ProfileJournalManager::open_profile(p.path()).unwrap();let mut j=m.create_scope_attested(s.clone(),[7;32]).unwrap();let id=j.id();
        j.append(&s,Event::Reserve{request:t(1),selection:s.selection}).unwrap();j.append(&s,Event::ClaimV2{request:t(1),permit:t(2),run:t(3)}).unwrap();
        assert!(j.append(&s,Event::RecoveredArchive{start:t(1),run:t(3),completion:recovered_completion(),evidence:t(5)}).is_err());assert!(j.is_sticky());assert_eq!(j.events().len(),2);drop(j);drop(m);
        let path=p.path().join(MANAGER).join(id.name()).join("paired-run-control-v1.anchor");let file=fs::OpenOptions::new().write(true).open(&path).unwrap();file.set_len(file.metadata().unwrap().len()-1).unwrap();file.sync_all().unwrap();drop(file);
        let before=scope_bytes(p.path(),id);assert!(ProfileJournalManager::inspect_recoverable_existing(p.path(),[7;32]).is_err());let m=ProfileJournalManager::open_profile(p.path()).unwrap();assert!(m.adjudicate_verified_archive(id,[7;32],recovered_target(),recovered_completion(),t(5)).is_err());drop(m);assert_eq!(scope_bytes(p.path(),id),before);
    }
    #[test]fn recovered_archive_actual_child_kill_after_terminal_before_ack(){
        use std::{process::Command,time::{Duration,Instant}};
        let outer=profile();let p=outer.path().join("profile");fs::create_dir(&p).unwrap();let marker=outer.path().join("terminal");
        let child_path=child_test_path("recovered_archive_crash_child");
        let mut child=Command::new(std::env::current_exe().unwrap()).args(["--exact",child_path.as_str(),"--nocapture"]).env("DKDS_SYNTHETIC_ARCHIVE_CHILD",&p).spawn().unwrap();
        let end=Instant::now()+Duration::from_secs(15);while !marker.exists()&&Instant::now()<end{if child.try_wait().unwrap().is_some(){panic!("child retired before terminal marker")};std::thread::sleep(Duration::from_millis(10));}
        if !marker.exists(){let _=child.kill();let _=child.wait();panic!("child terminal marker timed out")}
        assert!(ProfileJournalManager::inspect_recoverable_existing(&p,[7;32]).is_err());child.kill().unwrap();assert!(!child.wait().unwrap().success());
        let(m,id,target)=ProfileJournalManager::inspect_recoverable_existing(&p,[7;32]).unwrap();let before=scope_bytes(&p,id);
        assert!(m.ensure_ready().is_err());let completion=recovered_completion();assert_eq!(m.adjudicate_verified_archive(id,[7;32],target,completion,t(5)).unwrap(),ArchiveAdjudication::Recovered);
        let after=scope_bytes(&p,id);assert_eq!(&after.0[..before.0.len()],&before.0[..]);assert_eq!(&after.1[..before.1.len()],&before.1[..]);m.ensure_ready().unwrap();
        println!("ACTUAL CHILD KILLED AFTER TERMINAL BEFORE ACK; SYNTHETIC VERIFIED ORIGINAL ARCHIVE RETIRED EXACT V2 OWNER, HISTORY PRESERVED");
    }
    #[test]fn recovered_archive_crash_child(){
        let Some(p)=std::env::var_os("DKDS_SYNTHETIC_ARCHIVE_CHILD")else{return};let p=std::path::PathBuf::from(p);assert_eq!(p.file_name().unwrap(),"profile");assert!(p.parent().unwrap().file_name().unwrap().to_string_lossy().starts_with("synthetic-app-profile-"));
        let s=scope(1);let m=ProfileJournalManager::open_profile(&p).unwrap();let j=m.create_scope_attested(s.clone(),[7;32]).unwrap();let mut l=Ledger::new(s.clone(),j).unwrap();l.reserve(&s,t(1),s.selection).unwrap();l.claim_v2(&s,t(1),t(2),t(3)).unwrap();l.bind_local(t(1),t(2),t(3)).unwrap();l.terminal_local(t(3),recovered_completion()).unwrap();
        fs::write(p.parent().unwrap().join("terminal"),b"terminal synced").unwrap();std::thread::sleep(std::time::Duration::from_secs(30));panic!("parent failed to kill after durable terminal")
    }

}
