//! Internal lifecycle for a future native owned-main-window recording actor.
//! No commands, capture target, filesystem path, or renderer types here.
use std::sync::{Arc,Mutex,atomic::{AtomicBool,Ordering}};

#[derive(Clone,Debug,PartialEq,Eq)]
pub(super) struct Scope{pub(super) page:u64,pub(super) folder_id:String}
#[derive(Clone,Debug)]
pub(super) struct Token{ serial:u64, scope:Scope, revoked:Arc<AtomicBool> }
impl Token{
    pub(super) fn serial(&self)->u64{self.serial}
    pub(super) fn revoked(&self)->bool{self.revoked.load(Ordering::Acquire)}
    fn matches(&self,other:&Self)->bool{
        self.serial==other.serial&&self.scope==other.scope&&Arc::ptr_eq(&self.revoked,&other.revoked)
    }
    fn revoke(&self){self.revoked.store(true,Ordering::Release);}
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum Phase{Reserved,Running,Finalizing,Releasing,Committed}
struct Entry{token:Token,phase:Phase}
#[derive(Default)]
struct Book{next:u64,entry:Option<Entry>}
#[derive(Default)]
pub(super) struct Lifecycle(Mutex<Book>);
type R<T>=Result<T,String>;
fn unavailable()->String{"原生录屏会话不可用。".into()}
fn stale()->String{"原生录屏会话已撤销或失效。".into()}

impl Lifecycle{
    // Fail closed on a poisoned owner; a cancelled worker remains busy until
    // its completion ACK confirms all private output/resources were dropped.
    pub(super) fn idle(&self)->bool{
        self.0.lock().map(|b|b.entry.is_none()).unwrap_or(false)
    }
    pub(super) fn reserve(&self,scope:Scope)->R<Token>{
        let mut book=self.0.lock().map_err(|_|unavailable())?;
        if book.entry.is_some(){return Err("请先完成原生录屏。".into());}
        // Captured only by native authorization after an exact folder grant
        // lookup. No empty grant or ambient/default output authority.
        if scope.folder_id.len()!=32||!scope.folder_id.bytes().all(|b|b.is_ascii_hexdigit()){
            return Err("文件夹授权无效。".into());
        }
        book.next=book.next.checked_add(1).ok_or_else(unavailable)?;
        let token=Token{serial:book.next,scope,revoked:Arc::new(AtomicBool::new(false))};
        book.entry=Some(Entry{token:token.clone(),phase:Phase::Reserved});
        Ok(token)
    }
    fn current<'a>(book:&'a mut Book,token:&Token)->R<&'a mut Entry>{
        book.entry.as_mut().filter(|record|record.token.matches(token)).ok_or_else(stale)
    }
    pub(super) fn started(&self,token:&Token)->R<()>{
        let mut book=self.0.lock().map_err(|_|unavailable())?;
        let e=Self::current(&mut book,token)?;
        if e.phase!=Phase::Reserved||token.revoked(){return Err(stale());}
        e.phase=Phase::Running;Ok(())
    }
    pub(super) fn begin_stop(&self,token:&Token)->R<()>{
        let mut book=self.0.lock().map_err(|_|unavailable())?;
        let e=Self::current(&mut book,token)?;
        if e.phase!=Phase::Running||token.revoked(){return Err(stale());}
        e.phase=Phase::Finalizing;Ok(())
    }
    pub(super) fn cancel(&self,token:&Token)->R<()>{
        let mut book=self.0.lock().map_err(|_|unavailable())?;
        let e=Self::current(&mut book,token)?;
        // Cancellation after the publish linearization cannot delete output.
        if e.phase==Phase::Committed{return Err("录屏已提交。".into());}
        e.token.revoke();e.phase=Phase::Releasing;Ok(())
    }
    // Native page/close invalidation never waits for a worker or calls into
    // it. Actor polls its revocation token; old completion cannot clear a
    // successor's reservation. Recover poison only to mark revocation.
    pub(super) fn invalidate(&self){
        let mut book=self.0.lock().unwrap_or_else(|p|p.into_inner());
        if let Some(e)=book.entry.as_mut(){
            e.token.revoke();
            if e.phase!=Phase::Committed{e.phase=Phase::Releasing;}
        }
    }
    // Folder replacement revokes only the exact prior scope, never another
    // page or a later grant. Caller holds the folder lock to serialize this
    // against reservation; the publication gate never acquires that lock.
    pub(super) fn invalidate_scope(&self,page:u64,folder_id:&str){
        let mut book=self.0.lock().unwrap_or_else(|p|p.into_inner());
        if let Some(e)=book.entry.as_mut().filter(|e|e.token.scope.page==page&&e.token.scope.folder_id==folder_id){
            e.token.revoke();
            if e.phase!=Phase::Committed{e.phase=Phase::Releasing;}
        }
    }
    // Native worker has released WGC, drained encoder, flushed and verified
    // the private file BEFORE entering this gate. Closure may perform only
    // one short directory-lease-checked atomic no-replace rename; never wait
    // for worker/UI/IPC, call CaptureState, acquire folder/legacy locks, or
    // finalize COM here. Registry invalidation and publication serialize:
    // if revocation wins, closure is never invoked; if publication wins,
    // later invalidation cannot delete the already committed result.
    pub(super) fn publish<T>(&self,token:&Token,rename_once:impl FnOnce()->R<T>)->R<T>{
        let mut book=self.0.lock().map_err(|_|unavailable())?;
        let e=Self::current(&mut book,token)?;
        if e.phase!=Phase::Finalizing||token.revoked(){return Err(stale());}
        match rename_once(){
            Ok(value)=>{e.phase=Phase::Committed;Ok(value)}
            Err(error)=>{e.token.revoke();e.phase=Phase::Releasing;Err(error)}
        }
    }
    // Native worker completion ACK, after all handles and private output are
    // released or the new file was atomically committed. Failed Start,
    // unexpected capture failure, cancel and successful stop share this ack.
    // Do not call when dispatching cancel; wait for actual cleanup.
    pub(super) fn worker_done(&self,token:&Token)->R<()>{
        let mut book=self.0.lock().map_err(|_|unavailable())?;
        let e=Self::current(&mut book,token)?;
        e.token.revoke();
        book.entry.take();Ok(())
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    fn scope(page:u64,byte:char)->Scope{Scope{page,folder_id:byte.to_string().repeat(32)}}
    #[test]
    fn reservation_blocks_overlap_stale_actions_and_cancel_until_cleanup(){
        let gate=Lifecycle::default();
        assert!(gate.idle());let first=gate.reserve(scope(1,'a')).unwrap();
        assert!(!gate.idle());assert!(gate.reserve(scope(1,'a')).is_err());
        assert!(gate.begin_stop(&first).is_err());gate.started(&first).unwrap();
        assert!(gate.started(&first).is_err());gate.cancel(&first).unwrap();
        assert!(first.revoked());assert!(!gate.idle());
        assert!(gate.publish(&first,||->R<()>{panic!("cancelled rename")}).is_err());
        gate.worker_done(&first).unwrap();assert!(gate.idle());
        let second=gate.reserve(scope(2,'b')).unwrap();
        assert!(gate.cancel(&first).is_err());assert!(gate.worker_done(&first).is_err());
        assert!(!second.revoked());gate.started(&second).unwrap();gate.begin_stop(&second).unwrap();
        assert_eq!(gate.publish(&second,||Ok(3)).unwrap(),3);
        assert!(gate.publish(&second,||->R<()>{panic!("double publication")}).is_err());
        assert!(gate.cancel(&second).is_err());gate.worker_done(&second).unwrap();
        assert!(gate.idle());
    }
    #[test]
    fn page_reset_wins_before_publish_and_late_start_ack_fails(){
        let gate=Lifecycle::default();
        let token=gate.reserve(scope(2,'a')).unwrap();gate.invalidate();
        assert!(token.revoked());assert!(gate.started(&token).is_err());
        assert!(gate.reserve(scope(3,'b')).is_err());
        gate.worker_done(&token).unwrap();
        let token=gate.reserve(scope(3,'b')).unwrap();gate.started(&token).unwrap();gate.begin_stop(&token).unwrap();
        gate.invalidate();
        assert!(gate.publish(&token,||->R<()>{panic!("revoked output")}).is_err());
        gate.worker_done(&token).unwrap();assert!(gate.idle());
    }
    #[test]
    fn publish_error_and_worker_failure_release_only_after_exact_ack(){
        let gate=Lifecycle::default();
        assert!(gate.reserve(Scope{page:1,folder_id:String::new()}).is_err());
        let token=gate.reserve(scope(4,'f')).unwrap();gate.started(&token).unwrap();gate.begin_stop(&token).unwrap();
        assert_eq!(gate.publish(&token,||->R<()>{Err("dummy rename collision".into())}).unwrap_err(),"dummy rename collision");
        assert!(token.revoked());assert!(!gate.idle());
        gate.worker_done(&token).unwrap();
        let failed_start=gate.reserve(scope(5,'b')).unwrap();
        gate.worker_done(&failed_start).unwrap();
        assert!(failed_start.revoked());assert!(gate.idle());
    }
    #[test]
    fn replacement_invalidates_exact_grant_only_and_holds_slot_until_ack(){
        let gate=Lifecycle::default();let token=gate.reserve(scope(1,'a')).unwrap();
        gate.started(&token).unwrap();gate.begin_stop(&token).unwrap();
        gate.invalidate_scope(1,&"b".repeat(32));gate.invalidate_scope(2,&"a".repeat(32));
        assert!(!token.revoked());
        gate.invalidate_scope(1,&"a".repeat(32));assert!(token.revoked());assert!(!gate.idle());
        assert!(gate.publish(&token,||->R<()>{panic!("stale grant rename")}).is_err());
        gate.worker_done(&token).unwrap();assert!(gate.idle());
    }
    #[test]
    fn publication_linearizes_before_later_invalidation(){
        let gate=Arc::new(Lifecycle::default());let token=gate.reserve(scope(1,'a')).unwrap();
        gate.started(&token).unwrap();gate.begin_stop(&token).unwrap();
        let other=gate.clone();let own=token.clone();
        let (published,observed)=std::sync::mpsc::sync_channel(0);
        let (release,wait)=std::sync::mpsc::sync_channel(0);
        // Test-only dummy closure demonstrates serialization. Actual rename
        // closure must not wait like this.
        let worker=std::thread::spawn(move||other.publish(&own,||{
            published.send(()).unwrap();wait.recv().unwrap();Ok("dummy committed")
        }).unwrap());
        observed.recv().unwrap();
        let other=gate.clone();let (attempted,ready)=std::sync::mpsc::sync_channel(0);
        let reset=std::thread::spawn(move||{attempted.send(()).unwrap();other.invalidate();});
        ready.recv().unwrap();release.send(()).unwrap();
        assert_eq!(worker.join().unwrap(),"dummy committed");reset.join().unwrap();
        assert!(token.revoked());assert!(!gate.idle());gate.worker_done(&token).unwrap();
        assert!(gate.idle());
    }
}
