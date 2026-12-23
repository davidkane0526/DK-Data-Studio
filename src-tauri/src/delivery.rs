use hyper::http::{header, Response, StatusCode};
use std::future::Future;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TransportFailure {
    Denied,
    Busy,
    Revoked,
}
impl TransportFailure {
    pub fn response(self) -> Response<&'static str> {
        let mut builder = Response::builder().header(header::CACHE_CONTROL, "no-store");
        let code = match self {
            Self::Denied => StatusCode::FORBIDDEN,
            Self::Revoked => StatusCode::GONE,
            Self::Busy => {
                builder = builder.header(header::RETRY_AFTER, "1");
                StatusCode::SERVICE_UNAVAILABLE
            }
        };
        builder
            .status(code)
            .body("")
            .expect("static transport response")
    }
}

pub(crate) async fn complete_if_live<T>(
    provider: impl Future<Output = T>,
    revalidate: impl Future<Output = Result<(), TransportFailure>>,
) -> Result<T, TransportFailure> {
    let value = provider.await;
    revalidate.await?;
    Ok(value)
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        cell::Cell,
        task::{Context, Poll, Waker},
    };
    fn once<F: Future>(f: F) -> F::Output {
        let mut f = std::pin::pin!(f);
        match f.as_mut().poll(&mut Context::from_waker(Waker::noop())) {
            Poll::Ready(value) => value,
            Poll::Pending => panic!("immediate fixture unexpectedly pending"),
        }
    }
    #[test]
    fn asynchronous_provider_is_revalidated_after_it_resumes() {
        let polls = Cell::new(0);
        let live = Cell::new(true);
        let mut task = std::pin::pin!(complete_if_live(
            std::future::poll_fn(|_| {
                let n = polls.get();
                polls.set(n + 1);
                if n == 0 {
                    Poll::Pending
                } else {
                    Poll::Ready("private project value")
                }
            }),
            async { live.get().then_some(()).ok_or(TransportFailure::Revoked) }
        ));
        let waker = Waker::noop();
        let mut cx = Context::from_waker(waker);
        assert!(task.as_mut().poll(&mut cx).is_pending());
        live.set(false);
        assert_eq!(
            task.as_mut().poll(&mut cx),
            Poll::Ready(Err(TransportFailure::Revoked))
        );
    }
    #[test]
    fn revoked_during_provider_drops_response_and_retry_is_explicit() {
        let revoked = Cell::new(false);
        let output = once(complete_if_live(
            async {
                revoked.set(true);
                vec![42]
            },
            async {
                if revoked.get() {
                    Err(TransportFailure::Revoked)
                } else {
                    Ok(())
                }
            },
        ));
        assert_eq!(output, Err(TransportFailure::Revoked));
        let busy = TransportFailure::Busy.response();
        assert_eq!(busy.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(busy.headers()[header::RETRY_AFTER], "1");
        assert_eq!(busy.headers()[header::CACHE_CONTROL], "no-store");
        assert!(busy.body().is_empty());
    }
}
