//! A paired measurement receiver needs an idle heartbeat, not an extra
//! competing WebView2 owner read while a real scoped MCP call is in flight.
//! Other requests are not serialized by this tracker; a stop is never made
//! to wait behind a heartbeat. Authentication/current-owner checks still
//! run inside each real transport request.
use std::future::Future;
use tokio::sync::watch;

#[derive(Clone)]
pub(super) struct Activity(watch::Sender<usize>);
pub(super) struct Receipt(watch::Sender<usize>);
impl Activity{
    pub fn new()->(Self,watch::Receiver<usize>){
        let (tx,rx)=watch::channel(0);(Self(tx),rx)
    }
    pub fn begin(&self)->Receipt{
        self.0.send_modify(|n|*n=n.checked_add(1).expect("bounded local HTTP activity"));
        Receipt(self.0.clone())
    }
}
impl Drop for Receipt{fn drop(&mut self){self.0.send_modify(|n|*n=n.saturating_sub(1));}}

/// None means a real request owns this traffic opportunity. Never infer that
/// the remote owner is current from None. The real request retains its own
/// exact fresh authorization and bounded TLS deadline. A real caller also
/// cancels any competing idle ping already started; canceling a pure ping
/// doesn't cancel or grant an owned measurement.
pub(super) async fn idle_ping<T>(activity:&mut watch::Receiver<usize>,ping:impl Future<Output=T>)->Option<T>{
    if *activity.borrow_and_update()!=0{return None}
    tokio::select!{biased;_=activity.changed()=>None,out=ping=>Some(out)}
}

#[cfg(test)]
mod tests{
    use super::*;
    use std::{sync::{Arc,atomic::{AtomicUsize,Ordering}},time::Duration};
    #[tokio::test]async fn no_ping_when_real_call_is_active_and_guards_overlap(){
        let (activity,mut watch)=Activity::new();let first=activity.begin();let second=activity.begin();
        let attempts=Arc::new(AtomicUsize::new(0));let count=attempts.clone();
        assert!(idle_ping(&mut watch,async{count.fetch_add(1,Ordering::SeqCst);true}).await.is_none());
        drop(first);assert!(idle_ping(&mut watch,async{panic!("one real request still active");}).await.is_none());
        drop(second);assert_eq!(idle_ping(&mut watch,async{true}).await,Some(true));assert_eq!(attempts.load(Ordering::SeqCst),0);
    }
    #[tokio::test]async fn newly_arrived_real_request_preempts_ping_without_waiting(){
        let (activity,mut watch)=Activity::new();let (sent,ready)=tokio::sync::oneshot::channel();
        let ping=tokio::spawn(async move{
            idle_ping(&mut watch,async{let _=sent.send(());std::future::pending::<bool>().await}).await
        });
        ready.await.unwrap();let guard=activity.begin();
        assert_eq!(tokio::time::timeout(Duration::from_millis(100),ping).await.unwrap().unwrap(),None);
        drop(guard);
    }
    #[tokio::test]async fn completed_idle_ping_retains_actual_success_or_failure(){
        let (_activity,mut watch)=Activity::new();
        assert_eq!(idle_ping(&mut watch,async{false}).await,Some(false));
        assert_eq!(idle_ping(&mut watch,async{true}).await,Some(true));
    }
}
