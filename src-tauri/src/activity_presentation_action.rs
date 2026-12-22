// Native-only action handshake for fixed Data Center presentation actions.
// The adapter supplies exact attested main mount/child focus and single-use
// native nonces. Neither observation JSON nor renderer coordinates grant access.
use crate::activity_observation::VerifiedSnapshot;
use serde_json::Value;
use std::{sync::Mutex, time::{Duration, Instant}};
use tokio::sync::oneshot;

const OBSERVED_TTL: Duration = Duration::from_secs(3);
const ACTION_TTL: Duration = Duration::from_millis(3600);
const ACTIVITY: &str = "data-center";
const OWNER: &str = "builtin.data-center";
const ACTION: &str = "data-center.selection.multi";
const ITEM: &str = "enable";
const DISABLE: &str = "disable";

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct Scope {
    // Opaque generation of the native-attested primary document, not a URL.
    pub main_document: String,
    // Monotonic main workspace mount generation, not just the project/tab ID.
    pub main_mount: u64,
    pub project: String,
    pub tab: String,
    // A Ready dedicated native label is document-single-use (only first local navigation).
    pub child: String,
    pub activity: String,
    pub owner: String,
    pub focus_epoch: u64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct Target {
    pub action_id: &'static str,
    pub item_id: &'static str,
    pub control_ref: String,
}
#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) enum Delivery {
    Prepare { ticket: String, target: Target },
    Commit { ticket: String },
}

// One opaque witness of the main mount *before* asking the renderer for its
// read-only snapshot. Pair exactly this observer ticket with its native reply.
pub(super) struct ObservationStart {
    observer_ticket: String,
    scope: Scope,
}
impl ObservationStart {
    pub fn bind(scope: &Scope, observer_ticket: String) -> Option<Self> {
        (scope.valid() && nonce_valid(&observer_ticket)).then(|| Self {
            scope:scope.clone(),observer_ticket,
        })
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(super) struct ChildReport(pub bool);
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Cancelled {
    BeforeDispatch,
    OutcomeUnknown,
}
struct Observed {
    nonce: String,
    scope: Scope,
    target: Target,
    expires: Instant,
}
enum Phase {
    Waiting(oneshot::Sender<bool>),
    Taken(oneshot::Sender<bool>),
    Prepared,
    CommitReady(oneshot::Sender<ChildReport>),
    CommitTaken(oneshot::Sender<ChildReport>),
}
struct Active {
    nonce: String,
    scope: Scope,
    target: Target,
    expires: Instant,
    phase: Phase,
}
#[derive(Default)]
struct State {
    observation: Option<Observed>,
    active: Option<Active>,
}
#[derive(Default)]
pub(super) struct Broker(Mutex<State>);

/// Owns exactly one prepared native attempt. Dropping a cancelled or aborted
/// main IPC future revokes an unconsumed commit just as an explicit rejection.
pub(super) struct MainAttempt<'a> {
    broker: &'a Broker,
    scope: &'a Scope,
    ticket: &'a str,
    armed: bool,
}
impl<'a> MainAttempt<'a> {
    pub(super) fn new(broker:&'a Broker,scope:&'a Scope,ticket:&'a str)->Self {
        Self{broker,scope,ticket,armed:true}
    }
    pub(super) fn cancel(&mut self)->Option<Cancelled> {
        if !std::mem::replace(&mut self.armed,false){return None;}
        self.broker.cancel_active(self.scope,self.ticket)
    }
    pub(super) fn complete(&mut self){self.armed=false;}
}
impl Drop for MainAttempt<'_> {
    fn drop(&mut self){let _=self.cancel();}
}


fn nonce_valid(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn text_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 128 && !s.chars().any(char::is_control)
}
impl Scope {
    fn valid(&self) -> bool {
        nonce_valid(&self.main_document) && self.main_mount > 0 && text_id(&self.project) &&
            text_id(&self.tab) && text_id(&self.child) && self.activity == ACTIVITY && self.owner == OWNER
    }
}
impl State {
    fn retire(&mut self, scope: &Scope, now: Instant) {
        if self.observation.as_ref().is_some_and(|p| p.expires <= now || &p.scope != scope) {
            self.observation = None;
        }
        if self.active.as_ref().is_some_and(|p| p.expires <= now || &p.scope != scope) {
            self.active = None;
        }
    }
}
fn exact_target(start: &ObservationStart, proof: VerifiedSnapshot, now: Instant) -> Option<(Target, Instant)> {
    let (label, epoch, observed_at, observer_ticket, s) = proof.into_verified_parts();
    let scope=&start.scope;
    if observer_ticket!=start.observer_ticket { return None; }
    let expires = observed_at + OBSERVED_TTL;
    if observed_at > now || expires <= now { return None; }
    if label != scope.child || epoch != scope.focus_epoch ||
        s["schema"] != "dkds.ui.controls.v1" || s["frame"]["kind"] != "plugin-window" ||
        s["frame"]["activity"] != ACTIVITY {
        return None;
    }
    let mut matching = s["nodes"].as_array()?.iter().filter(|n| n["semantic"]["staticControl"] == ACTION);
    let row = matching.next()?;
    if matching.next().is_some() || row["role"] != "button" || row["visibility"] != "visible" ||
        row["state"]["disabled"] != Value::Bool(false) || !row["point"].is_object() || !row["bounds"].is_object() {
        return None;
    }
    let control_ref = row["ref"].as_str()?.to_owned();
    Some((Target { action_id: ACTION, item_id: ITEM, control_ref }, expires))
}

impl Broker {
    // Call on document/focus loss or app close. Drops both waiters, never replies
    // with a success. There is no renderer-facing method that calls this.
    pub fn invalidate(&self) {
        if let Ok(mut state) = self.0.lock() { *state = State::default(); }
    }

    // Called only after the actual observer and a *fresh* checked primary and
    // child scope. The returned nonce belongs to private app routing if used.
    // It must not be emitted in the public snapshot/tool result.
    pub fn note_observed(&self, start: ObservationStart, scope: &Scope, nonce: String, proof: VerifiedSnapshot, now: Instant) -> bool {
        if !scope.valid() || start.scope!=*scope || !nonce_valid(&nonce) || start.observer_ticket==nonce { return false; }
        let Some((target, expires)) = exact_target(&start, proof, now) else { return false; };
        let Ok(mut state) = self.0.lock() else { return false; };
        state.retire(scope, now);
        if state.active.is_some() { return false; }
        state.observation = Some(Observed { nonce, scope: scope.clone(), target, expires });
        true
    }

    // Main-only trusted dispatcher: consumes the prior observation before
    // queuing a separate action nonce. No node coordinate or generic callback.
    pub fn prepare(&self, scope: &Scope, witnessed: &str, action_nonce: String,
        action_id: &str, item_id: &str, control_ref: &str, now: Instant)
        -> Option<oneshot::Receiver<bool>> {
        let item_id = match item_id {
            ITEM => ITEM, DISABLE => DISABLE, _ => return None,
        };
        if !scope.valid() || !nonce_valid(witnessed) || !nonce_valid(&action_nonce) ||
            witnessed == action_nonce || action_id != ACTION {
            return None;
        }
        let mut state = self.0.lock().ok()?;
        state.retire(scope, now);
        if state.active.is_some() || !state.observation.as_ref().is_some_and(|o|
            o.nonce == witnessed && o.target.control_ref == control_ref) {
            return None;
        }
        let mut observed = state.observation.take()?;
        // The observed button advertises only the two fixed idempotent modes.
        // Bind the chosen item once at native prepare; no child may replace it.
        observed.target.item_id = item_id;
        let (send, receive) = oneshot::channel();
        state.active = Some(Active { nonce: action_nonce, scope: observed.scope, target: observed.target,
            expires: now + ACTION_TTL, phase: Phase::Waiting(send) });
        Some(receive)
    }

    pub fn active_scope_for_child(&self, sender_label: &str, now: Instant) -> Option<Scope> {
        let slot=self.0.lock().ok()?;
        let active=slot.active.as_ref()?;
        (active.scope.child==sender_label && active.expires>now).then(||active.scope.clone())
    }

    // Dedicated, OS-focused native child only. An unrelated child must not be
    // able to retire someone else's operation just by polling.
    pub fn take(&self, scope: &Scope, sender_label: &str, now: Instant) -> Option<Delivery> {
        if !scope.valid() || scope.child != sender_label { return None; }
        let mut state = self.0.lock().ok()?;
        let active = state.active.as_mut().filter(|p| &p.scope == scope && p.expires > now)?;
        match active.phase {
            Phase::Waiting(_) => {
                let Phase::Waiting(send) = std::mem::replace(&mut active.phase, Phase::Prepared) else { return None; };
                active.phase = Phase::Taken(send);
                Some(Delivery::Prepare { ticket: active.nonce.clone(), target: active.target.clone() })
            }
            Phase::CommitReady(_) => {
                let Phase::CommitReady(send) = std::mem::replace(&mut active.phase, Phase::Prepared) else { return None; };
                active.phase = Phase::CommitTaken(send);
                Some(Delivery::Commit { ticket: active.nonce.clone() })
            }
            _ => None,
        }
    }

    pub fn accept_prepared(&self, scope: &Scope, sender_label: &str, ticket: &str, ready: bool, now: Instant) -> bool {
        if !scope.valid() || scope.child != sender_label { return false; }
        let Ok(mut state) = self.0.lock() else { return false; };
        let Some(active) = state.active.as_mut().filter(|p| &p.scope == scope && p.nonce == ticket && p.expires > now) else {return false;};
        if !matches!(active.phase, Phase::Taken(_)) { return false; }
        let Phase::Taken(send) = std::mem::replace(&mut active.phase, Phase::Prepared) else { return false; };
        if send.send(ready).is_err() || !ready { state.active = None; }
        true
    }

    // Main-only and freshly re-attested. Commit is released exactly once.
    pub fn commit(&self, scope: &Scope, ticket: &str, now: Instant) -> Option<oneshot::Receiver<ChildReport>> {
        if !scope.valid() { return None; }
        let mut state = self.0.lock().ok()?;
        state.retire(scope, now);
        let active = state.active.as_mut().filter(|p| p.nonce == ticket && matches!(p.phase, Phase::Prepared))?;
        let (send, receive) = oneshot::channel();
        active.phase = Phase::CommitReady(send);
        Some(receive)
    }

    // Main waiter cancellation/timeout: revoke immediately. A commit already
    // handed to a child is *not* claimed to be cancelled or successful.
    pub fn cancel_active(&self, scope: &Scope, ticket: &str) -> Option<Cancelled> {
        let mut state=self.0.lock().ok()?;
        if !state.active.as_ref().is_some_and(|p| &p.scope==scope && p.nonce==ticket){return None;}
        let active=state.active.take()?;
        Some(if matches!(active.phase,Phase::CommitTaken(_)) {Cancelled::OutcomeUnknown}
            else {Cancelled::BeforeDispatch})
    }

    // The action return is exactly one boolean; arbitrary values/data in a
    // renderer response are not part of this protocol. Lost receipts are unknown.
    pub fn finish(&self, scope: &Scope, sender_label: &str, ticket: &str, ok: bool, now: Instant) -> bool {
        if !scope.valid() || scope.child != sender_label { return false; }
        let Ok(mut state) = self.0.lock() else { return false; };
        if !state.active.as_ref().is_some_and(|p|
            &p.scope == scope && p.nonce == ticket && p.expires > now && matches!(p.phase, Phase::CommitTaken(_))) {
            return false;
        }
        let Some(Active { phase: Phase::CommitTaken(send), .. }) = state.active.take() else { return false; };
        let _ = send.send(ChildReport(ok));
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::activity_observation::{Broker as Reader, Ticket, Args};
    use serde_json::json;

    const OBSERVER: &str = "33333333333333333333333333333333";
    const GRANT: &str = "11111111111111111111111111111111";
    const RUN: &str = "22222222222222222222222222222222";
    fn scope() -> Scope {
        Scope { main_document: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".into(), main_mount: 1,
            project:"p".into(), tab:"t".into(),child:"dkds-top-test".into(),activity:ACTIVITY.into(),
            owner:OWNER.into(),focus_epoch:0 }
    }
    fn sample() -> Value {
        json!({"schema":"dkds.ui.controls.v1","frame":{"kind":"plugin-window","activity":ACTIVITY},
            "viewport":{"offsetLeft":0,"offsetTop":0,"width":500,"height":500,"layoutWidth":500,
                "layoutHeight":500,"scale":1,"devicePixelRatio":1,"scrollX":0,"scrollY":0},"nodes":[{"ref":"c5","role":"button","staticKey":ACTION,"state":{"disabled":false},
            "visibility":"visible","bounds":{"x":1,"y":2,"width":10,"height":10},"point":{"x":4,"y":5}}],
            "ancestors":[]})
    }
    fn proof(scope: &Scope, s: Value, now: Instant) -> VerifiedSnapshot {
        let reader = Reader::default();
        for _ in 0..scope.focus_epoch { reader.invalidate(); }
        let mut rx = reader.begin(scope.focus_epoch,scope.child.clone(),Ticket { id:OBSERVER.into(),
            args:Args{limit:Some(2),offset:None,semantic:None,include_offscreen:Some(true)} },now).unwrap();
        assert!(reader.take(&scope.child,now).is_some());
        assert!(reader.reply(&scope.child,OBSERVER,ACTIVITY,s,now));
        rx.try_recv().unwrap().unwrap()
    }
    fn observed(b: &Broker, scope: &Scope, now: Instant) {
        assert!(b.note_observed(ObservationStart::bind(scope,OBSERVER.into()).unwrap(),scope, GRANT.into(), proof(scope, sample(), now), now));
    }
    fn prepare(b: &Broker, scope: &Scope, now: Instant) -> oneshot::Receiver<bool> {
        b.prepare(scope,GRANT,RUN.into(),ACTION,ITEM,"c5",now).unwrap()
    }
    fn approved(b: &Broker, scope: &Scope, now: Instant) {
        let mut ack=prepare(b,scope,now);
        assert!(matches!(b.take(scope,&scope.child,now),Some(Delivery::Prepare { .. })));
        assert!(b.accept_prepared(scope,&scope.child,RUN,true,now));
        assert_eq!(ack.try_recv(),Ok(true));
    }

    #[test]
    fn one_observation_two_separate_nonce_phases_and_fixed_receipt() {
        let b=Broker::default(); let s=scope(); let now=Instant::now();
        assert!(b.prepare(&s,GRANT,RUN.into(),ACTION,ITEM,"c5",now).is_none());
        observed(&b,&s,now);
        assert!(b.prepare(&s,GRANT,GRANT.into(),ACTION,ITEM,"c5",now).is_none());
        for (action,item,control) in [(ACTION,ITEM,"c6"),(ACTION,"toggle","c5"),("window.close",ITEM,"c5")] {
            assert!(b.prepare(&s,GRANT,RUN.into(),action,item,control,now).is_none());
        }
        let mut ack=prepare(&b,&s,now);
        assert!(!b.accept_prepared(&s,&s.child,RUN,true,now)); // Cannot forge before taking.
        assert!(b.take(&s,"wrong-sibling",now).is_none());
        let mut sib=s.clone(); sib.child="other".into();
        assert!(b.take(&sib,"other",now).is_none());
        assert_eq!(b.take(&s,&s.child,now),Some(Delivery::Prepare { ticket:RUN.into(),
            target:Target{ action_id:ACTION,item_id:ITEM,control_ref:"c5".into() } }));
        assert!(b.take(&s,&s.child,now).is_none());
        assert!(b.commit(&s,RUN,now).is_none());
        assert!(!b.accept_prepared(&s,"wrong-sibling",RUN,true,now));
        assert!(b.accept_prepared(&s,&s.child,RUN,true,now));
        assert!(!b.accept_prepared(&s,&s.child,RUN,true,now));
        assert_eq!(ack.try_recv(),Ok(true));
        let mut result=b.commit(&s,RUN,now).unwrap();
        assert!(b.commit(&s,RUN,now).is_none());
        assert!(!b.finish(&s,&s.child,RUN,true,now)); // No commit taken yet.
        assert!(b.take(&s,"wrong-sibling",now).is_none());
        assert_eq!(b.take(&s,&s.child,now),Some(Delivery::Commit{ticket:RUN.into()}));
        assert!(b.take(&s,&s.child,now).is_none());
        assert!(!b.finish(&s,"wrong-sibling",RUN,true,now));
        assert!(b.finish(&s,&s.child,RUN,true,now));
        assert!(!b.finish(&s,&s.child,RUN,true,now));
        assert_eq!(result.try_recv(),Ok(ChildReport(true)));
        assert!(b.commit(&s,RUN,now).is_none());
        assert!(b.prepare(&s,GRANT,RUN.into(),ACTION,ITEM,"c5",now).is_none());
    }

    #[test]
    fn disable_is_fixed_and_bound_to_the_same_single_use_observation() {
        let b=Broker::default(); let s=scope(); let now=Instant::now();
        assert!(b.prepare(&s,GRANT,RUN.into(),ACTION,DISABLE,"c5",now).is_none());
        observed(&b,&s,now);
        for (action,item,control) in [(ACTION,DISABLE,"c6"),(ACTION,"toggle","c5"),("window.close",DISABLE,"c5")] {
            assert!(b.prepare(&s,GRANT,RUN.into(),action,item,control,now).is_none());
        }
        let mut ack=b.prepare(&s,GRANT,RUN.into(),ACTION,DISABLE,"c5",now).unwrap();
        assert!(b.prepare(&s,GRANT,"44444444444444444444444444444444".into(),ACTION,ITEM,"c5",now).is_none());
        assert!(b.take(&s,"wrong-sibling",now).is_none());
        assert_eq!(b.take(&s,&s.child,now),Some(Delivery::Prepare{ticket:RUN.into(),
            target:Target{action_id:ACTION,item_id:DISABLE,control_ref:"c5".into()}}));
        assert!(b.accept_prepared(&s,&s.child,RUN,true,now));
        assert_eq!(ack.try_recv(),Ok(true));
        let mut result=b.commit(&s,RUN,now).unwrap();
        assert_eq!(b.take(&s,&s.child,now),Some(Delivery::Commit{ticket:RUN.into()}));
        assert!(b.finish(&s,&s.child,RUN,true,now));
        assert_eq!(result.try_recv(),Ok(ChildReport(true)));
        assert!(b.prepare(&s,GRANT,RUN.into(),ACTION,ITEM,"c5",now).is_none());
        observed(&b,&s,now);
        assert!(b.prepare(&s,GRANT,RUN.into(),ACTION,DISABLE,"c5",now+OBSERVED_TTL).is_none());
        observed(&b,&s,now);
        let _pending=b.prepare(&s,GRANT,RUN.into(),ACTION,DISABLE,"c5",now).unwrap();
        let changed=Scope{main_mount:s.main_mount+1,..s.clone()};
        assert!(b.take(&changed,&s.child,now).is_none());
        assert!(b.commit(&changed,RUN,now).is_none());
        assert!(b.commit(&s,RUN,now).is_none());
    }

    #[test]
    fn either_expiry_boundary_scope_mount_or_navigation_blocks_transaction() {
        let now=Instant::now(); let s=scope();
        let b=Broker::default();
        assert!(!b.note_observed(ObservationStart::bind(&s,OBSERVER.into()).unwrap(),&s,GRANT.into(),proof(&s,sample(),now),now+OBSERVED_TTL));
        observed(&b,&s,now);
        assert!(b.prepare(&s,GRANT,RUN.into(),ACTION,ITEM,"c5",now+OBSERVED_TTL).is_none());
        observed(&b,&s,now);
        approved(&b,&s,now);
        assert!(b.commit(&s,RUN,now+ACTION_TTL).is_none());
        for i in 0..5 {
            let b=Broker::default();
            observed(&b,&s,now);
            approved(&b,&s,now);
            let mut changed=s.clone();
            match i {
                0 => changed.focus_epoch+=2, // Blur + focus.
                1 => changed.main_mount+=2, // A -> B -> A identical IDs.
                2 => changed.main_document="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb".into(),
                3 => changed.project="unrelated".into(),
                _ => changed.tab="unrelated".into(),
            }
            assert!(b.commit(&changed,RUN,now).is_none());
            assert!(b.commit(&s,RUN,now).is_none()); // No resurrection using old scope.
        }
    }

    #[test]
    fn invalidation_and_rejected_or_lost_ack_never_release_commit() {
        let b=Broker::default(); let s=scope(); let now=Instant::now();
        observed(&b,&s,now);
        let mut ack=prepare(&b,&s,now);
        b.take(&s,&s.child,now).unwrap();
        assert!(b.accept_prepared(&s,&s.child,RUN,false,now));
        assert_eq!(ack.try_recv(),Ok(false));
        assert!(b.commit(&s,RUN,now).is_none());
        observed(&b,&s,now);
        let ack=prepare(&b,&s,now);
        b.take(&s,&s.child,now).unwrap();
        drop(ack);
        assert!(b.accept_prepared(&s,&s.child,RUN,true,now));
        assert!(b.commit(&s,RUN,now).is_none());
        observed(&b,&s,now);
        approved(&b,&s,now);
        let mut result=b.commit(&s,RUN,now).unwrap();
        b.invalidate();
        assert!(b.take(&s,&s.child,now).is_none());
        assert!(result.try_recv().is_err());
        assert!(!b.finish(&s,&s.child,RUN,true,now));
    }

    #[test]
    fn original_observation_mount_and_native_ticket_are_required_at_reply() {
        let b=Broker::default(); let s=scope(); let now=Instant::now();
        let old=ObservationStart::bind(&s,OBSERVER.into()).unwrap();
        let new_scope=Scope{main_mount:s.main_mount+2,..s.clone()};
        // Same document, same native focus, same IDs after A→B→A; mount changed.
        assert!(!b.note_observed(old,&new_scope,GRANT.into(),proof(&s,sample(),now),now));
        let wrong_ticket=ObservationStart::bind(&s,"44444444444444444444444444444444".into()).unwrap();
        assert!(!b.note_observed(wrong_ticket,&s,GRANT.into(),proof(&s,sample(),now),now));
        assert!(b.prepare(&s,GRANT,RUN.into(),ACTION,ITEM,"c5",now).is_none());
    }

    #[test]
    fn main_waiter_cancel_retires_only_matching_token_and_distinguishes_taken_commit() {
        let b=Broker::default(); let s=scope(); let now=Instant::now();
        observed(&b,&s,now);
        let mut ack=prepare(&b,&s,now);
        assert_eq!(b.cancel_active(&s,"bogus"),None);
        assert_eq!(b.cancel_active(&s,RUN),Some(Cancelled::BeforeDispatch));
        assert!(ack.try_recv().is_err());
        assert!(b.take(&s,&s.child,now).is_none());
        assert!(b.commit(&s,RUN,now).is_none());
        observed(&b,&s,now);
        approved(&b,&s,now);
        let mut result=b.commit(&s,RUN,now).unwrap();
        assert!(matches!(b.take(&s,&s.child,now),Some(Delivery::Commit { .. })));
        assert_eq!(b.cancel_active(&s,RUN),Some(Cancelled::OutcomeUnknown));
        assert!(result.try_recv().is_err());
        assert!(!b.finish(&s,&s.child,RUN,true,now));
    }

    #[test]
    fn dropped_main_attempt_revokes_prepare_and_an_untaken_commit() {
        let b=Broker::default();let s=scope();let now=Instant::now();
        observed(&b,&s,now);
        let mut ack=prepare(&b,&s,now);
        let guard=MainAttempt::new(&b,&s,RUN);
        assert!(matches!(b.take(&s,&s.child,now),Some(Delivery::Prepare{..})));
        drop(guard);
        assert!(ack.try_recv().is_err());
        assert!(!b.accept_prepared(&s,&s.child,RUN,true,now));
        assert!(b.commit(&s,RUN,now).is_none());
        observed(&b,&s,now);
        approved(&b,&s,now);
        let guard=MainAttempt::new(&b,&s,RUN);
        let mut receipt=b.commit(&s,RUN,now).unwrap();
        drop(guard);
        assert!(receipt.try_recv().is_err());
        assert!(b.take(&s,&s.child,now).is_none());
    }

    #[test]
    fn enabled_visible_unique_verified_button_only_and_native_owner_binding() {
        let b=Broker::default(); let s=scope(); let now=Instant::now();
        for patch in [
            json!({"role":"textbox"}),json!({"state":{"disabled":true}}),json!({"state":{}}),
            json!({"visibility":"offscreen"}),json!({"point":null}),json!({"staticKey":"window.close"})
        ] {
            let mut candidate=sample();
            candidate["nodes"][0].as_object_mut().unwrap().extend(patch.as_object().unwrap().clone());
            assert!(!b.note_observed(ObservationStart::bind(&s,OBSERVER.into()).unwrap(),&s,GRANT.into(),proof(&s,candidate,now),now));
        }
        for t in [Scope{child:"other".into(),..s.clone()},Scope{focus_epoch:2,..s.clone()},
            Scope{owner:"other".into(),..s.clone()},Scope{main_mount:0,..s.clone()}] {
            assert!(!b.note_observed(ObservationStart::bind(&s,OBSERVER.into()).unwrap(),&t,GRANT.into(),proof(&s,sample(),now),now));
        }
    }
}
