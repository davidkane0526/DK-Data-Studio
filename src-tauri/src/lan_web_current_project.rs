// Draft private transport boundary. Service::start never installs this state.
// No renderer entry point, grant delivery, or desktop row exposure.
use super::{plain, reply, Pair, Reply};
use hyper::{body::Incoming, header, Method, Request, StatusCode};
use std::{
    future::Future,
    net::Ipv4Addr,
    pin::Pin,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;

const VIEW: &str = "x-dkds-project-view";
const VIEW_TTL: Duration = Duration::from_secs(2 * 60 * 60);
const MAX_SAFE: u64 = 9_007_199_254_740_991;
type PendingReply = Pin<Box<dyn Future<Output = Option<Vec<u8>>> + Send>>;
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Projection {
    Catalog,
    Rows {
        artifact_id: String,
        revision: u64,
        start: u64,
        limit: u8,
    },
}
type Read = Arc<dyn Fn(Projection) -> PendingReply + Send + Sync>;

struct Approval {
    view: [u8; 48],
    pair_session: String,
    expiry: Instant,
    read: Read,
}
impl Approval {
    fn matches(&self, pair_session: &str, supplied: &[u8], now: Instant) -> bool {
        now < self.expiry
            && self.pair_session == pair_session
            && supplied.len() == self.view.len()
            && bool::from(supplied.ct_eq(&self.view))
    }
}
#[derive(Default)]
pub(super) struct CurrentProject(Mutex<Option<Arc<Approval>>>);

fn decode(input: &str) -> Option<String> {
    fn hex(d: u8) -> Option<u8> {
        match d {
            b'0'..=b'9' => Some(d - b'0'),
            b'a'..=b'f' => Some(d - b'a' + 10),
            b'A'..=b'F' => Some(d - b'A' + 10),
            _ => None,
        }
    }
    let mut source = input.bytes();
    let mut out = Vec::new();
    while let Some(b) = source.next() {
        out.push(match b {
            b'%' => hex(source.next()?)? * 16 + hex(source.next()?)?,
            b'+' => return None, // only exact percent encoded IDs
            _ => b,
        });
        if out.len() > 160 {
            return None;
        }
    }
    let result = String::from_utf8(out).ok()?;
    (!result.is_empty() && !result.chars().any(char::is_control)).then_some(result)
}
fn whole(v: &str) -> Option<u64> {
    if v.is_empty() || !v.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    v.parse::<u64>().ok().filter(|n| *n <= MAX_SAFE)
}
pub(super) fn project_path(path: &str) -> bool {
    matches!(path, "/api/desktop-project" | "/api/desktop-project/rows")
}
fn projection(path: &str, query: Option<&str>) -> Option<Projection> {
    if path == "/api/desktop-project" && query.is_none() {
        return Some(Projection::Catalog);
    }
    let query = query.filter(|q| !q.is_empty() && q.len() <= 640)?;
    if path != "/api/desktop-project/rows" {
        return None;
    }
    let (mut id, mut revision, mut start, mut limit) = (None, None, None, None);
    for entry in query.split('&') {
        let (key, value) = entry.split_once('=')?;
        match key {
            "id" if id.is_none() => id = Some(decode(value)?),
            "revision" if revision.is_none() => revision = Some(whole(value)?),
            "start" if start.is_none() => start = Some(whole(value)?),
            "limit" if limit.is_none() => {
                limit = Some(whole(value).filter(|n| (1..=100).contains(n))? as u8)
            }
            _ => return None,
        }
    }
    Some(Projection::Rows {
        artifact_id: id?,
        revision: revision?,
        start: start?,
        limit: limit?,
    })
}

impl CurrentProject {
    // Native adapter must supply a confirmed specific existing pair session.
    // The independent view secret never equals the pair code or native grant.
    // No caller in this candidate (including tests) can arm a real project.
    pub(super) fn approve(&self, pair: &Mutex<Pair>, session: &str, read: Read) -> Option<String> {
        let pair = pair.lock().ok()?;
        if !pair.sessions.contains(session) {
            return None;
        }
        let mut bytes = [0u8; 24];
        getrandom::fill(&mut bytes).ok()?;
        let key: String = bytes.iter().map(|n| format!("{n:02x}")).collect();
        let view: [u8; 48] = key.as_bytes().try_into().ok()?;
        *self.0.lock().ok()? = Some(Arc::new(Approval {
            view,
            pair_session: session.into(),
            expiry: Instant::now().checked_add(VIEW_TTL)?,
            read,
        }));
        Some(key)
    }

    pub(super) fn revoke(&self) {
        if let Ok(mut slot) = self.0.lock() {
            *slot = None;
        }
    }

    pub(super) async fn handle(
        &self,
        req: &Request<Incoming>,
        pair: &Mutex<Pair>,
        open_access: bool,
        address: Ipv4Addr,
        session: Option<&str>,
    ) -> Reply {
        // Existing plain HTTP listener handles only loopback for private data.
        // Native LAN clients need an authenticated encrypted server first.
        let denied = || plain(StatusCode::FORBIDDEN, "");
        let Some(session) = session.filter(|_| !open_access && address.is_loopback()) else {
            return denied();
        };
        let mut grants = req.headers().get_all(VIEW).iter();
        let Some(view) = grants.next() else {
            return denied();
        };
        if grants.next().is_some()
            || req.headers().contains_key(header::TRANSFER_ENCODING)
            || req
                .headers()
                .get(header::CONTENT_LENGTH)
                .is_some_and(|l| l.as_bytes() != b"0")
        {
            return denied();
        }
        let approval_now = || {
            let pair = pair.lock().ok()?;
            if !pair.sessions.contains(session) {
                return None;
            }
            self.0
                .lock()
                .ok()?
                .as_ref()
                .filter(|a| a.matches(session, view.as_bytes(), Instant::now()))
                .cloned()
        };
        let Some(approval) = approval_now() else {
            return denied();
        };
        if *req.method() != Method::GET {
            return plain(StatusCode::METHOD_NOT_ALLOWED, "");
        }
        let Some(input) = projection(req.uri().path(), req.uri().query()) else {
            return plain(StatusCode::BAD_REQUEST, "");
        };
        let cap = match input {
            Projection::Catalog => 256 * 1024,
            Projection::Rows { .. } => 96 * 1024,
        };
        let bytes = tokio::time::timeout(Duration::from_secs(6), (approval.read)(input)).await;
        if !approval_now().is_some_and(|current| Arc::ptr_eq(&current, &approval)) {
            return denied();
        }
        let Ok(Some(bytes)) = bytes else {
            return plain(StatusCode::SERVICE_UNAVAILABLE, "");
        };
        if bytes.len() > cap {
            return plain(StatusCode::SERVICE_UNAVAILABLE, "");
        }
        reply(StatusCode::OK, "application/json", bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn binds_exact_read_shape_and_rejects_ambiguous_ranges() {
        assert_eq!(
            projection("/api/desktop-project", None),
            Some(Projection::Catalog)
        );
        let path = "/api/desktop-project/rows";
        assert_eq!(
            projection(path, Some("id=t%20%CE%A9&revision=7&start=100&limit=100")),
            Some(Projection::Rows {
                artifact_id: "t Ω".into(),
                revision: 7,
                start: 100,
                limit: 100
            })
        );
        for query in [
            "id=a&id=b&revision=7&start=0&limit=1",
            "id=a&revision=7&start=0&limit=101",
            "id=a&revision=9007199254740992&start=0&limit=1",
            "id=a%00&revision=7&start=0&limit=1",
            "id=%GG&revision=7&start=0&limit=1",
            "id=a&revision=7&start=0&limit=1&path=private",
        ] {
            assert!(projection(path, Some(query)).is_none(), "{query}");
        }
    }
    #[tokio::test(flavor = "current_thread")]
    async fn actual_listener_separates_view_from_pair_and_discards_inflight_rotation() {
        use super::super::{tests::test_get, Service};
        use tokio::sync::Notify;
        let current = Arc::new(CurrentProject::default());
        let service = Service::start_inner(
            Ipv4Addr::LOCALHOST,
            0,
            false,
            Arc::new(|_| None),
            Some(current.clone()),
            None,
        )
        .await
        .unwrap();
        let host = format!("127.0.0.1:{}", service.port);
        let (session, unrelated) = {
            let mut pair = service.pair.lock().unwrap();
            let code = pair.key.clone();
            (
                pair.start_session(&code).unwrap(),
                pair.start_session(&code).unwrap(),
            )
        };
        let entered = Arc::new(Notify::new());
        let resumed = Arc::new(Notify::new());
        let read: Read = Arc::new({
            let entered = entered.clone();
            let resumed = resumed.clone();
            move |request| {
                let entered = entered.clone();
                let resumed = resumed.clone();
                Box::pin(async move {
                    if matches!(request, Projection::Rows { .. }) {
                        entered.notify_one();
                        resumed.notified().await;
                    }
                    Some(br#"{"synthetic":1}"#.to_vec())
                })
            }
        });
        let key = current.approve(&service.pair, &session, read).unwrap();
        let catalog = "/api/desktop-project";
        let header = format!("Cookie: dkds_pair={session}\r\n{VIEW}: {key}\r\n");
        let foreign = format!("Cookie: dkds_pair={unrelated}\r\n{VIEW}: {key}\r\n");
        assert!(test_get(service.port, catalog, &foreign, &host)
            .await
            .starts_with("HTTP/1.1 403"));
        assert!(test_get(
            service.port,
            catalog,
            &format!("Cookie: dkds_pair={session}\r\n"),
            &host
        )
        .await
        .starts_with("HTTP/1.1 403"));
        assert!(test_get(service.port, catalog, &header, &host)
            .await
            .ends_with(r#"{"synthetic":1}"#));
        let rows = "/api/desktop-project/rows?id=a&revision=1&start=0&limit=1";
        let port = service.port;
        let pending = tokio::spawn(async move { test_get(port, rows, &header, &host).await });
        tokio::time::timeout(Duration::from_secs(2), entered.notified())
            .await
            .unwrap();
        service.rotate().unwrap();
        resumed.notify_one();
        assert!(pending.await.unwrap().starts_with("HTTP/1.1 403"));
        service.shutdown().await;
    }
}
