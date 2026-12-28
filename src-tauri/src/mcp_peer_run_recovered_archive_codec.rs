//! Strict internal projection for *already verified* original raw archive.
//! Not a remote tool, not an IPC route, not evidence by itself. The caller
//! must authenticate the actual active signed DKTS private source, exact
//! current native project/document and challenge, and require actual
//! immutable journal/raw-table verification before using this binder.
use super::{Result,reject,fail,manager::{durable_owner_hash,ProfileJournalManager,ScopeId,ArchiveAdjudication},journal::RecoveryTarget};
use super::run_control_ledger::{Completion,Outcome,Shutdown,Token};
use ring::{digest::{Context,SHA256},rand::{SecureRandom,SystemRandom}};
use serde::Deserialize;
use serde_json::Value;
const MAX_ROWS:u64=9_007_199_254_740_991;
#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
struct Projection{
    schema:u8,run_id:String,project_id:String,rows:u64,state:Done,shutdown:Off,
    artifact_count:u64,proof_digest:String,
}
#[derive(Clone,Copy,Deserialize)]
#[serde(rename_all="kebab-case")]
enum Done{Completed,Stopped,Failed}
#[derive(Clone,Copy,Deserialize)]
#[serde(rename_all="kebab-case")]
enum Off{CommandsSent,CheckedOnInstrument,NotStarted}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
struct BoundRecoveryProof{
    target:RecoveryTarget,completion:Completion,evidence:Token,
}
/// Fresh local attestation supplied by native WebView observer, NEVER a
/// renderer-provided owner or signed-component assertion.
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(super) struct RecoveryIdentity{
    pub(super) durable_owner:[u8;32],pub(super) document:[u8;32],
    pub(super) volatile_owner:[u8;32],pub(super) signed_digest:[u8;32],
}
impl RecoveryIdentity{
    fn valid(&self)->bool{[self.durable_owner,self.document,self.volatile_owner,self.signed_digest].iter().all(|v|*v!=[0;32])}
}
/// Local operation cancellation and actual durable commit linearize once.
/// Cancel never changes a committed history; commit cannot bypass a
/// winning cancel while the original raw verification is still read-only.
#[derive(Default)]
pub(super) struct RecoveryOperationGate(std::sync::atomic::AtomicU8);
impl RecoveryOperationGate{
    pub(super) fn pending(&self)->bool{self.0.load(std::sync::atomic::Ordering::Acquire)==0}
    pub(super) fn cancel(&self)->bool{self.0.compare_exchange(0,1,std::sync::atomic::Ordering::AcqRel,std::sync::atomic::Ordering::Acquire).is_ok()}
    pub(super) fn begin_commit(&self)->bool{self.0.compare_exchange(0,2,std::sync::atomic::Ordering::AcqRel,std::sync::atomic::Ordering::Acquire).is_ok()}
}
/// One pending, native-created, private original-archive challenge. No
/// execution actor, generic data request, peer access or persistent permit.
pub(super) struct RecoveryChallenge{token:Token,expected:RecoveryIdentity,target:RecoveryTarget,used:bool}
pub(super) struct AcceptedRecovery{expected:RecoveryIdentity,bound:BoundRecoveryProof}
impl RecoveryChallenge{
    pub(super) fn new(expected:RecoveryIdentity,target:RecoveryTarget)->Result<Self>{
        if !expected.valid(){return fail()}
        let mut bytes=[0;16];SystemRandom::new().fill(&mut bytes).map_err(|_|reject())?;
        let token=Token::from_bytes(bytes).map_err(|_|reject())?;
        Ok(Self{token,expected,target,used:false})
    }
    pub(super) fn token(&self)->Token{self.token}
    pub(super) fn run_id(&self)->String{format!("dkts-routine-paired-{}",hex(self.target.run.as_bytes()))}
    pub(super) fn cancel(&mut self){self.used=true;}
    /// `observed` must be an independently re-observed actual native owner
    /// and active signed source, not echoed IPC fields. A true mismatched/
    /// unknown current mount permanently retires it (ABA cannot revive it).
    /// Verified input is the bounded projection from the one actual signed
    /// private SDK read-only check. Null is an explicit failed verification.
    pub(super) fn receive(&mut self,ticket:Token,observed:Option<RecoveryIdentity>,verified:Value)->Result<Option<AcceptedRecovery>>{
        if self.used{return fail()}
        if observed!=Some(self.expected){self.used=true;return fail()}
        if ticket!=self.token{return fail()}
        self.used=true;
        if verified.is_null(){return Ok(None)}
        let bound=bind_verified_projection(verified,self.expected.durable_owner,self.target)?;
        Ok(Some(AcceptedRecovery{expected:self.expected,bound}))
    }
}
impl AcceptedRecovery{
    /// The original manager's continuous profile lock and the second fresh
    /// native owner observation remain mandatory at the actual commit.
    pub(super) fn commit(self,manager:&ProfileJournalManager,id:ScopeId,observed:Option<RecoveryIdentity>)->Result<ArchiveAdjudication>{
        if observed!=Some(self.expected){return fail()}
        let b=self.bound;
        Ok(manager.adjudicate_verified_archive(id,self.expected.durable_owner,b.target,b.completion,b.evidence)?)
    }
}
fn hex(bytes:&[u8])->String{bytes.iter().map(|x|format!("{x:02x}")).collect()}
fn digest_hex(s:&str)->Result<[u8;32]>{
    if s.len()!=64||!s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)){return fail()}
    let mut b=[0;32];for(i,x)in b.iter_mut().enumerate(){*x=u8::from_str_radix(&s[i*2..i*2+2],16).map_err(|_|reject())?}
    if b==[0;32]{return fail()}Ok(b)
}
/// No caller-selected scope, request, run or durable owner. Those values
/// come only from the native prior V2 chain and original live project witness.
/// The projection was produced via read-only local original archive checking.
fn bind_verified_projection(value:Value,owner:[u8;32],target:RecoveryTarget)->Result<BoundRecoveryProof>{
    let p:Projection=serde_json::from_value(value)?;
    if p.schema!=1||owner==[0;32]||p.project_id.trim().is_empty()||p.project_id.len()>256||durable_owner_hash(&p.project_id)!=Some(owner)||
        p.run_id!=format!("dkts-routine-paired-{}",hex(target.run.as_bytes()))||p.rows>MAX_ROWS||
        p.artifact_count>p.rows||(p.artifact_count==0)!=(p.rows==0){return fail()}
    // All actual artifact IDs and exact table bytes are covered by the
    // verified local proof digest. The native projection is constant-size,
    // even for a long routine with a separate table per cycle/stage.
    let raw_digest=digest_hex(&p.proof_digest)?;
    let(outcome,ob)=match p.state{Done::Completed=>(Outcome::Completed,1),Done::Stopped=>(Outcome::Stopped,2),Done::Failed=>(Outcome::Failed,3)};
    let(shutdown,sb)=match p.shutdown{Off::NotStarted=>(Shutdown::NotStarted,1),Off::CheckedOnInstrument=>(Shutdown::Confirmed,2),Off::CommandsSent=>(Shutdown::CommandsSent,3)};
    // An explicit empty terminal can be a stopped/failed acquisition,
    // never a fabricated completed measurement or an unknown shutdown.
    if (outcome==Outcome::Completed&&p.rows==0)||(shutdown==Shutdown::NotStarted&&p.rows!=0){return fail()}
    let completion=Completion{outcome,shutdown,rows:p.rows};
    // Native WAL tag stores a 128-bit digest token. Bind the complete
    // verified 256-bit local proof and all identity/terminal/archive fields;
    // a different proof/config/artifact count cannot overwrite recovery.
    let mut h=Context::new(&SHA256);
    h.update(b"DKDS locally adjudicated original archive v1\0");h.update(&owner);
    h.update(target.start.as_bytes());h.update(target.run.as_bytes());
    h.update(&[ob,sb]);h.update(&p.rows.to_le_bytes());h.update(&raw_digest);
    h.update(&p.artifact_count.to_le_bytes());
    let digest=h.finish();
    let evidence=Token::from_bytes(digest.as_ref()[..16].try_into().map_err(|_|reject())?).map_err(|_|reject())?;
    Ok(BoundRecoveryProof{target,completion,evidence})
}

#[cfg(test)]
mod tests{
    use super::*;use serde_json::json;
    fn t(n:u8)->Token{Token::from_bytes([n;16]).unwrap()}
    fn target()->RecoveryTarget{RecoveryTarget{start:t(1),run:t(2)}}
    fn value()->Value{json!({"schema":1,"runId":"dkts-routine-paired-".to_owned()+&"02".repeat(16),"projectId":"original-retained-owner","rows":3,
        "state":"completed","shutdown":"commands-sent","artifactCount":2,"proofDigest":"33".repeat(32)})}
    fn owner()->[u8;32]{durable_owner_hash("original-retained-owner").unwrap()}
    #[test]fn replay_binds_exact_native_owner_target_and_verified_raw_proof(){
        let p=bind_verified_projection(value(),owner(),target()).unwrap();
        assert_eq!(p.completion,Completion{outcome:Outcome::Completed,shutdown:Shutdown::CommandsSent,rows:3});
        assert_eq!(p,bind_verified_projection(value(),owner(),target()).unwrap());
        let mut q=value();q["proofDigest"]=json!("34".repeat(32));
        assert_ne!(p.evidence,bind_verified_projection(q,owner(),target()).unwrap().evidence);
        let mut q=value();q["artifactCount"]=json!(1);
        assert_ne!(p.evidence,bind_verified_projection(q,owner(),target()).unwrap().evidence);
        let other=RecoveryTarget{start:t(6),run:target().run};
        assert_ne!(p.evidence,bind_verified_projection(value(),owner(),other).unwrap().evidence);
        assert!(bind_verified_projection(value(),durable_owner_hash("foreign").unwrap(),target()).is_err());
        assert!(bind_verified_projection(value(),owner(),RecoveryTarget{start:target().start,run:t(7)}).is_err());
    }
    #[test]fn strict_fields_no_unknown_or_missing_owner_raw_or_shutdown(){
        for (key,bad) in [
            ("schema",json!(2)),("projectId",json!("other")),("projectId",json!("x".repeat(257))),
            ("runId",json!("manual-run")),("runId",json!("dkts-routine-paired-".to_owned()+&"00".repeat(16))),
            ("state",json!("running")),("state",json!(null)),("shutdown",json!("unknown")),("shutdown",json!("failed")),
            ("rows",json!(-1)),("rows",json!(9_007_199_254_740_992u64)),("rows",json!("3")),
            ("proofDigest",json!("00".repeat(32))),("proofDigest",json!("AB".repeat(32))),("proofDigest",json!("invalid")),
            ("artifactCount",json!(0)),("artifactCount",json!(4)),("artifactCount",json!(-1)),
            ("artifactCount",json!("2")),("artifactCount",json!(null)),
        ]{
            let mut x=value();x[key]=bad;
            assert!(bind_verified_projection(x,owner(),target()).is_err(),"{key}");
        }
        for id in ["projectId","runId","rows","state","shutdown","artifactCount","proofDigest","schema"]{
            let mut x=value();x.as_object_mut().unwrap().remove(id);
            assert!(bind_verified_projection(x,owner(),target()).is_err(),"missing {id}");
        }
        let mut x=value();x["rawKxciResponse"]=json!("private raw");assert!(bind_verified_projection(x,owner(),target()).is_err());
        let mut x=value();x["artifactIds"]=json!(["private-id"]);assert!(bind_verified_projection(x,owner(),target()).is_err());
        // No artificial limit on long tests or number of cycle tables.
        let mut x=value();x["rows"]=json!(2_560_000u64);x["artifactCount"]=json!(2_560_000u64);
        assert!(bind_verified_projection(x,owner(),target()).is_ok());
    }
    fn identity()->RecoveryIdentity{RecoveryIdentity{durable_owner:owner(),document:[4;32],volatile_owner:[5;32],signed_digest:[6;32]}}
    #[test]fn local_cancel_and_durable_commit_race_has_exactly_one_winner(){
        use std::sync::{Arc,Barrier};
        for _ in 0..64{
            let gate=Arc::new(RecoveryOperationGate::default());let barrier=Arc::new(Barrier::new(2));
            let(g,b)=(gate.clone(),barrier.clone());
            let worker=std::thread::spawn(move||{b.wait();g.begin_commit()});
            barrier.wait();let cancelled=gate.cancel();let committed=worker.join().unwrap();
            assert_ne!(cancelled,committed);assert!(!gate.pending()&&!gate.cancel()&&!gate.begin_commit());
        }
    }
    #[test]fn single_use_challenge_wrong_ticket_owner_and_aba(){
        let i=identity();let mut c=RecoveryChallenge::new(i,target()).unwrap();
        assert_eq!(c.run_id(),value()["runId"].as_str().unwrap());
        assert!(c.receive(t(9),Some(i),value()).is_err());
        assert!(c.receive(c.token(),Some(i),value()).unwrap().is_some());
        assert!(c.receive(c.token(),Some(i),value()).is_err());
        let mut c=RecoveryChallenge::new(i,target()).unwrap();let mut other=i;other.document=[7;32];
        assert!(c.receive(c.token(),Some(other),value()).is_err());assert!(c.receive(c.token(),Some(i),value()).is_err());
        let mut c=RecoveryChallenge::new(i,target()).unwrap();
        assert!(c.receive(c.token(),None,value()).is_err());assert!(c.receive(c.token(),Some(i),value()).is_err());
        let mut c=RecoveryChallenge::new(i,target()).unwrap();
        assert!(c.receive(c.token(),Some(i),Value::Null).unwrap().is_none());assert!(c.receive(c.token(),Some(i),value()).is_err());
        let mut c=RecoveryChallenge::new(i,target()).unwrap();c.cancel();assert!(c.receive(c.token(),Some(i),value()).is_err());
    }
    #[test]fn verified_challenge_integrates_exact_durable_manager_never_relaunches(){
        use super::super::run_control_ledger::{Scope,Ledger,Event};
        let p=tempfile::tempdir().unwrap();
        let i=identity();let s=Scope{peer:[1;32],epoch:1,owner:[2;32],recipe:[3;32],binding:[4;32],selection:t(9)};
        let manager=ProfileJournalManager::open_profile(p.path()).unwrap();
        let journal=manager.create_scope_attested(s.clone(),i.durable_owner).unwrap();
        let id=journal.id();let mut ledger=Ledger::new(s.clone(),journal).unwrap();
        ledger.reserve(&s,target().start,s.selection).unwrap();
        ledger.claim_v2(&s,target().start,t(7),target().run).unwrap();
        drop(ledger);drop(manager);
        let(manager,got,exact_target)=ProfileJournalManager::inspect_recoverable_existing(p.path(),i.durable_owner).unwrap();
        assert_eq!(id,got);assert_eq!(target(),exact_target);assert!(manager.ensure_ready().is_err());
        let original=manager.reopen_scope(id).unwrap().events().to_vec();
        let mut c=RecoveryChallenge::new(i,target()).unwrap();
        let accepted=c.receive(c.token(),Some(i),value()).unwrap().unwrap();
        let mut other=i;other.signed_digest=[8;32];
        assert!(accepted.commit(&manager,id,Some(other)).is_err());
        assert_eq!(manager.reopen_scope(id).unwrap().events(),original);
        let mut c=RecoveryChallenge::new(i,target()).unwrap();
        let accepted=c.receive(c.token(),Some(i),value()).unwrap().unwrap();
        assert_eq!(accepted.commit(&manager,id,Some(i)).unwrap(),ArchiveAdjudication::Recovered);
        manager.ensure_ready().unwrap();
        let h=manager.reopen_scope(id).unwrap();
        assert_eq!(&h.events()[..original.len()],original);
        assert!(matches!(h.events().last(),Some(Event::RecoveredArchive{start,run,..}) if *start==target().start&&*run==target().run));
        assert_eq!(h.events().len(),original.len()+1);
        // Exact receipt was never replayed into a live Ledger or rebound.
        assert!(h.is_recovery_only());assert!(h.contains_request(target().start));assert!(!h.contains_run(target().run));
        let events=h.events().to_vec();drop(h);
        let mut c=RecoveryChallenge::new(i,target()).unwrap();
        let accepted=c.receive(c.token(),Some(i),value()).unwrap().unwrap();
        assert_eq!(accepted.commit(&manager,id,Some(i)).unwrap(),ArchiveAdjudication::AlreadyRecovered);
        assert_eq!(manager.reopen_scope(id).unwrap().events(),events);
        assert!(c.receive(c.token(),Some(i),value()).is_err());
    }
    #[test]fn verified_empty_terminal_only_and_exact_shutdown_semantics(){
        let mut x=value();x["rows"]=json!(0);x["artifactCount"]=json!(0);
        assert!(bind_verified_projection(x.clone(),owner(),target()).is_err()); // cannot fake empty completed
        x["state"]=json!("stopped");x["shutdown"]=json!("not-started");
        assert_eq!(bind_verified_projection(x.clone(),owner(),target()).unwrap().completion,Completion{outcome:Outcome::Stopped,shutdown:Shutdown::NotStarted,rows:0});
        x["artifactCount"]=json!(1);
        assert!(bind_verified_projection(x.clone(),owner(),target()).is_err());
        x["rows"]=json!(1);assert!(bind_verified_projection(x,owner(),target()).is_err());
        let mut x=value();x["shutdown"]=json!("checked-on-instrument");
        assert_eq!(bind_verified_projection(x,owner(),target()).unwrap().completion.shutdown,Shutdown::Confirmed);
    }
}
