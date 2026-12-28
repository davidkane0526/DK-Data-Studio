//! Independent native profile manager candidate. No renderer/remote path or
//! production binding. All scope creation and observation are trusted native
//! calls, serialized under one profile-wide exclusive writer.
use super::{journal::{DurableJournal,RecoveryState},private_fs,run_control_ledger::{Scope,Token,Journal,Event}};
use private_fs::{HeldDir,MANAGER};
use ring::{digest::{digest,SHA256},rand::{SecureRandom,SystemRandom}};
use std::{fs,io::{self,Read,Write},path::Path,sync::{Arc,Mutex}};
const META:&str="scope.meta";
const MAGIC:&[u8;8]=b"DKPRSCP1";
const META_LEN:usize=210; // magic8/version2/id16/scope152/hash32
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
fn encode_meta(id:ScopeId,s:&Scope)->io::Result<Vec<u8>>{
    if s.epoch==0||[s.peer,s.owner,s.recipe,s.binding].iter().any(|b|*b==[0;32]){return Err(bad("invalid native scope"))}
    let mut b=Vec::with_capacity(META_LEN);b.extend_from_slice(MAGIC);b.extend_from_slice(&1u16.to_le_bytes());b.extend_from_slice(&id.0);
    b.extend_from_slice(&s.peer);b.extend_from_slice(&s.epoch.to_le_bytes());b.extend_from_slice(&s.owner);
    b.extend_from_slice(&s.recipe);b.extend_from_slice(&s.binding);b.extend_from_slice(s.selection.as_bytes());
    let h=hash(&b);b.extend_from_slice(&h);Ok(b)
}
fn decode_meta(id:ScopeId,b:&[u8])->io::Result<Scope>{
    if b.len()!=META_LEN||&b[..8]!=MAGIC||b[8..10]!=1u16.to_le_bytes()||b[10..26]!=id.0||hash(&b[..178])!=b[178..]{
        return Err(bad("invalid private scope metadata identity/hash/version"))
    }
    let s=Scope{peer:arr(&b[26..58])?,epoch:u64::from_le_bytes(arr(&b[58..66])?),owner:arr(&b[66..98])?,
        recipe:arr(&b[98..130])?,binding:arr(&b[130..162])?,selection:Token::from_bytes(arr(&b[162..178])?).map_err(|_|bad("invalid selection token"))?};
    if encode_meta(id,&s)?!=b{return Err(bad("invalid canonical scope metadata"))}Ok(s)
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub struct HistoryEntry{pub id:ScopeId,pub state:RecoveryState,pub events:usize}
impl HistoryEntry{
    pub fn blocks_new_scope(&self)->bool{!matches!(self.state,RecoveryState::Empty|RecoveryState::TerminalHistory)}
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
        let profile=HeldDir::profile(profile_root)?;
        let path=profile.path().join(MANAGER);
        let newly_created=match fs::symlink_metadata(&path){
            Ok(_)=>false,Err(e)if e.kind()==io::ErrorKind::NotFound=>true,Err(e)=>return Err(e)
        };
        let manager=if newly_created{profile.create_private_child(MANAGER)?}else{profile.open_private_child(MANAGER)?};
        // Existing manager missing its original lock means an incomplete
        // initialization, not permission to silently start a blank history.
        let lock=private_fs::open_private_file(&manager,"manager.lock",newly_created,false)?;
        lock.try_lock().map_err(|_|bad("another profile journal manager owns the native lock"))?;
        if lock.metadata()?.len()!=0{return Err(bad("unexpected profile lock contents"))}
        if newly_created{lock.sync_all()?;private_fs::sync_dir(&manager)?;private_fs::sync_dir(&profile)?;}
        let out=Self{inner:Arc::new(Inner{_lock:lock,manager,profile,active:Mutex::new(false)})};out.inner.check()?;Ok(out)
    }
    fn acquire(&self)->io::Result<Activity>{
        let mut active=self.inner.active.lock().map_err(|_|bad("profile activity unknown"))?;
        if *active{return Err(bad("profile scope/history already held"))}
        self.inner.check()?;*active=true;Ok(Activity(self.inner.clone()))
    }
    fn read_scope(&self,id:ScopeId)->io::Result<(HeldDir,Scope,DurableJournal)>{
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
        if meta.metadata()?.len()!=META_LEN as u64{return Err(bad("invalid scope metadata length"))}
        let mut bytes=[0;META_LEN];meta.read_exact(&mut bytes)?;let mut end=[0;1];
        if meta.read(&mut end)?!=0{return Err(bad("scope metadata changed"))}
        let scope=decode_meta(id,&bytes)?;private_fs::check_private_file(&dir,META,&meta)?;drop(meta);
        let journal=DurableJournal::reopen_for_inspection(dir.path(),scope.clone())?;
        dir.check()?;self.inner.check()?;Ok((dir,scope,journal))
    }
    fn histories_inner(&self)->io::Result<Vec<HistoryEntry>>{
        self.inner.check()?;let mut histories=Vec::new();
        for e in fs::read_dir(self.inner.manager.path())?{
            let e=e?;let name=e.file_name().into_string().map_err(|_|bad("invalid private manager entry"))?;
            if name=="manager.lock"{continue}
            let id=ScopeId::parse_name(&name)?;
            let(_dir,_scope,j)=self.read_scope(id)?;
            histories.try_reserve(1).map_err(|_|bad("profile history index memory unavailable"))?;
            histories.push(HistoryEntry{id,state:j.recovery_state(),events:j.events().len()});
        }
        histories.sort_by_key(|h|h.id);self.inner.check()?;Ok(histories)
    }
    pub fn histories(&self)->io::Result<Vec<HistoryEntry>>{let _guard=self.acquire()?;self.histories_inner()}
    pub fn ensure_ready(&self)->io::Result<()>{
        if self.histories()?.iter().any(HistoryEntry::blocks_new_scope){return Err(bad("unresolved prior native scope; local recovery required"))}Ok(())
    }
    /// Accept trusted native Scope after explicit local purpose approval.
    /// Directory ID is independently random and never accepts path/name input.
    pub fn create_scope(&self,scope:Scope)->io::Result<ManagedJournal>{
        let guard=self.acquire()?;
        if self.histories_inner()?.iter().any(HistoryEntry::blocks_new_scope){return Err(bad("unresolved prior native scope; local recovery required"))}
        let id=ScopeId::fresh()?;let bytes=encode_meta(id,&scope)?;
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
        let activity=self.acquire()?;let(dir,scope,journal)=self.read_scope(id)?;
        Ok(ManagedHistory{journal,_dir:dir,scope,id,_activity:activity})
    }
}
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
    journal:DurableJournal,_dir:HeldDir,scope:Scope,id:ScopeId,_activity:Activity
}
impl ManagedHistory{
    pub fn id(&self)->ScopeId{self.id}
    pub fn scope(&self)->&Scope{&self.scope}
    pub fn events(&self)->&[Event]{self.journal.events()}
    pub fn recovery_state(&self)->RecoveryState{self.journal.recovery_state()}
    pub fn is_recovery_only(&self)->bool{self.journal.is_recovery_only()}
    pub fn contains_request(&self,request:Token)->bool{self.journal.contains_request(request)}
    pub fn contains_run(&self,run:Token)->bool{self.journal.contains_run(run)}
}

#[cfg(test)]
mod tests{
    use super::*;
    use super::super::run_control_ledger::{Ledger,Completion,Outcome,Shutdown};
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
}
