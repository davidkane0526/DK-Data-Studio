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
pub(super) const VIEW_TTL: Duration = Duration::from_secs(2 * 60 * 60);
const MAX_SAFE: u64 = 9_007_199_254_740_991;
pub(crate) type PendingReply = Pin<Box<dyn Future<Output = Option<ProjectOutput>> + Send>>;
#[derive(serde::Serialize)]
#[serde(untagged)]
pub(crate) enum ProjectOutput {
    Catalog(crate::lan_project_snapshot::Catalog),
    Rows(crate::lan_project_snapshot::Page),
    Index(crate::lan_project_snapshot::ProjectIndexPage),
    Workflows(crate::lan_project_snapshot::WorkflowIndex),
}
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Projection {
    Catalog,
    Index {
        offset: u64,
        revision: Option<u64>,
    },
    Workflows {
        offset: u64,
        revision: Option<u64>,
    },
    Rows {
        artifact_id: String,
        lifetime: Option<u64>,
        revision: u64,
        start: u64,
        limit: u8,
    },
}
pub(crate) type Read = Arc<dyn Fn(Projection) -> PendingReply + Send + Sync>;
pub(crate) struct ProjectProvider {
    pub read: Read,
    pub live: Arc<dyn Fn() -> bool + Send + Sync>,
}

struct Approval {
    view: [u8; 48],
    pair_session: String,
    expiry: Instant,
    provider: ProjectProvider,
}
impl Approval {
    fn matches(&self, pair_session: &str, supplied: &[u8], now: Instant) -> bool {
        now < self.expiry
            && (self.provider.live)()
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
    matches!(
        path,
        "/api/desktop-project"
            | "/api/desktop-project/rows"
            | "/api/desktop-project/index"
            | "/api/desktop-project/workflows"
    )
}
pub(crate) fn projection(path: &str, query: Option<&str>) -> Option<Projection> {
    if path == "/api/desktop-project" && query.is_none() {
        return Some(Projection::Catalog);
    }
    if matches!(
        path,
        "/api/desktop-project/index" | "/api/desktop-project/workflows"
    ) {
        let q = query.filter(|q| q.len() <= 65)?;
        let (mut offset, mut revision) = (None, None);
        for part in q.split('&') {
            let (key, value) = part.split_once('=')?;
            match key {
                "offset" if offset.is_none() => offset = Some(whole(value)?),
                "revision" if revision.is_none() => revision = Some(whole(value)?),
                _ => return None,
            }
        }
        let offset = offset?;
        if offset > 100_000 || (offset != 0 && revision.is_none()) {
            return None;
        }
        return Some(if path.ends_with("/index") {
            Projection::Index { offset, revision }
        } else {
            Projection::Workflows { offset, revision }
        });
    }
    let query = query.filter(|q| !q.is_empty() && q.len() <= 640)?;
    if path != "/api/desktop-project/rows" {
        return None;
    }
    let (mut id, mut revision, mut start, mut limit, mut lifetime) = (None, None, None, None, None);
    for entry in query.split('&') {
        let (key, value) = entry.split_once('=')?;
        match key {
            "id" if id.is_none() => id = Some(decode(value)?),
            "revision" if revision.is_none() => revision = Some(whole(value)?),
            "lifetime" if lifetime.is_none() => lifetime = Some(whole(value).filter(|id| *id > 0)?),
            "start" if start.is_none() => start = Some(whole(value)?),
            "limit" if limit.is_none() => {
                limit = Some(whole(value).filter(|n| (1..=100).contains(n))? as u8)
            }
            _ => return None,
        }
    }
    Some(Projection::Rows {
        artifact_id: id?,
        lifetime,
        revision: revision?,
        start: start?,
        limit: limit?,
    })
}

impl CurrentProject {
    // Native adapter must supply a confirmed specific existing pair session.
    // The independent view secret never equals the pair code or native grant.
    pub(super) fn approve(
        &self,
        pair: &Mutex<Pair>,
        session: &str,
        provider: ProjectProvider,
    ) -> Option<String> {
        let pair = pair.lock().ok()?;
        if !pair.has_session(session) {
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
            provider,
        }));
        Some(key)
    }

    pub(super) fn prune(&self) {
        if let Ok(mut slot) = self.0.lock() {
            if slot
                .as_ref()
                .is_some_and(|a| Instant::now() >= a.expiry || !(a.provider.live)())
            {
                *slot = None;
            }
        }
    }

    pub(super) fn active(&self) -> bool {
        self.prune();
        self.0
            .lock()
            .is_ok_and(|s| s.as_ref().is_some_and(|a| Instant::now() < a.expiry))
    }

    pub(super) fn revoke_session(&self, session: &str) {
        if let Ok(mut slot) = self.0.lock() {
            if slot.as_ref().is_some_and(|a| a.pair_session == session) {
                *slot = None;
            }
        }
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
        self.handle_checked(req,pair,open_access,address,session,async{Ok(())}).await
    }

    pub(super) async fn handle_checked(
        &self,
        req:&Request<Incoming>,
        pair:&Mutex<Pair>,
        open_access:bool,
        address:Ipv4Addr,
        session:Option<&str>,
        revalidate:impl Future<Output=Result<(),Reply>>,
    )->Reply{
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
            if !pair.has_session(session) {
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
        let (shape, cap) = match input {
            Projection::Catalog => (1, 256 * 1024),
            Projection::Rows { .. } => (2, 96 * 1024),
            Projection::Index { .. } => (3, 256 * 1024),
            Projection::Workflows { .. } => (4, 256 * 1024),
        };
        let bytes =
            tokio::time::timeout(Duration::from_secs(6), (approval.provider.read)(input)).await;
        if !approval_now().is_some_and(|current| Arc::ptr_eq(&current, &approval)) {
            return denied();
        }
        let Ok(Some(payload)) = bytes else {
            return plain(StatusCode::SERVICE_UNAVAILABLE, "");
        };
        if shape
            != match &payload {
                ProjectOutput::Catalog(_) => 1,
                ProjectOutput::Rows(_) => 2,
                ProjectOutput::Index(_) => 3,
                ProjectOutput::Workflows(_) => 4,
            }
        {
            return plain(StatusCode::SERVICE_UNAVAILABLE, "");
        }
        let Ok(bytes) = serde_json::to_vec(&payload) else {
            return plain(StatusCode::SERVICE_UNAVAILABLE, "");
        };
        if bytes.len() > cap {
            return plain(StatusCode::SERVICE_UNAVAILABLE, "");
        }
        // Remote callers recheck OS-owned transport after the awaited read and
        // serialization, then the independent grant below immediately before sending.
        if let Err(failure)=revalidate.await {return failure;}
        if !approval_now().is_some_and(|current| Arc::ptr_eq(&current, &approval)) {
            return denied();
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
                lifetime: None,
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
                    Some(ProjectOutput::Catalog(
                        crate::lan_project_snapshot::Catalog::for_analysis(
                            br#"{"projectId":"synthetic","tables":[],"workflows":[]}"#,
                            "synthetic",
                        )
                        .unwrap(),
                    ))
                })
            }
        });
        let provider = ProjectProvider {
            read,
            live: Arc::new(|| true),
        };
        let key = current.approve(&service.pair, &session, provider).unwrap();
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
            .ends_with(r#"{"projectId":"synthetic","tables":[],"workflows":[]}"#));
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

#[cfg(test)]
#[tokio::test(flavor = "current_thread")]
#[ignore = "synthetic loopback browser proof; external test browser completes pairing"]
async fn follower_browser_fixture() {
    use super::Service;
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    let alive = Arc::new(AtomicBool::new(true));
    let revision = Arc::new(AtomicU64::new(1));
    fn synthetic_catalog(revision: u64, lifetime: u64) -> crate::lan_project_snapshot::Catalog {
        let raw = serde_json::json!({"projectId":"synthetic-open-project",
              "tables":[{"id":"iv","name":"原位测量","revision":revision,"lifetime":lifetime,"rowCount":103,
                         "columns":[{"id":"v","name":"Drain voltage","unit":"V"}],"omittedColumnCount":0}],
              "workflows":[{"id":"fixture-flow","name":"正在运行的流程",
                            "pages":[{"id":"fixture-page","name":"门极读数","testType":"pmu-smu-hybrid"}]}]});
        crate::lan_project_snapshot::Catalog::for_analysis(
            raw.to_string().as_bytes(),
            "synthetic-open-project",
        )
        .unwrap()
    }
    let approved = synthetic_catalog(1, 1).first_view_table().unwrap();
    let service = Service::start_for_scope(Ipv4Addr::LOCALHOST, 0, false, Arc::new(|_| None))
        .await
        .unwrap();
    println!(
        "FIXTURE_PAIR http://127.0.0.1:{}/?key={}",
        service.port,
        service.status().0
    );
    let session = tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            if let Some(session) = service.project_session() {
                break session;
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    })
    .await
    .expect("synthetic browser pairs");
    let provider = ProjectProvider {
        live: Arc::new({
            let alive = alive.clone();
            move || alive.load(Ordering::Acquire)
        }),
        read: Arc::new({
            let revision = revision.clone();
            let alive = alive.clone();
            move |request| {
                let current = revision.load(Ordering::Acquire);
                let approved = approved.clone();
                let alive = alive.clone();
                let mut catalog = synthetic_catalog(current, if current < 3 { 1 } else { 3 });
                let permitted = catalog.restrict_to(&approved);
                if !permitted {
                    alive.store(false, Ordering::Release);
                }

                Box::pin(async move {
                    if !permitted {
                        return None;
                    }
                    match request {
                        Projection::Catalog => Some(ProjectOutput::Catalog(catalog)),
                        Projection::Rows {
                            artifact_id,
                            revision,
                            start,
                            limit,
                            ..
                        } if artifact_id == "iv" && revision == current => {
                            let values = (start..(start + u64::from(limit)).min(103))
                                .map(|i| vec![current * 1000 + i])
                                .collect::<Vec<_>>();
                            let raw = serde_json::json!({"artifactId":"iv","revision":revision,"start":start,"values":values});
                            Some(ProjectOutput::Rows(serde_json::from_value(raw).ok()?))
                        }
                        _ => None,
                    }
                })
            }
        }),
    };
    println!(
        "FIXTURE_VIEW {}",
        service.approve_project(&session, provider).unwrap()
    );
    tokio::time::sleep(Duration::from_secs(4)).await;
    revision.store(2, Ordering::Release);
    tokio::time::sleep(Duration::from_secs(7)).await;
    revision.store(3, Ordering::Release); // same artifact ID, different lifetime
    tokio::time::sleep(Duration::from_secs(8)).await;
    service.shutdown().await;
}

#[cfg(test)]
#[tokio::test(flavor = "current_thread")]
#[ignore = "separate synthetic project-wide browser proof"]
async fn whole_project_browser_fixture() {
    use super::Service;
    use std::sync::atomic::{AtomicU64, Ordering};
    let tick = Arc::new(AtomicU64::new(1));
    let service = Service::start_for_scope(Ipv4Addr::LOCALHOST, 0, false, Arc::new(|_| None))
        .await
        .unwrap();
    println!(
        "FIXTURE_PAIR http://127.0.0.1:{}/?key={}",
        service.port,
        service.status().0
    );
    let session = tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            if let Some(session) = service.project_session() {
                break session;
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    })
    .await
    .unwrap();
    let provider = ProjectProvider {
        live: Arc::new(|| true),
        read: Arc::new({
            let tick = tick.clone();
            move |input| {
                let generation = tick.load(Ordering::Acquire);
                Box::pin(async move {
                    let count = 9 + generation;
                    match input {
                        Projection::Index { offset, revision } => {
                            if revision.is_some_and(|n| n != generation) {
                                return None;
                            }
                            let end = (offset + 8).min(count);
                            let tables=(offset..end).map(|i|serde_json::json!({
                  "id":format!("t-{i}"),"name":format!("Measurement {i}"),"revision":generation,
                  "lifetime":1,"rowCount":103,"classification":"legacy-iv","omittedColumnCount":1,
                  "columns":[{"id":"v","name":"Measured raw flux","unit":"V"}]
                })).collect::<Vec<_>>();
                            let raw = serde_json::json!({"projectId":"wide","revision":generation,"offset":offset,"total":count,
                  "nextOffset":(end<count).then_some(end),"omittedTableCount":0,"legacyTableCount":end-offset,"tables":tables});
                            Some(ProjectOutput::Index(
                                crate::lan_project_snapshot::ProjectIndexPage::checked(
                                    raw.to_string().as_bytes(),
                                    "wide",
                                    offset,
                                    revision,
                                )?,
                            ))
                        }
                        Projection::Workflows { offset, revision } => {
                            let end = (offset + 32).min(35);
                            let rows=(offset..end).map(|i|serde_json::json!({"workflowId":"w","workflowName":"Measurement workflow",
                  "test":{"id":format!("test-{i}"),"name":format!("Test {i}"),"testType":"pmu-smu-hybrid"}})).collect::<Vec<_>>();
                            let raw = serde_json::json!({"projectId":"wide","revision":1,"offset":offset,"total":35,
                  "nextOffset":(end<35).then_some(end),"omitted":1,"rows":rows});
                            Some(ProjectOutput::Workflows(
                                crate::lan_project_snapshot::WorkflowIndex::checked(
                                    raw.to_string().as_bytes(),
                                    "wide",
                                    offset,
                                    revision,
                                )?,
                            ))
                        }
                        Projection::Rows {
                            artifact_id,
                            lifetime: Some(1),
                            revision,
                            start,
                            limit,
                        } if revision == generation => {
                            let values = (start..(start + u64::from(limit)).min(103))
                                .map(|i| vec![generation * 1000 + i])
                                .collect::<Vec<_>>();
                            Some(ProjectOutput::Rows(serde_json::from_value(serde_json::json!({"artifactId":artifact_id,"revision":revision,"start":start,"values":values})).ok()?))
                        }
                        _ => None,
                    }
                })
            }
        }),
    };
    println!(
        "FIXTURE_VIEW {}&mode=project",
        service.approve_project(&session, provider).unwrap()
    );
    tokio::time::sleep(Duration::from_secs(4)).await;
    tick.store(2, Ordering::Release);
    tokio::time::sleep(Duration::from_secs(11)).await;
    service.revoke_project();
    tokio::time::sleep(Duration::from_secs(5)).await;
    service.shutdown().await;
}
