//! Product actor candidate. Same proven typed transitions, with native
//! exclusive private profile journal instead of synthetic temporary root.
//! No network, Tauri, renderer command or actual instrument operation here.
use std::collections::BTreeMap;
use serde_json::{json,Value};
use ring::{digest::{digest,SHA256},rand::{SecureRandom,SystemRandom}};
use super::{Result,reject,fail,codec,run_control_ledger as l};
fn b<T>(r:std::result::Result<T,super::broker::Error>)->Result<T>{r.map_err(|_|reject().into())}
use super::journal::RecoveryState;
use super::manager::{ManagedJournal,ProfileJournalManager};
use super::broker::{TicketBroker,ObservedScope,Token,LocalTicket};
fn fresh()->Result<Token>{
    let mut x=[0;16];SystemRandom::new().fill(&mut x).map_err(|_|reject())?;
    Token::from_bytes(x).map_err(|_|reject().into())
}
fn hash(bytes:&[u8])->[u8;32]{digest(&SHA256,bytes).as_ref().try_into().unwrap()}
fn hex(bytes:&[u8])->String{bytes.iter().map(|b|format!("{b:02x}")).collect()}
fn parse<const N:usize>(v:&Value)->Result<[u8;N]>{
    let s=v.as_str().ok_or_else(reject)?;
    if s.len()!=N*2||!s.bytes().all(|x|x.is_ascii_digit()||(b'a'..=b'f').contains(&x)){return fail()}
    let mut out=[0u8;N];
    for(i,b)in out.iter_mut().enumerate(){*b=u8::from_str_radix(&s[i*2..i*2+2],16).map_err(|_|reject())?}
    if out==[0;N]{return fail()}Ok(out)
}
fn tok(v:&Value)->Result<Token>{Token::from_bytes(parse(v)?).map_err(|_|reject().into())}
pub(crate) fn th(t:Token)->String{hex(t.as_bytes())}
pub(crate) fn exact(v:&Value,keys:&[&str])->Result<()>{
    let o=v.as_object().ok_or_else(reject)?;
    if o.len()!=keys.len()||!keys.iter().all(|k|o.contains_key(*k)){return fail()}Ok(())
}
fn optional_hash(v:&Value)->Result<Option<[u8;32]>>{if v.is_null(){Ok(None)}else{Ok(Some(parse(v)?))}}
fn evt_name(e:&l::Event)->&'static str{match e{
    l::Event::Reserve{..}=>"reserve",l::Event::Claim{..}|l::Event::ClaimV2{..}=>"claim",l::Event::Bind{..}=>"bind",
    l::Event::NoLaunch{..}=>"no-launch",l::Event::StopIntent{..}=>"stop-intent",l::Event::Revoke{..}=>"revoke",
    l::Event::StopRequested{..}=>"stop-requested",l::Event::Terminal{..}=>"terminal",l::Event::Archived{..}=>"archived",
    l::Event::Uncertain{..}=>"uncertain",l::Event::AbandonReserved{..}=>"abandon-reserved",l::Event::RecoveredArchive{..}=>"recovered-archive"}}
#[derive(Clone,Copy,PartialEq,Eq)]enum Kind{Start,Stop}
struct Entry{
    kind:Kind,ticket:LocalTicket,run:Option<Token>,permit:Option<Token>,claimed:bool,
    fingerprint:Option<[u8;32]>,archive:Option<[u8;32]>,latest:Option<codec::Receipt>,
    completed:bool,archived:bool,rejected:bool,
}
#[derive(Clone,Copy)]struct InternalStop{ticket:LocalTicket,run:Token,fp:[u8;32],ack:bool}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(crate) struct NativeAttestation{
    pub peer:[u8;32],pub owner:[u8;32],pub durable_owner:[u8;32],pub epoch:u64,pub revision:u64
}
impl NativeAttestation{
    fn valid(&self)->bool{self.peer!=[0;32]&&self.owner!=[0;32]&&self.durable_owner!=[0;32]&&self.epoch!=0&&self.revision!=0}
}
pub(crate) struct ProductActor{
    attestation:Option<NativeAttestation>,pending_revoke:Option<Value>,
    session:Token,open:Option<Token>,open_completed:bool,lease:Option<Token>,selection:Option<codec::SelectedRoutine>,
    manager:ProfileJournalManager,observed:Option<ObservedScope>,broker:Option<TicketBroker<ManagedJournal>>,
    entries:BTreeMap<Token,Entry>,lifecycle:Option<Token>,revoked:bool,revoke_ticket:Option<Token>,
    internal_stop:Option<InternalStop>,release_after_flush:Vec<Token>,
}
impl ProductActor{
    pub(crate) fn new_product(attestation:NativeAttestation,profile_root:&std::path::Path)->Result<Self>{
        if !attestation.valid(){return fail()}
        let manager=ProfileJournalManager::open_profile(profile_root)?;
        manager.ensure_ready()?;
        Ok(Self{attestation:Some(attestation),pending_revoke:None,session:fresh()?,open:None,open_completed:false,lease:None,selection:None,
          manager,observed:None,broker:None,entries:BTreeMap::new(),lifecycle:None,revoked:false,
          revoke_ticket:None,internal_stop:None,release_after_flush:Vec::new()})
    }
    pub(crate) fn has_scope(&self)->bool{self.broker.is_some()}
    pub(crate) fn session(&self)->Token{self.session}
    fn obs(&self)->Result<ObservedScope>{self.observed.clone().ok_or_else(||reject().into())}
    fn br(&self)->Result<&TicketBroker<ManagedJournal>>{self.broker.as_ref().ok_or_else(||reject().into())}
    fn bm(&mut self)->Result<&mut TicketBroker<ManagedJournal>>{self.broker.as_mut().ok_or_else(||reject().into())}
    fn auth(&self,p:&Value,keys:&[&str],lease:bool)->Result<()>{
        exact(p,keys)?;
        if tok(&p["session"])?!=self.session||(lease&&Some(tok(&p["leaseToken"])?)!=self.lease){return fail()}Ok(())
    }
    fn packet(&self,t:LocalTicket,request:Token)->Result<Value>{
        let lease=th(self.lease.ok_or_else(reject)?);let ticket=th(t.id());
        if let Some(sel)=t.selection_token(){Ok(json!({"kind":"start","ticket":ticket,"leaseToken":lease,"requestId":th(request),"selectionToken":th(sel)}))}
        else if let Some(run)=t.run_token(){Ok(json!({"kind":"stop","ticket":ticket,"leaseToken":lease,"requestId":th(request),"runToken":th(run)}))}
        else{fail()}
    }
    fn native_receipt(&self,r:l::Receipt)->codec::Receipt{
        use l::Stage;
        let state=match r.stage{Stage::Reserved=>codec::ReceiptState::Reserved,Stage::Committed=>codec::ReceiptState::Committed,
            Stage::Running=>codec::ReceiptState::Running,Stage::Stopping=>codec::ReceiptState::Stopping,
            Stage::TerminalPendingArchive|Stage::Archived=>codec::ReceiptState::Terminal,Stage::Rejected=>codec::ReceiptState::Rejected,Stage::Uncertain=>codec::ReceiptState::Uncertain};
        let outcome=r.completion.map(|v|match v.outcome{l::Outcome::Completed=>codec::Outcome::Completed,l::Outcome::Stopped=>codec::Outcome::Stopped,l::Outcome::Failed=>codec::Outcome::Failed});
        let latest=self.entries.get(&r.request).and_then(|e|e.latest.as_ref()).or_else(||r.run.and_then(|run|self.entries.values().find(|e|e.kind==Kind::Start&&e.run==Some(run)).and_then(|e|e.latest.as_ref())));
        let rows=if r.stage==Stage::Rejected{None}else{r.completion.map(|c|c.rows).or_else(||latest.and_then(|r|r.rows))};
        let points=if r.stage==Stage::Rejected{None}else{latest.and_then(|r|r.points)};
        let shutdown=match r.completion.map(|c|c.shutdown){Some(l::Shutdown::NotStarted)=>codec::Shutdown::NotStarted,Some(l::Shutdown::CommandsSent)=>codec::Shutdown::CommandsSent,
            Some(l::Shutdown::Confirmed)=>codec::Shutdown::Confirmed,Some(l::Shutdown::Unknown)=>codec::Shutdown::Unknown,Some(l::Shutdown::Failed)=>codec::Shutdown::Failed,
            None if matches!(r.stage,Stage::Reserved|Stage::Rejected)=>codec::Shutdown::NotApplicable,None if r.stage==Stage::Uncertain=>codec::Shutdown::Unknown,None=>codec::Shutdown::Pending};
        let archive=match r.stage{Stage::TerminalPendingArchive=>codec::Archive::Pending,Stage::Archived=>codec::Archive::Archived,Stage::Reserved|Stage::Rejected=>codec::Archive::NotApplicable,_=>codec::Archive::Pending};
        codec::Receipt{state,outcome,run_token:r.run.map(th),rows,points,shutdown,archive,stop_pending:r.stop_pending,stop_requested:r.stop_requested}
    }
    fn output(&self,r:l::Receipt)->Result<Value>{
        let typed=self.native_receipt(r);if !typed.checked(){return fail()}Ok(serde_json::to_value(typed)?)
    }
    pub(crate) fn approval_shape(&self,p:&Value)->Result<(Vec<codec::RoutineStep>,u16)>{
        self.auth(p,&["session","ticket","recipe","binding","ownerHint","steps","loops"],false)?;
        if self.revoked||self.lease.is_some()||Some(tok(&p["ticket"])?)!=self.open{return fail()}
        let _: [u8;32]=parse(&p["recipe"])?;let _: [u8;32]=parse(&p["binding"])?;let _: [u8;32]=parse(&p["ownerHint"])?;
        let steps:Vec<codec::RoutineStep>=serde_json::from_value(p["steps"].clone())?;
        let loops=p["loops"].as_u64().filter(|n|(1..=10000).contains(n)).ok_or_else(reject)? as u16;
        if steps.is_empty()||steps.len()>256{return fail()}
        Ok((steps,loops))
    }
    fn approve(&mut self,p:&Value)->Result<Value>{
        let (steps,loops)=self.approval_shape(p)?;
        let recipe=parse(&p["recipe"])?;let binding=parse(&p["binding"])?;
        let lease=fresh()?;let selection=fresh()?;
        let selected=codec::SelectedRoutine{selection_token:th(selection),steps,loop_count:loops,can_start:true,blocker:codec::Blocker::None,stop_capability:codec::StopCapability::OwnedRunOnly};
        if !selected.checked(){return fail()}
        // Never derive product owner or peer authority from renderer hints.
        let native=self.attestation.ok_or_else(reject)?;
        let observed=ObservedScope{scope:l::Scope{peer:native.peer,epoch:native.epoch,owner:native.owner,recipe,binding,selection},revision:native.revision};
        let journal=self.manager.create_scope_attested(observed.scope.clone(),native.durable_owner)?;
        let broker=b(TicketBroker::new(observed.clone(),journal))?;
        self.observed=Some(observed);self.broker=Some(broker);self.lease=Some(lease);self.selection=Some(selected);
        Ok(json!({"leaseToken":th(lease),"selectionToken":th(selection)}))
    }
    fn controller_start(&mut self,p:&Value)->Result<Value>{
        exact(p,&["requestId","selectionToken"])?;if self.revoked||!self.open_completed{return fail()}
        let id=tok(&p["requestId"])?;let selection=tok(&p["selectionToken"])?;let o=self.obs()?;
        let d=b(self.bm()?.reserve_remote(&o.scope,id,selection))?;
        let packet=if let Some(ticket)=d.action{
            let callback=b(self.bm()?.begin_receipt_callback_local(&o))?;
            self.lifecycle=Some(callback);
            self.entries.insert(id,Entry{kind:Kind::Start,ticket,run:None,permit:None,claimed:false,fingerprint:None,archive:None,latest:None,completed:false,archived:false,rejected:false});
            self.packet(ticket,id)?
        }else{Value::Null};
        Ok(json!({"receipt":self.output(d.receipt)?,"packet":packet}))
    }
    fn controller_stop(&mut self,p:&Value)->Result<Value>{
        exact(p,&["requestId","runToken"])?;if self.revoked{return fail()}
        let id=tok(&p["requestId"])?;let run=tok(&p["runToken"])?;let o=self.obs()?;
        let d=b(self.bm()?.request_stop_remote(&o.scope,id,run))?;
        let packet=if let Some(ticket)=d.action{
            let fp=self.entries.values().find(|e|e.kind==Kind::Start&&e.run==Some(run)).and_then(|e|e.fingerprint).ok_or_else(reject)?;
            self.entries.insert(id,Entry{kind:Kind::Stop,ticket,run:Some(run),permit:None,claimed:false,fingerprint:Some(fp),archive:None,latest:None,completed:false,archived:false,rejected:false});
            self.packet(ticket,id)?
        }else{Value::Null};
        Ok(json!({"receipt":self.output(d.receipt)?,"packet":packet}))
    }
    fn claim_start(&mut self,p:&Value)->Result<Value>{
        self.auth(p,&["session","ticket","leaseToken","requestId","selectionToken","recipe","binding"],true)?;
        if self.revoked{return fail()}let id=tok(&p["requestId"])?;let ticket=tok(&p["ticket"])?;let o=self.obs()?;
        let e=self.entries.get(&id).ok_or_else(reject)?;
        if e.kind!=Kind::Start||e.ticket.id()!=ticket||e.claimed||Some(tok(&p["selectionToken"])?)!=e.ticket.selection_token()||parse::<32>(&p["recipe"])?!=o.scope.recipe||parse::<32>(&p["binding"])?!=o.scope.binding{return fail()}
        let permit=b(self.bm()?.claim_local(ticket,&o))?;
        let e=self.entries.get_mut(&id).unwrap();e.claimed=true;e.run=Some(permit.run_token());e.permit=Some(permit.token());
        Ok(json!({"commitToken":th(permit.token()),"runToken":th(permit.run_token())}))
    }
    fn claim_stop(&mut self,p:&Value)->Result<Value>{
        self.auth(p,&["session","ticket","leaseToken","requestId","runToken"],true)?;
        if self.revoked{return fail()}let id=tok(&p["requestId"])?;let ticket=tok(&p["ticket"])?;let run=tok(&p["runToken"])?;let o=self.obs()?;
        let e=self.entries.get(&id).ok_or_else(reject)?;
        if e.kind!=Kind::Stop||e.ticket.id()!=ticket||e.claimed||e.run!=Some(run){return fail()}
        let fp=e.fingerprint.ok_or_else(reject)?;
        b(self.bm()?.claim_stop_local(ticket,run,&o,fp))?;self.entries.get_mut(&id).unwrap().claimed=true;Ok(json!(true))
    }
    fn claim_internal_stop(&mut self,ticket:LocalTicket,run:Token,fp:[u8;32])->Result<()>{
        let o=self.obs()?;if ticket.run_token()!=Some(run){return fail()}
        b(self.bm()?.claim_stop_local(ticket.id(),run,&o,fp))?;
        self.internal_stop=Some(InternalStop{ticket,run,fp,ack:false});Ok(())
    }
    fn ack_stop(&mut self,run:Token,fp:[u8;32])->Result<()>{
        let o=self.obs()?;
        if let Some(s)=self.internal_stop{
            if s.run!=run||s.fp!=fp{return fail()}
            if !s.ack{b(self.bm()?.stop_ack_local(s.ticket.id(),run,&o,fp))?;self.internal_stop.as_mut().unwrap().ack=true;}
            return Ok(())
        }
        let ticket=self.entries.values().find(|e|e.kind==Kind::Stop&&e.claimed&&e.run==Some(run)&&e.fingerprint==Some(fp)).map(|e|e.ticket.id()).ok_or_else(reject)?;
        b(self.bm()?.stop_ack_local(ticket,run,&o,fp))?;Ok(())
    }
    fn completion(r:&codec::Receipt)->Result<l::Completion>{
        let outcome=match r.outcome.ok_or_else(reject)?{codec::Outcome::Completed=>l::Outcome::Completed,codec::Outcome::Stopped=>l::Outcome::Stopped,codec::Outcome::Failed=>l::Outcome::Failed};
        let shutdown=match r.shutdown{codec::Shutdown::NotStarted=>l::Shutdown::NotStarted,codec::Shutdown::CommandsSent=>l::Shutdown::CommandsSent,codec::Shutdown::Confirmed=>l::Shutdown::Confirmed,codec::Shutdown::Unknown=>l::Shutdown::Unknown,codec::Shutdown::Failed=>l::Shutdown::Failed,_=>return fail()};
        Ok(l::Completion{outcome,shutdown,rows:r.rows.ok_or_else(reject)?})
    }
    fn record(&mut self,p:&Value)->Result<Value>{
        self.auth(p,&["session","ticket","leaseToken","requestId","receipt","runFingerprint","archiveFingerprint"],true)?;
        let id=tok(&p["requestId"])?;let ticket=tok(&p["ticket"])?;let o=self.obs()?;
        exact(&p["receipt"],&["state","outcome","runToken","rows","points","shutdown","archive","stopPending","stopRequested"])?;
        let r:codec::Receipt=serde_json::from_value(p["receipt"].clone())?;if !r.checked(){return fail()}
        let fp=optional_hash(&p["runFingerprint"])?;let ap=optional_hash(&p["archiveFingerprint"])?;
        let e=self.entries.get(&id).ok_or_else(reject)?;
        if e.ticket.id()!=ticket{return fail()}
        let(kind,known,permit,claimed,oldfp)=(e.kind,e.run,e.permit,e.claimed,e.fingerprint);
        let run=r.run_token.as_ref().map(|s|tok(&json!(s))).transpose()?;
        if run.is_some()&&run!=known||oldfp.is_some()&&fp!=oldfp{return fail()}
        if ap.is_some()!=(r.archive==codec::Archive::Archived){return fail()}
        use codec::ReceiptState as R;
        match r.state{
            R::Reserved=>{
                if claimed||ap.is_some()||kind==Kind::Start&&(run.is_some()||fp.is_some())||kind==Kind::Stop&&(run!=known||fp!=oldfp){return fail()}
                let receipt=self.br()?.ledger().local_receipt(id).map_err(|_|reject())?;
                if kind==Kind::Start&&receipt.stage!=l::Stage::Reserved||kind==Kind::Stop&&!receipt.stop_pending{return fail()}
            }
            R::Committed=>{
                if !claimed||run!=known||run.is_none(){return fail()}
                if kind==Kind::Start{
                    if fp.is_some(){return fail()}b(self.bm()?.committed_ack_local(ticket,permit.ok_or_else(reject)?,&o))?;
                }else if fp!=oldfp{return fail()}
            }
            R::Running=>{
                if kind!=Kind::Start||!claimed{return fail()}
                let run=run.ok_or_else(reject)?;let fingerprint=fp.ok_or_else(reject)?;
                let attempted=self.bm()?.bind_local(ticket,permit.ok_or_else(reject)?,run,&o,fingerprint);
                // A failed durable Bind can still mean the exact real run
                // exists. Broker retains it before returning the error.
                // Preserve the local identity ONLY when that exact native
                // owned receipt actually contains this preallocated run.
                if self.br()?.ledger().local_receipt(id).ok().and_then(|r|r.run)==Some(run){
                    self.entries.get_mut(&id).unwrap().fingerprint=Some(fingerprint);
                }
                let d=match attempted{
                    Ok(d)=>d,
                    Err(_)=>{self.queue_revoke_local()?;return fail()}
                };
                if let Some(stop)=d.action{self.claim_internal_stop(stop,run,fingerprint)?;}
            }
            R::Stopping=>{
                let run=run.ok_or_else(reject)?;let fp=fp.ok_or_else(reject)?;
                if !r.stop_requested{return fail()}self.ack_stop(run,fp)?;
            }
            R::Terminal=>{
                let run=run.ok_or_else(reject)?;let fp=fp.ok_or_else(reject)?;
                if r.stop_requested{
                    // Exact native previously claimed Stop may have already
                    // been acknowledged by the original start stopping row.
                    if self.br()?.ledger().local_receipt(id).map_err(|_|reject())?.stop_pending{self.ack_stop(run,fp)?;}
                }
                let completion=Self::completion(&r)?;
                b(self.bm()?.terminal_local(run,&o,fp,completion))?;
                if let Some(archive_proof)=ap{
                    b(self.bm()?.archive_success_local(run,&o,fp,archive_proof))?;
                    let e=self.entries.get_mut(&id).unwrap();e.archived=true;e.archive=Some(archive_proof);
                }else if r.archive!=codec::Archive::Pending{return fail()}
            }
            R::Rejected=>{
                if kind!=Kind::Start||run.is_some()||fp.is_some(){return fail()}
                if let Some(permit)=permit{b(self.bm()?.no_launch_local(ticket,permit,&o))?;}
                else{b(self.bm()?.revoke_local())?;self.revoked=true;}
                self.entries.get_mut(&id).unwrap().rejected=true;
            }
            R::Uncertain=>{
                // Never lose the sole broker-minted StopOwned action by
                // discarding a Revocation return value. Retire remote rights
                // and enqueue the exact local revoke packet. Do not infer
                // a run identity from an unbound/uncertain commit.
                self.queue_revoke_local()?;
                if r.stop_requested{
                    if let (Some(run),Some(proof))=(run,fp){
                        // A trusted original local fail-safe may already
                        // have issued its exact stop. Only acknowledge it
                        // against the already-bound native owner and sole
                        // native stop claim. No physical shutdown assertion.
                        if oldfp==Some(proof)&&self.br()?.ledger().local_receipt(id).ok().and_then(|r|r.run)==Some(run){
                            let _=self.ack_stop(run,proof);
                        }
                    }
                }
                // Uncertainty is never rewritten as a successful terminal
                // receipt, and sticky journal failure remains busy.
                return fail()
            }
        }
        self.entries.get_mut(&id).unwrap().latest=Some(r);
        self.maybe_release_lifecycle();
        Ok(json!(true))
    }
    fn maybe_release_lifecycle(&mut self){
        let Some(token)=self.lifecycle else{return};
        // Keep original mapping through all local terminal/archive copies,
        // even if start and stop dispatch callbacks already ended.
        let Some(start)=self.entries.values().filter(|e|e.kind==Kind::Start).find(|e|!e.archived&&!e.rejected)else{
            let pending_stop=self.entries.values().any(|e|e.kind==Kind::Stop&&!e.archived&&!e.rejected);
            if !pending_stop{self.lifecycle=None;self.release_after_flush.push(token);}
            return
        };
        let _=start;
    }
    fn complete(&mut self,p:&Value)->Result<Value>{
        self.auth(p,&["session","ticket","ok","value"],false)?;let ticket=tok(&p["ticket"])?;let ok=p["ok"].as_bool().ok_or_else(reject)?;
        if !ok&&!p["value"].is_null(){return fail()}
        if Some(ticket)==self.open&&!self.open_completed{
            if !ok{
                self.open_completed=true;
                if self.broker.is_some()&&!self.revoked{self.pending_revoke=Some(self.controller_revoke(&json!({}))?);}
                else if self.broker.is_none(){self.revoked=true;}
                return Ok(json!(true))
            }
            let selected:codec::SelectedRoutine=serde_json::from_value(p["value"].clone())?;
            if self.selection.as_ref()!=Some(&selected){return fail()}self.open_completed=true;return Ok(json!(true))
        }
        if Some(ticket)==self.revoke_ticket{
            if ok{exact(&p["value"],&["idle"])?;if !p["value"]["idle"].is_boolean(){return fail()}}
            self.revoke_ticket=None;
            if let Some(stop)=self.internal_stop.take(){self.release_after_flush.push(stop.ticket.id());}
            return Ok(json!(true))
        }
        let e=self.entries.values_mut().find(|e|e.ticket.id()==ticket).ok_or_else(reject)?;
        if e.completed{return fail()}
        if ok{
            exact(&p["value"],&["state","outcome","runToken","rows","points","shutdown","archive","stopPending","stopRequested"])?;
            let receipt:codec::Receipt=serde_json::from_value(p["value"].clone())?;
            if !receipt.checked()||receipt.run_token.as_ref().map(|s|tok(&json!(s))).transpose()?.is_some_and(|run|Some(run)!=e.run){return fail()}
        }
        e.completed=true;self.release_after_flush.push(ticket);Ok(json!(true))
    }
    fn queue_revoke_local(&mut self)->Result<()>{
        if self.revoked{return Ok(())}
        let packet=self.controller_revoke(&json!({}))?;
        self.pending_revoke=Some(packet);Ok(())
    }
    // A read-only progress observation never writes the journal, creates a
    // permission, acknowledges stop or advances terminal/archive state.
    // Only the exact native bound start in this still-live scope can be read.
    fn status_receipt(&self,p:&Value)->Result<l::Receipt>{
        let o=self.obs()?;
        if exact(p,&["startRequestId"]).is_ok(){b(self.br()?.status_by_start_remote(&o.scope,tok(&p["startRequestId"])?))}
        else{exact(p,&["runToken"])?;b(self.br()?.status_by_run_remote(&o.scope,tok(&p["runToken"])?))}
    }
    pub(crate) fn progress_target(&self,p:&Value)->Result<Option<(String,String)>>{
        if self.revoked{return fail()}
        let r=self.status_receipt(p)?;
        if !matches!(r.stage,l::Stage::Running|l::Stage::Stopping){return Ok(None)}
        let e=self.entries.get(&r.request).ok_or_else(reject)?;
        let run=r.run.ok_or_else(reject)?;
        if e.kind!=Kind::Start||e.run!=Some(run)||e.fingerprint.is_none(){return fail()}
        Ok(Some((th(r.request),th(run))))
    }
    pub(crate) fn observe_progress(&mut self,start:&str,run:&str,value:&Value,current:Option<NativeAttestation>)->Result<()>{
        if self.revoked||self.attestation!=current||current.is_none(){return Ok(())}
        let id=tok(&json!(start))?;let token=tok(&json!(run))?;
        exact(value,&["state","outcome","runToken","rows","points","shutdown","archive","stopPending","stopRequested"])?;
        let sample:codec::Receipt=serde_json::from_value(value.clone())?;
        if !sample.checked()||sample.run_token.as_deref()!=Some(run){return fail()}
        let r=self.br()?.ledger().local_receipt(id).map_err(|_|reject())?;
        if r.run!=Some(token){return fail()}
        // Terminal callbacks may win while a read is in flight. Ignore its
        // stale count, even when it is well-formed and newer than our cache.
        if !matches!(r.stage,l::Stage::Running|l::Stage::Stopping)||
            !matches!(sample.state,codec::ReceiptState::Running|codec::ReceiptState::Stopping){return Ok(())}
        let e=self.entries.get_mut(&id).ok_or_else(reject)?;
        if e.kind!=Kind::Start||e.run!=Some(token)||e.fingerprint.is_none(){return fail()}
        let old=e.latest.as_mut().ok_or_else(reject)?;
        // Both counts are bounded by codec; the planned total is fixed for
        // this exact saved DC run. Never fabricate/roll back observations.
        if old.points.is_some()&&sample.points.is_some()&&sample.points!=old.points{return fail()}
        if old.rows.zip(sample.rows).is_some_and(|(prior,next)|next<prior){return Ok(())}
        if sample.rows.zip(sample.points.or(old.points)).is_some_and(|(rows,points)|rows>points){return fail()}
        if let Some(rows)=sample.rows{old.rows=Some(rows)}
        if old.points.is_none(){old.points=sample.points}
        Ok(())
    }
    fn controller_revoke(&mut self,p:&Value)->Result<Value>{
        exact(p,&[])?;if self.revoked||self.revoke_ticket.is_some(){return fail()}
        self.revoked=true;let rev=b(self.bm()?.revoke_local())?;
        if let Some(ticket)=rev.action{
            let run=ticket.run_token().ok_or_else(reject)?;
            let fp=self.entries.values().find(|e|e.kind==Kind::Start&&e.run==Some(run)).and_then(|e|e.fingerprint).ok_or_else(reject)?;
            self.claim_internal_stop(ticket,run,fp)?;
        }
        let ticket=fresh()?;self.revoke_ticket=Some(ticket);
        Ok(json!({"kind":"revoke","ticket":th(ticket),"leaseToken":th(self.lease.ok_or_else(reject)?)}))
    }
    fn summary(&self,verified:bool,recovery:Option<RecoveryState>,events:&[l::Event])->Value{
        let count=|f:fn(&l::Event)->bool|events.iter().filter(|e|f(e)).count();
        let busy=self.broker.as_ref().is_some_and(|b|b.hot_busy())||self.revoke_ticket.is_some();
        json!({"busy":busy,"events":events.len(),"eventKinds":events.iter().take(128).map(evt_name).collect::<Vec<_>>(),
            "starts":count(|e|matches!(e,l::Event::Bind{..})),"archived":count(|e|matches!(e,l::Event::Archived{..})),
            "stops":count(|e|matches!(e,l::Event::StopRequested{..})),"revoked":self.revoked,
            "historyVerified":verified,"recoveryOnly":verified,"recoveryState":recovery.map(|r|format!("{r:?}"))})
    }
    // Native controller path. In externally attested mode this cannot be
    // used for renderer methods to bypass the current-owner recheck.
    pub(crate) fn action(&mut self,action:&str,p:&Value)->Result<(Value,bool)>{
        if self.attestation.is_some()&&!Self::controller_action(action){return fail()}
        self.handle_inner(action,p)
    }
    pub(crate) fn handle(&mut self,action:&str,p:&Value)->Result<(Value,bool)>{self.action(action,p)}
    fn controller_action(action:&str)->bool{matches!(action,
        "controllerOpen"|"controllerStart"|"controllerStop"|"controllerStatus"|"controllerRevoke"|"controllerSummary"|"controllerExit")}
    /// True externally observed owner/scope only; never supplied by the
    /// renderer as part of JSON. The native caller may deliver the returned
    /// exact old-owner revoke packet to the existing fixed mailbox.
    pub(crate) fn observe_current_attestation(&mut self,current:Option<NativeAttestation>)->Result<Option<Value>>{
        let Some(expected)=self.attestation else{return fail()};
        if current==Some(expected)||self.revoked{return Ok(None)}
        if self.broker.is_none(){self.revoked=true;return Ok(None)}
        self.controller_revoke(&json!({})).map(Some)
    }
    pub(crate) fn take_pending_revoke(&mut self)->Option<Value>{self.pending_revoke.take()}
    /// Renderer only sees these five fixed methods. A missing/change in the
    /// native observation denies new claims or prelaunch ack, but exact
    /// historical run/terminal/archive/complete callbacks can drain.
    /// Caller independently attests the actual originating renderer/module.
    pub(crate) fn renderer_action(&mut self,action:&str,p:&Value,current:Option<NativeAttestation>)->Result<Value>{
        if self.attestation.is_none()||!matches!(action,"approve"|"claimStart"|"claimStop"|"record"|"complete"){return fail()}
        let prelaunch=match action{
            "approve"|"claimStart"|"claimStop"=>true,
            "record"=>p["receipt"]["state"]=="committed"&&tok(&p["requestId"]).ok().and_then(|id|self.entries.get(&id)).is_some_and(|e|e.kind==Kind::Start),
            _=>false
        };
        if current!=self.attestation{
            if let Some(packet)=self.observe_current_attestation(current)?{self.pending_revoke=Some(packet)}
            if prelaunch{return fail()}
        }
        if prelaunch&&self.revoked{return fail()}
        self.handle_inner(action,p).map(|(value,_)|value)
    }
    fn handle_inner(&mut self,action:&str,p:&Value)->Result<(Value,bool)>{
        let value=match action{
            "controllerOpen"=>{exact(p,&[])?;if self.open.is_some()||self.revoked{return fail()}let t=fresh()?;self.open=Some(t);json!({"kind":"open","ticket":th(t)})}
            "approve"=>self.approve(p)?,"controllerStart"=>self.controller_start(p)?,"controllerStop"=>self.controller_stop(p)?,
            "claimStart"=>self.claim_start(p)?,"claimStop"=>self.claim_stop(p)?,"record"=>self.record(p)?,"complete"=>self.complete(p)?,
            "controllerStatus"=>{
                let r=self.status_receipt(p)?;
                self.output(r)?
            }
            "controllerRevoke"=>self.controller_revoke(p)?,
            "controllerSummary"=>{exact(p,&[])?;self.summary(false,None,self.br()?.journal().events())}
            "controllerExit"=>{
                exact(p,&[])?;if self.br()?.hot_busy()||self.revoke_ticket.is_some(){return fail()}
                let o=self.obs()?;let events=self.br()?.journal().events().to_vec();let id=self.br()?.journal().id();
                let old=self.broker.take().ok_or_else(reject)?;drop(old);
                let recovered=self.manager.reopen_scope(id)?;
                if recovered.scope()!=&o.scope||recovered.events()!=events||!recovered.is_recovery_only(){return fail()}
                let summary=self.summary(true,Some(recovered.recovery_state()),&events);
                return Ok((summary,true))
            }
            _=>return fail(),
        };Ok((value,false))
    }
    pub(crate) fn after_flush(&mut self)->Result<()>{self.after_delivery()}
    pub(crate) fn after_delivery(&mut self)->Result<()>{
        let tokens=std::mem::take(&mut self.release_after_flush);
        for token in tokens{b(self.bm()?.callback_retired_local(token))?;}Ok(())
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    fn native()->NativeAttestation{NativeAttestation{peer:[1;32],owner:[2;32],durable_owner:[6;32],epoch:7,revision:11}}
    fn open()->(tempfile::TempDir,ProductActor,NativeAttestation,String,String){open_steps(json!(["dc-system"]))}
    fn open_steps(steps:Value)->(tempfile::TempDir,ProductActor,NativeAttestation,String,String){
        let a=native();let profile=tempfile::tempdir().unwrap();let mut f=ProductActor::new_product(a,profile.path()).unwrap();
        let sess=th(f.session());let(p,_)=f.action("controllerOpen",&json!({})).unwrap();let ticket=p["ticket"].clone();
        let args=json!({"session":sess,"ticket":ticket,"recipe":"11".repeat(32),"binding":"22".repeat(32),"ownerHint":"33".repeat(32),"steps":steps,"loops":1});
        assert!(f.action("approve",&args).is_err(),"controller cannot bypass renderer method route");
        assert!(f.renderer_action("controllerStart",&json!({}),Some(a)).is_err());
        let auth=f.renderer_action("approve",&args,Some(a)).unwrap();
        let lease=auth["leaseToken"].as_str().unwrap().to_owned();let selection=auth["selectionToken"].as_str().unwrap().to_owned();
        assert_eq!(f.obs().unwrap().scope.owner,a.owner);assert_eq!(f.obs().unwrap().scope.peer,a.peer);
        assert_eq!(f.obs().unwrap().scope.epoch,a.epoch);assert_eq!(f.obs().unwrap().revision,a.revision);
        let selected=json!({"selectionToken":selection,"steps":steps,"loopCount":1,"canStart":true,"blocker":"none","stopCapability":"owned-run-only"});
        f.renderer_action("complete",&json!({"session":sess,"ticket":ticket,"ok":true,"value":selected}),Some(a)).unwrap();
        (profile,f,a,lease,selection)
    }
    fn receipt(state:&str,run:Option<&str>,rows:Option<u64>,points:Option<u64>,shutdown:&str,archive:&str,stop:bool,outcome:Option<&str>)->Value{
        json!({"state":state,"runToken":run,"rows":rows,"points":points,"outcome":outcome,"shutdown":shutdown,"archive":archive,"stopPending":false,"stopRequested":stop})
    }
    #[test]fn external_mismatch_precommit_revokes_and_denies_aba(){
        let(_profile,mut f,a,lease,selection)=open();
        let id="01".repeat(16);let(d,_)=f.action("controllerStart",&json!({"requestId":id,"selectionToken":selection})).unwrap();
        let ticket=d["packet"]["ticket"].clone();let sess=th(f.session());
        let claim=json!({"session":sess,"ticket":ticket,"leaseToken":lease,"requestId":id,"selectionToken":selection,"recipe":"11".repeat(32),"binding":"22".repeat(32)});
        let mut changed=a;changed.owner=[7;32];
        assert!(f.renderer_action("claimStart",&claim,Some(changed)).is_err());
        let revoke=f.take_pending_revoke().unwrap();assert_eq!(revoke["kind"],"revoke");
        assert!(f.renderer_action("claimStart",&claim,Some(a)).is_err());
        assert!(f.action("controllerStatus",&json!({"startRequestId":id})).is_err());
        f.renderer_action("record",&json!({"session":sess,"ticket":ticket,"leaseToken":lease,"requestId":id,"receipt":receipt("rejected",None,None,None,"not-applicable","not-applicable",false,None),"runFingerprint":null,"archiveFingerprint":null}),Some(changed)).unwrap();
        f.after_delivery().unwrap();
        f.renderer_action("complete",&json!({"session":sess,"ticket":ticket,"ok":true,"value":receipt("rejected",None,None,None,"not-applicable","not-applicable",false,None)}),Some(changed)).unwrap();f.after_delivery().unwrap();
        f.renderer_action("complete",&json!({"session":sess,"ticket":revoke["ticket"],"ok":true,"value":{"idle":true}}),Some(changed)).unwrap();f.after_delivery().unwrap();
        let(s,_)=f.action("controllerSummary",&json!({})).unwrap();assert_eq!(s["starts"],0);assert_eq!(s["busy"],false);
    }
    #[test]fn external_mismatch_after_commit_allows_exact_positive_no_launch_proof(){
        let(_profile,mut f,a,lease,selection)=open();let id="01".repeat(16);let sess=th(f.session());
        let(d,_)=f.action("controllerStart",&json!({"requestId":id,"selectionToken":selection})).unwrap();let ticket=d["packet"]["ticket"].clone();
        let claim=json!({"session":sess,"ticket":ticket,"leaseToken":lease,"requestId":id,"selectionToken":selection,"recipe":"11".repeat(32),"binding":"22".repeat(32)});
        let permit=f.renderer_action("claimStart",&claim,Some(a)).unwrap();let run=permit["runToken"].as_str().unwrap();
        let mut changed=a;changed.revision+=1;
        let committed=receipt("committed",Some(run),None,Some(90),"pending","not-applicable",false,None);
        assert!(f.renderer_action("record",&json!({"session":sess,"ticket":ticket,"leaseToken":lease,"requestId":id,"receipt":committed,"runFingerprint":null,"archiveFingerprint":null}),Some(changed)).is_err());
        let revoke=f.take_pending_revoke().unwrap();
        let rejected=receipt("rejected",None,None,None,"not-applicable","not-applicable",false,None);
        f.renderer_action("record",&json!({"session":sess,"ticket":ticket,"leaseToken":lease,"requestId":id,"receipt":rejected,"runFingerprint":null,"archiveFingerprint":null}),Some(changed)).unwrap();f.after_delivery().unwrap();
        f.renderer_action("complete",&json!({"session":sess,"ticket":ticket,"ok":true,"value":rejected}),Some(changed)).unwrap();f.after_delivery().unwrap();
        f.renderer_action("complete",&json!({"session":sess,"ticket":revoke["ticket"],"ok":true,"value":{"idle":true}}),Some(changed)).unwrap();f.after_delivery().unwrap();
        let(s,exit)=f.action("controllerExit",&json!({})).unwrap();assert!(exit);assert_eq!(s["starts"],0);assert_eq!(s["busy"],false);assert_eq!(s["historyVerified"],true);
        assert_eq!(s["eventKinds"],json!(["reserve","claim","revoke","no-launch"]));
    }
    fn bound(f:&mut ProductActor,a:NativeAttestation,lease:&str,selection:&str)->(String,Value,String){
        let id="01".repeat(16);let sess=th(f.session());
        let(d,_)=f.action("controllerStart",&json!({"requestId":id,"selectionToken":selection})).unwrap();let ticket=d["packet"]["ticket"].clone();
        let claim=json!({"session":sess,"ticket":ticket,"leaseToken":lease,"requestId":id,"selectionToken":selection,"recipe":"11".repeat(32),"binding":"22".repeat(32)});
        let permit=f.renderer_action("claimStart",&claim,Some(a)).unwrap();let run=permit["runToken"].as_str().unwrap().to_owned();
        f.renderer_action("record",&json!({"session":sess,"ticket":ticket,"leaseToken":lease,"requestId":id,"receipt":receipt("committed",Some(&run),None,Some(90),"pending","not-applicable",false,None),"runFingerprint":null,"archiveFingerprint":null}),Some(a)).unwrap();
        (id,ticket,run)
    }
    fn record_bound(f:&mut ProductActor,a:NativeAttestation,lease:&str,id:&str,ticket:&Value,run:&str)->Result<Value>{
        f.renderer_action("record",&json!({"session":th(f.session()),"ticket":ticket,"leaseToken":lease,"requestId":id,"receipt":receipt("running",Some(run),Some(0),Some(90),"pending","pending",false,None),"runFingerprint":"55".repeat(32),"archiveFingerprint":null}),Some(a))
    }
    #[test]fn exact_bound_progress_updates_both_lookups_without_journal_write(){
        let(_profile,mut f,a,lease,selection)=open();
        let(id,ticket,run)=bound(&mut f,a,&lease,&selection);
        let by_id=json!({"startRequestId":id});let by_run=json!({"runToken":run});
        assert!(f.progress_target(&by_id).unwrap().is_none());
        record_bound(&mut f,a,&lease,&id,&ticket,&run).unwrap();
        assert_eq!(f.progress_target(&by_id).unwrap(),Some((id.clone(),run.clone())));
        assert_eq!(f.progress_target(&by_run).unwrap(),Some((id.clone(),run.clone())));
        let journal=f.br().unwrap().journal().events().to_vec();
        for rows in [1,7,42,89]{
            let r=receipt("running",Some(&run),Some(rows),Some(90),"pending","pending",false,None);
            f.observe_progress(&id,&run,&r,Some(a)).unwrap();
            assert_eq!(f.action("controllerStatus",&by_id).unwrap().0["rows"],rows);
            assert_eq!(f.action("controllerStatus",&by_run).unwrap().0["rows"],rows);
        }
        let stale=receipt("running",Some(&run),Some(2),Some(90),"pending","pending",false,None);
        f.observe_progress(&id,&run,&stale,Some(a)).unwrap();
        assert_eq!(f.action("controllerStatus",&by_id).unwrap().0["rows"],89);
        assert_eq!(f.br().unwrap().journal().events(),journal);
    }
    #[test]fn progress_rejects_foreign_or_bad_counts_and_does_not_fake_terminal_or_stop(){
        let(_profile,mut f,a,lease,selection)=open();
        let(id,ticket,run)=bound(&mut f,a,&lease,&selection);record_bound(&mut f,a,&lease,&id,&ticket,&run).unwrap();
        let p=json!({"startRequestId":id});let journal=f.br().unwrap().journal().events().to_vec();
        let foreign="99".repeat(16);
        assert!(f.progress_target(&json!({"runToken":foreign})).is_err());
        let wrong=receipt("running",Some(&foreign),Some(4),Some(90),"pending","pending",false,None);
        assert!(f.observe_progress(&id,&run,&wrong,Some(a)).is_err());
        for (rows,points) in [(91,90),(5,89),(9_007_199_254_740_992,90)]{
            assert!(f.observe_progress(&id,&run,&receipt("running",Some(&run),Some(rows),Some(points),"pending","pending",false,None),Some(a)).is_err());
        }
        let mut extra=receipt("running",Some(&run),Some(3),Some(90),"pending","pending",false,None);extra["raw"]=json!([42]);
        assert!(f.observe_progress(&id,&run,&extra,Some(a)).is_err());
        let good=receipt("stopping",Some(&run),Some(3),Some(90),"pending","pending",true,None);
        let mut changed=a;changed.owner=[8;32];
        f.observe_progress(&id,&run,&good,None).unwrap();f.observe_progress(&id,&run,&good,Some(changed)).unwrap();
        assert_eq!(f.action("controllerStatus",&p).unwrap().0["rows"],0);
        f.observe_progress(&id,&run,&good,Some(a)).unwrap();
        let fake=receipt("terminal",Some(&run),Some(90),Some(90),"confirmed","archived",true,Some("completed"));
        f.observe_progress(&id,&run,&fake,Some(a)).unwrap();
        assert_eq!(f.action("controllerStatus",&p).unwrap().0,receipt("running",Some(&run),Some(3),Some(90),"pending","pending",false,None));
        assert_eq!(f.br().unwrap().journal().events(),journal);assert!(f.br().unwrap().hot_busy());
    }
    #[test]fn real_terminal_and_revoke_win_racing_observation(){
        let(_profile,mut f,a,lease,selection)=open();
        let(id,ticket,run)=bound(&mut f,a,&lease,&selection);record_bound(&mut f,a,&lease,&id,&ticket,&run).unwrap();
        let sample=receipt("running",Some(&run),Some(4),Some(90),"pending","pending",false,None);
        f.observe_progress(&id,&run,&sample,Some(a)).unwrap();
        let terminal=receipt("terminal",Some(&run),Some(5),Some(90),"commands-sent","pending",false,Some("completed"));
        let packet=json!({"session":th(f.session()),"ticket":ticket,"leaseToken":lease,"requestId":id,"receipt":terminal,"runFingerprint":"55".repeat(32),"archiveFingerprint":null});
        f.renderer_action("record",&packet,Some(a)).unwrap();f.after_delivery().unwrap();
        let p=json!({"runToken":run});
        assert!(f.progress_target(&p).unwrap().is_none());
        f.observe_progress(&id,&run,&receipt("running",Some(&run),Some(90),Some(90),"pending","pending",false,None),Some(a)).unwrap();
        assert_eq!(f.action("controllerStatus",&p).unwrap().0,terminal);
        let journal=f.br().unwrap().journal().events().to_vec();
        f.observe_current_attestation(None).unwrap();
        f.observe_progress(&id,&run,&sample,Some(a)).unwrap();
        assert!(f.progress_target(&p).is_err());
        assert!(f.action("controllerStatus",&p).is_err());
        assert_eq!(&f.br().unwrap().journal().events()[..journal.len()],journal);
    }
    #[test]fn uncertain_known_bound_preserves_exact_revoke_and_stop_ack(){
        let(_profile,mut f,a,lease,selection)=open();let(id,ticket,run)=bound(&mut f,a,&lease,&selection);record_bound(&mut f,a,&lease,&id,&ticket,&run).unwrap();
        let sess=th(f.session());
        let uncertain=receipt("uncertain",Some(&run),Some(0),Some(90),"unknown","pending",true,None);
        let packet=json!({"session":sess,"ticket":ticket,"leaseToken":lease,"requestId":id,"receipt":uncertain,"runFingerprint":"55".repeat(32),"archiveFingerprint":null});
        assert!(f.renderer_action("record",&packet,Some(a)).is_err());
        let revoke=f.take_pending_revoke().expect("exact revoke packet is not discarded");assert_eq!(revoke["kind"],"revoke");
        assert!(f.internal_stop.is_some_and(|s|s.ack));
        assert!(f.renderer_action("record",&packet,Some(a)).is_err());assert!(f.take_pending_revoke().is_none());
        assert!(f.br().unwrap().hot_busy());assert!(f.action("controllerStatus",&json!({"startRequestId":id})).is_err());
        let terminal=receipt("terminal",Some(&run),Some(5),Some(90),"commands-sent","pending",true,Some("stopped"));
        f.renderer_action("record",&json!({"session":sess,"ticket":ticket,"leaseToken":lease,"requestId":id,"receipt":terminal,"runFingerprint":"55".repeat(32),"archiveFingerprint":null}),Some(a)).unwrap();
        let archived=receipt("terminal",Some(&run),Some(5),Some(90),"commands-sent","archived",true,Some("stopped"));
        f.renderer_action("record",&json!({"session":sess,"ticket":ticket,"leaseToken":lease,"requestId":id,"receipt":archived,"runFingerprint":"55".repeat(32),"archiveFingerprint":"66".repeat(32)}),Some(a)).unwrap();f.after_delivery().unwrap();
        f.renderer_action("complete",&json!({"session":sess,"ticket":ticket,"ok":true,"value":archived}),Some(a)).unwrap();f.after_delivery().unwrap();
        f.renderer_action("complete",&json!({"session":sess,"ticket":revoke["ticket"],"ok":true,"value":{"idle":true}}),Some(a)).unwrap();f.after_delivery().unwrap();
        let(s,exit)=f.action("controllerExit",&json!({})).unwrap();assert!(exit);assert_eq!(s["stops"],1);assert_eq!(s["archived"],1);assert_eq!(s["busy"],false);
    }
    #[test]fn uncertain_unbound_never_invents_run_or_stop_ticket(){
        let(_profile,mut f,a,lease,selection)=open();let(id,ticket,run)=bound(&mut f,a,&lease,&selection);
        let uncertain=receipt("uncertain",Some(&run),None,Some(90),"unknown","pending",true,None);
        let packet=json!({"session":th(f.session()),"ticket":ticket,"leaseToken":lease,"requestId":id,"receipt":uncertain,"runFingerprint":"55".repeat(32),"archiveFingerprint":null});
        assert!(f.renderer_action("record",&packet,Some(a)).is_err());assert!(f.take_pending_revoke().is_some());assert!(f.internal_stop.is_none());
        let native=f.br().unwrap().ledger().local_receipt(tok(&json!(id)).unwrap()).unwrap();
        assert_eq!(native.stage,l::Stage::Committed);assert!(native.run.is_none());assert!(f.br().unwrap().hot_busy());
    }
    #[cfg(unix)]
    #[test]fn actual_durable_bind_fault_preserves_known_exact_owner_but_never_false_idle(){
        use std::io::Write;
        let(_profile,mut f,a,lease,selection)=open();let(id,ticket,run)=bound(&mut f,a,&lease,&selection);
        // Fault injection only in this test's own temporary journal; actual
        // extra byte defeats expected length, making append genuinely fail.
        let manager=_profile.path().join("paired-run-control-v1");
        let scope=std::fs::read_dir(manager).unwrap().filter_map(|e|e.ok()).find(|e|e.file_name().to_string_lossy().starts_with("scope-")).unwrap();
        let p=scope.path().join("paired-run-control-v1.log");
        let mut altered=std::fs::OpenOptions::new().append(true).open(p).unwrap();altered.write_all(&[0xaa]).unwrap();altered.sync_all().unwrap();drop(altered);
        assert!(record_bound(&mut f,a,&lease,&id,&ticket,&run).is_err());
        let revoke=f.take_pending_revoke().unwrap();assert_eq!(revoke["kind"],"revoke");
        assert!(f.internal_stop.is_some_and(|s|s.run==tok(&json!(run)).unwrap()&&!s.ack));
        assert_eq!(f.entries[&tok(&json!(id)).unwrap()].fingerprint,Some([0x55;32]));
        let uncertain=receipt("uncertain",Some(&run),Some(0),Some(90),"unknown","pending",true,None);
        let packet=json!({"session":th(f.session()),"ticket":ticket,"leaseToken":lease,"requestId":id,"receipt":uncertain,"runFingerprint":"55".repeat(32),"archiveFingerprint":null});
        assert!(f.renderer_action("record",&packet,Some(a)).is_err());assert!(f.take_pending_revoke().is_none());
        assert!(f.internal_stop.is_some_and(|s|!s.ack));assert!(f.br().unwrap().journal().is_sticky());assert!(f.br().unwrap().hot_busy());
        assert!(f.action("controllerExit",&json!({})).is_err());
    }

    #[test]fn cancel_before_approval_has_no_scope_and_reopens_profile(){
        let profile=tempfile::tempdir().unwrap();let a=NativeAttestation{peer:[1;32],owner:[2;32],durable_owner:[6;32],epoch:1,revision:1};
        let mut f=ProductActor::new_product(a,profile.path()).unwrap();let (opened,_)=f.action("controllerOpen",&json!({})).unwrap();
        f.renderer_action("complete",&json!({"session":th(f.session()),"ticket":opened["ticket"],"ok":false,"value":null}),Some(a)).unwrap();
        f.after_delivery().unwrap();assert!(!f.has_scope());drop(f);
        assert!(ProductActor::new_product(a,profile.path()).is_ok());
    }
    #[test]fn approved_but_local_preflight_invalidated_before_listener_retires_without_dispatch(){
        let profile=tempfile::tempdir().unwrap();let a=NativeAttestation{peer:[1;32],owner:[2;32],durable_owner:[6;32],epoch:1,revision:1};
        let mut f=ProductActor::new_product(a,profile.path()).unwrap();let (opened,_)=f.action("controllerOpen",&json!({})).unwrap();
        let session=th(f.session());let ticket=opened["ticket"].clone();
        let approved=f.renderer_action("approve",&json!({"session":session,"ticket":ticket,"recipe":"11".repeat(32),"binding":"22".repeat(32),"ownerHint":"33".repeat(32),"steps":["dc-system"],"loops":1}),Some(a)).unwrap();
        assert!(f.has_scope());assert!(approved["leaseToken"].is_string());f.after_delivery().unwrap();
        f.renderer_action("complete",&json!({"session":session,"ticket":ticket,"ok":false,"value":null}),Some(a)).unwrap();f.after_delivery().unwrap();
        let revoke=f.take_pending_revoke().expect("approval aborted exact revoke");
        f.renderer_action("complete",&json!({"session":session,"ticket":revoke["ticket"],"ok":true,"value":{"idle":true}}),Some(a)).unwrap();f.after_delivery().unwrap();
        let (summary,exit)=f.action("controllerExit",&json!({})).unwrap();assert!(exit);assert_eq!(summary["starts"],0);assert_eq!(summary["busy"],false);
        drop(f);assert!(ProductActor::new_product(a,profile.path()).is_ok());
    }
    #[test]fn process_reconstruction_does_not_erase_committed_unknown_or_resume(){
        let(profile,mut f,a,lease,selection)=open();let(_,_,_)=bound(&mut f,a,&lease,&selection);drop(f);
        assert!(ProductActor::new_product(a,profile.path()).is_err());
        let m=ProfileJournalManager::open_profile(profile.path()).unwrap();
        assert!(m.ensure_ready().is_err());assert_eq!(m.histories().unwrap().len(),1);
    }
    #[test]fn product_claim_v2_persists_exact_native_permit_without_remote_run_token(){
        let(profile,mut f,a,lease,selection)=open();let(id,_,run)=bound(&mut f,a,&lease,&selection);
        let(expected,_)=f.action("controllerStatus",&json!({"startRequestId":id})).unwrap();assert_eq!(expected["state"],"committed");assert!(expected["runToken"].is_null());
        assert!(f.action("controllerStatus",&json!({"runToken":run})).is_err());
        let(duplicate,_)=f.action("controllerStart",&json!({"requestId":id,"selectionToken":selection})).unwrap();assert!(duplicate["packet"].is_null());assert!(duplicate["receipt"]["runToken"].is_null());
        let reserved=tok(&json!(run)).unwrap();drop(f);
        let m=ProfileJournalManager::open_profile(profile.path()).unwrap();assert!(m.ensure_ready().is_err());let list=m.histories().unwrap();let h=m.reopen_scope(list[0].id).unwrap();
        assert_eq!(h.recovery_state(),super::super::journal::RecoveryState::CommittedUncertain);assert_eq!(h.recovery_run(),Some(reserved));assert!(!h.contains_run(reserved));
        assert_eq!(h.unbound_claim().unwrap().reserved_run,Some(reserved));assert_eq!(h.events().len(),2);
    }

    #[test]fn smu_time_system_approval_is_exact_typed_and_keeps_existing_receipt_ownership(){
        let(_profile,mut f,a,lease,selection)=open_steps(json!(["dc-system","smu-time-system"]));
        assert_eq!(f.selection.as_ref().unwrap().steps,vec![codec::RoutineStep::DcSystem,codec::RoutineStep::SmuTimeSystem]);
        assert!(f.action("controllerStart",&json!({"requestId":"01".repeat(16),"selectionToken":selection,"timeProgram":{}})).is_err());
        let(id,ticket,run)=bound(&mut f,a,&lease,&selection);let duplicate=f.action("controllerStart",&json!({"requestId":id,"selectionToken":selection})).unwrap().0;
        assert!(duplicate["packet"].is_null());assert!(duplicate["receipt"]["runToken"].is_null());
        assert!(f.action("controllerStop",&json!({"requestId":"02".repeat(16),"runToken":run})).is_err()); // not yet bound
        record_bound(&mut f,a,&lease,&id,&ticket,&run).unwrap();
        let p=json!({"runToken":run});let journal=f.br().unwrap().journal().events().to_vec();
        assert!(f.action("controllerStop",&json!({"requestId":"02".repeat(16),"runToken":"99".repeat(16)})).is_err());
        let wrong=receipt("running",Some(&run),Some(91),Some(90),"pending","pending",false,None);
        assert!(f.observe_progress(&id,&run,&wrong,Some(a)).is_err());
        let progress=receipt("running",Some(&run),Some(4),Some(90),"pending","pending",false,None);
        f.observe_progress(&id,&run,&progress,Some(a)).unwrap();assert_eq!(f.action("controllerStatus",&p).unwrap().0,progress);
        assert_eq!(f.br().unwrap().journal().events(),journal);
        let terminal=receipt("terminal",Some(&run),Some(90),Some(90),"commands-sent","pending",false,Some("completed"));
        let mut packet=json!({"session":th(f.session()),"ticket":ticket,"leaseToken":lease,"requestId":id,"receipt":terminal,"runFingerprint":"55".repeat(32),"archiveFingerprint":null});
        f.renderer_action("record",&packet,Some(a)).unwrap();f.after_delivery().unwrap();assert!(f.br().unwrap().hot_busy());
        let archived=receipt("terminal",Some(&run),Some(90),Some(90),"commands-sent","archived",false,Some("completed"));
        packet["receipt"]=archived.clone();packet["archiveFingerprint"]=json!("66".repeat(32));
        f.renderer_action("record",&packet,Some(a)).unwrap();f.after_delivery().unwrap();
        f.renderer_action("complete",&json!({"session":th(f.session()),"ticket":ticket,"ok":true,"value":archived}),Some(a)).unwrap();f.after_delivery().unwrap();
        let(s,exit)=f.action("controllerExit",&json!({})).unwrap();assert!(exit);assert_eq!(s["starts"],1);assert_eq!(s["archived"],1);assert_eq!(s["busy"],false);assert_eq!(s["historyVerified"],true);
    }
    #[test]fn smu_time_system_does_not_admit_other_time_or_untyped_parameters(){
        let profile=tempfile::tempdir().unwrap();let a=native();let mut f=ProductActor::new_product(a,profile.path()).unwrap();
        let(p,_)=f.action("controllerOpen",&json!({})).unwrap();let mut args=json!({"session":th(f.session()),"ticket":p["ticket"],"recipe":"11".repeat(32),"binding":"22".repeat(32),"ownerHint":"33".repeat(32),"steps":["smu-time-system"],"loops":1});
        assert_eq!(f.approval_shape(&args).unwrap().0,vec![codec::RoutineStep::SmuTimeSystem]);
        for bad in ["time","smu-time-point-by-point","smu-time-list","retention","stress","kult","pmu-time"]{args["steps"]=json!([bad]);assert!(f.approval_shape(&args).is_err());}
        args["steps"]=json!(["smu-time-system"]);args["timeProgram"]=json!({});assert!(f.approval_shape(&args).is_err());assert!(!f.has_scope());
    }

}
