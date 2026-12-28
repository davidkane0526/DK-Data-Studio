use std::{collections::VecDeque,time::{Duration,Instant}};
use serde_json::Value;
// Observations are opportunistic reads, not controller requests. At most
// one outstanding ticket per scope; no additional synchronous RPC wait.
#[derive(Clone)]
pub(super) struct ProgressRead{pub(super) ticket:String,pub(super) lease:String,pub(super) start:String,pub(super) run:String}
#[derive(Default)]
pub(super) struct ProgressPoll{pub(super) pending:Option<ProgressRead>,last:Option<Instant>}
impl ProgressPoll{
    pub(super) fn due(&self,now:Instant)->bool{self.pending.is_none()&&self.last.is_none_or(|prior|now.duration_since(prior)>=Duration::from_secs(1))}
    pub(super) fn issue(&mut self,read:ProgressRead,now:Instant){self.pending=Some(read);self.last=Some(now)}
    pub(super) fn take(&mut self,ticket:&str)->Option<ProgressRead>{
        if self.pending.as_ref().is_some_and(|p|p.ticket==ticket){self.pending.take()}else{None}
    }
    // Stop/revoke outrank an observation that has not crossed the mailbox.
    // Never cancel an already sent ticket (its exact completion may arrive).
    pub(super) fn remove_unsent(&mut self,queue:&mut VecDeque<Value>){
        if let Some(read)=self.pending.as_ref(){
            let before=queue.len();queue.retain(|packet|packet["ticket"]!=read.ticket);
            if queue.len()!=before{self.pending=None}
        }
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    fn read(id:&str)->ProgressRead{ProgressRead{ticket:id.into(),lease:"lease".into(),start:"start".into(),run:"run".into()}}
    #[test]fn one_in_flight_even_during_many_slow_renderer_polls(){
        let now=Instant::now();let mut p=ProgressPoll::default();
        assert!(p.due(now));p.issue(read("1"),now);
        for ms in 0..20000{assert!(!p.due(now+Duration::from_millis(ms)))}
        assert!(p.take("foreign").is_none());assert!(!p.due(now+Duration::from_secs(30)));
        assert_eq!(p.take("1").unwrap().ticket,"1");assert!(p.due(now+Duration::from_secs(30)));
    }
    #[test]fn priority_operations_remove_only_unsent_observations(){
        use serde_json::json;
        let now=Instant::now();let mut poll=ProgressPoll::default();poll.issue(read("1"),now);
        let mut q=VecDeque::from([json!({"ticket":"other"}),json!({"ticket":"1","kind":"status"})]);
        poll.remove_unsent(&mut q);assert_eq!(q,VecDeque::from([json!({"ticket":"other"})]));assert!(poll.pending.is_none());
        poll.issue(read("2"),now+Duration::from_secs(1));poll.remove_unsent(&mut q);
        assert!(poll.pending.is_some(),"in-flight ticket must receive its original completion");
        assert!(poll.take("2").is_some());
    }
    #[test]fn exact_read_ack_and_cooldown_bound_mailbox_work(){
        let now=Instant::now();let mut p=ProgressPoll::default();p.issue(read("1"),now);
        assert!(p.take("1").is_some());assert!(!p.due(now+Duration::from_millis(999)));
        assert!(p.due(now+Duration::from_secs(1)));p.issue(read("2"),now+Duration::from_secs(1));
        assert!(p.take("1").is_none());assert!(p.take("2").is_some());
        assert!(!p.due(now+Duration::from_millis(1999)));assert!(p.due(now+Duration::from_secs(2)));
    }
}
