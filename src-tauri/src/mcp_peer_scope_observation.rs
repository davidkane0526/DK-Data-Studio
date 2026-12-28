//! Bounded fresh owner observation. Never promotes a cached or unavailable
//! witness. The ordinary read-only policy retains its old caller budget;
//! selected-routine control accommodates actual synchronous rendering.
use std::{future::Future,time::Duration};
pub(super) const PRODUCT_SCOPE_WAIT:Duration=Duration::from_secs(2);
#[derive(Debug,PartialEq,Eq)]
pub(super) enum Fresh<T>{Observed(T),Missing,TimedOut}
pub(super) async fn observe<T,E>(f:impl Future<Output=Result<Option<T>,E>>,budget:Duration)->Fresh<T>{
    match tokio::time::timeout(budget,f).await{
        Ok(Ok(Some(witness)))=>Fresh::Observed(witness),
        Ok(_)=>Fresh::Missing,
        Err(_)=>Fresh::TimedOut
    }
}
pub(super) fn exact<T:Eq>(expected:T,observed:T,document_current:bool)->bool{
    document_current&&expected==observed
}
#[cfg(test)]
mod tests{
    use super::*;
    #[tokio::test]async fn actual_policy_requires_fresh_slow_exact_observation(){
        async fn render_busy()->Result<Option<(&'static str,u64)>,()>{
            tokio::time::sleep(Duration::from_millis(650)).await;Ok(Some(("original",7)))
        }
        assert_eq!(observe(render_busy(),Duration::from_millis(350)).await,Fresh::TimedOut);
        let row=observe(render_busy(),PRODUCT_SCOPE_WAIT).await;
        assert_eq!(row,Fresh::Observed(("original",7)));
        let Fresh::Observed(witness)=row else{unreachable!()};
        assert!(exact(("original",7),witness,true));
        assert!(!exact(("different",7),witness,true));
        assert!(!exact(("original",8),witness,true));
        assert!(!exact(("original",7),witness,false));
    }
    #[tokio::test]async fn missing_or_actual_different_owner_never_gets_grace_or_caching(){
        let row=observe(async{Ok::<_,()>(Some(("new-tab",8)))},PRODUCT_SCOPE_WAIT).await;
        let Fresh::Observed(witness)=row else{unreachable!()};
        assert!(!exact(("original",7),witness,true));
        assert_eq!(observe(async{Ok::<Option<u64>,()>(None)},PRODUCT_SCOPE_WAIT).await,Fresh::Missing);
        assert_eq!(observe(async{Err::<Option<u64>,()>(())},PRODUCT_SCOPE_WAIT).await,Fresh::Missing);
        // A missing fresh witness after a previously valid one stays missing.
        assert_eq!(observe(std::future::pending::<Result<Option<u64>,()>>(),Duration::from_millis(10)).await,Fresh::TimedOut);
    }
}
