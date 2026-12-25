//! Transport-independent Core adapter. No IPC, listener, renderer grant or
//! storage. Only a native document/mount owner can supply an approved provider.
use crate::lan_project_projection::{projection, ProjectOutput, ProjectProvider, Projection};
use std::{
    io::{self, Write},
    sync::Arc,
};
use tokio::{
    sync::watch,
    time::{timeout_at, Instant},
};

pub(crate) const PAGE_CAP: usize = 256 * 1024;
const ROW_CAP: usize = 96 * 1024;

/// Single native approval slot. These credentials remain internal and never
/// become a browser token, invitation, or reconnect credential.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum ViewerAudience {
    Browser,
    Companion,
    PairedCompanion,
}

#[derive(Default)]
pub(crate) struct ViewerSlot(Option<([u8; 24], ViewerAudience, Option<watch::Sender<bool>>)>);
impl ViewerSlot {
    pub(crate) fn hot_update_idle(&self)->bool{self.0.is_none()}
    pub(crate) fn matches(&self, grant: [u8; 24], audience: ViewerAudience) -> bool {
        self.0
            .as_ref()
            .is_some_and(|(current, mode, _)| *current == grant && *mode == audience)
    }
    pub(crate) fn install(
        &mut self,
        grant: [u8; 24],
        audience: ViewerAudience,
    ) -> Option<watch::Receiver<bool>> {
        self.clear();
        if matches!(audience, ViewerAudience::Companion | ViewerAudience::PairedCompanion) {
            let (retire, state) = watch::channel(false);
            self.0 = Some((grant, audience, Some(retire)));
            Some(state)
        } else {
            self.0 = Some((grant, audience, None));
            None
        }
    }
    pub(crate) fn clear(&mut self) {
        if let Some((_, _, Some(retire))) = self.0.take() {
            retire.send_replace(true);
        }
    }
}
impl Drop for ViewerSlot {
    fn drop(&mut self) {
        self.clear();
    }
}

/// Exact address witness from native transport only, not from IPC/renderer.
#[derive(Clone)]
pub(crate) struct LoopbackWitness {
    address: std::net::SocketAddrV4,
    state: watch::Receiver<Option<std::net::SocketAddrV4>>,
}
impl LoopbackWitness {
    pub(crate) fn new(state: watch::Receiver<Option<std::net::SocketAddrV4>>) -> Option<Self> {
        let address = (*state.borrow())?;
        (address.ip() == &std::net::Ipv4Addr::LOCALHOST
            && address.port() != 0
            && matches!(state.has_changed(), Ok(false)))
        .then_some(Self { address, state })
    }
    pub(crate) fn current(&self) -> bool {
        // Any OE bind-generation change (including a coalesced move away and
        // back to the same address) retires this already confirmed scope.
        matches!(self.state.has_changed(), Ok(false))
            && *self.state.borrow() == Some(self.address)
            && matches!(self.state.has_changed(), Ok(false))
    }
    pub(crate) async fn invalidated(&mut self) {
        let _ = self.state.changed().await;
    }
}

type LiveAttestation = Arc<
    dyn Fn() -> std::pin::Pin<Box<dyn std::future::Future<Output = bool> + Send>> + Send + Sync,
>;
#[derive(Clone)]
pub(crate) struct ProjectReadLease {
    provider: Arc<ProjectProvider>,
    retired: watch::Receiver<bool>,
    attest: Option<LiveAttestation>,
}
impl ProjectReadLease {
    /// The caller owns the retire sender. Dropping it also revokes.
    pub(crate) fn from_native(provider: ProjectProvider, retired: watch::Receiver<bool>) -> Self {
        Self {
            provider: Arc::new(provider),
            retired,
            attest: None,
        }
    }
    #[cfg(feature = "companion-loopback")]
    pub(crate) fn retired(&self) -> watch::Receiver<bool> {
        self.retired.clone()
    }
    pub(crate) fn with_attestation(mut self, attest: LiveAttestation) -> Self {
        self.attest = Some(attest);
        self
    }
    #[cfg(feature = "companion-loopback")]
    pub(crate) async fn confirmed(&self, deadline: Instant) -> bool {
        if !self.current() || Instant::now() >= deadline {
            return false;
        }
        let Some(attest) = &self.attest else {
            return cfg!(test) && self.current();
        };
        let mut retired = self.retired.clone();
        let fresh = tokio::select! {biased;
            _=retired.wait_for(|flag|*flag)=>false,
            observed=timeout_at(deadline,async{attest().await})=>observed.unwrap_or(false),
        };
        fresh && self.current() && Instant::now() < deadline
    }
    pub(crate) fn current(&self) -> bool {
        self.retired.has_changed().is_ok() && !*self.retired.borrow() && (self.provider.live)()
    }
    pub(crate) async fn read(&self, request: &[u8], deadline: Instant) -> Option<Vec<u8>> {
        // Shared fixed route parser; no method, headers, full URLs or additional
        // renderer-defined commands are permitted in the companion frame.
        if !self.current() || Instant::now() >= deadline || request.len() > 768 {
            return None;
        }
        let path = std::str::from_utf8(request).ok()?;
        let (path, query) = path
            .split_once('?')
            .map_or((path, None), |(path, query)| (path, Some(query)));
        let parsed = projection(path, query)?;
        self.read_projection(parsed, deadline).await
    }
    // Typed fixed projection path for the paired wire adapter. The existing
    // raw companion reader above retains its identical bounded parser.
    pub(crate) async fn read_projection(&self, parsed:Projection, deadline:Instant)->Option<Vec<u8>> {
        if !self.current() || Instant::now() >= deadline { return None; }
        let (shape, cap) = match parsed {
            Projection::Catalog => (0, PAGE_CAP),
            Projection::Index { .. } => (1, PAGE_CAP),
            Projection::Workflows { .. } => (2, PAGE_CAP),
            Projection::Rows { .. } => (3, ROW_CAP),
        };
        let mut retired = self.retired.clone();
        if !self.current() {
            return None;
        }
        let result = tokio::select! {biased;
            // Native retire both interrupts the pending read and prevents dispatch
            // if the notification was already sent. Drop flags are not credentials.
            _=retired.wait_for(|flag|*flag)=>return None,
            result=timeout_at(deadline,async{(self.provider.read)(parsed).await})=>result.ok().flatten()?,
        };
        if !self.current() || Instant::now() >= deadline {
            return None;
        }
        if shape
            != match &result {
                ProjectOutput::Catalog(_) => 0,
                ProjectOutput::Index(_) => 1,
                ProjectOutput::Workflows(_) => 2,
                ProjectOutput::Rows(_) => 3,
            }
        {
            return None;
        }
        let mut output = Cap {
            bytes: Vec::new(),
            limit: cap,
        };
        // Native provider already limits source callbacks before constructing
        // typed values; bound serialization itself too (no unbounded to_vec).
        serde_json::to_writer(&mut output, &result).ok()?;
        (self.current() && Instant::now() < deadline).then_some(output.bytes)
    }
}
struct Cap {
    bytes: Vec<u8>,
    limit: usize,
}
impl Write for Cap {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if buf.len() > self.limit.saturating_sub(self.bytes.len()) {
            return Err(io::Error::other(
                "companion projection exceeds its fixed cap",
            ));
        }
        let required = self.bytes.len() + buf.len();
        if required > self.bytes.capacity() {
            let target = required.max(self.bytes.capacity() * 2).min(self.limit);
            self.bytes
                .try_reserve_exact(target - self.bytes.len())
                .map_err(io::Error::other)?;
        }
        self.bytes.extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(dkds_tauri_host)]
    use crate::lan_project_transport::ProjectTransport;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    };
    use std::time::{Duration, Instant as StdInstant};
    const CATALOG:&[u8]=br#"{"projectId":"p","tables":[{"id":"n","name":"samples","revision":2,"rowCount":1,"omittedColumnCount":0,"columns":[{"id":"v","name":"Voltage","unit":"V"}]}],"workflows":[{"id":"w","name":"flow","pages":[{"id":"t","name":"test","testType":"pmu-smu-hybrid"}]}]}"#;
    const INDEX:&[u8]=br#"{"projectId":"p","revision":2,"total":1,"offset":0,"nextOffset":null,"omittedTableCount":0,"legacyTableCount":0,"tables":[{"id":"n","name":"samples","classification":"dkts-committed","lifetime":1,"revision":2,"rowCount":1,"omittedColumnCount":0,"columns":[{"id":"v","name":"Voltage","unit":"V"}]}]}"#;
    const HEADER: &str = r#"{"id":"n","name":"samples","classification":"dkts-committed","lifetime":1,"revision":2,"rowCount":1,"omittedColumnCount":0,"columns":[{"id":"v","name":"Voltage","unit":"V"}]}"#;
    const WORKFLOWS:&[u8]=br#"{"projectId":"p","revision":2,"total":1,"offset":0,"omitted":0,"nextOffset":null,"rows":[{"workflowId":"w","workflowName":"flow","test":{"id":"t","name":"test","testType":"pmu-smu-hybrid"}}]}"#;
    const PAGE: &[u8] = br#"{"artifactId":"n","revision":2,"start":0,"values":[[3.5]]}"#;
    const ROWS: &[u8] = b"/api/desktop-project/rows?id=n&lifetime=1&revision=2&start=0&limit=1";
    fn deadline() -> Instant {
        Instant::now() + Duration::from_secs(2)
    }

    #[cfg(dkds_tauri_host)]
    #[tokio::test]
    async fn runs_exact_core_transport_and_broker_only_for_fixed_authorized_projections() {
        let mut transport = ProjectTransport::default();
        transport.started(4, true);
        let doc = transport.completed(4, true, true).unwrap();
        let mount = transport.observe_mount(&doc, "p", "tab-a", 1).unwrap();
        let now = StdInstant::now();
        let ticket = transport.begin_consent(&mount, now).unwrap();
        let grant = transport
            .finish_consent(&mount, &ticket, true, now)
            .unwrap();
        transport
            .catalog_from_owner(&mount, grant, CATALOG, now)
            .unwrap();
        let transport = Arc::new(Mutex::new(transport));
        let provider_transport = transport.clone();
        let read_mount = mount.clone();
        let hits = Arc::new(AtomicUsize::new(0));
        let calls = hits.clone();
        let live = transport.clone();
        let provider = ProjectProvider {
            live: Arc::new(move || {
                live.lock()
                    .unwrap()
                    .approval_current(&mount, &grant, StdInstant::now())
            }),
            read: Arc::new(move |req| {
                let core = provider_transport.clone();
                let m = read_mount.clone();
                let hits = calls.clone();
                Box::pin(async move {
                    hits.fetch_add(1, Ordering::SeqCst);
                    let mut core = core.lock().unwrap();
                    let now = StdInstant::now();
                    match req {
                        Projection::Catalog => Some(ProjectOutput::Catalog(
                            serde_json::from_slice(&core.read_catalog(&m, &grant, now).ok()?)
                                .ok()?,
                        )),
                        Projection::Index { offset, revision } => {
                            crate::lan_project_snapshot::ProjectIndexPage::checked(
                                INDEX, "p", offset, revision,
                            )
                            .map(ProjectOutput::Index)
                        }
                        Projection::Workflows { offset, revision } => {
                            crate::lan_project_snapshot::WorkflowIndex::checked(
                                WORKFLOWS, "p", offset, revision,
                            )
                            .map(ProjectOutput::Workflows)
                        }
                        Projection::Rows {
                            artifact_id,
                            lifetime: Some(lifetime),
                            revision,
                            start,
                            limit,
                        } => {
                            let checked = crate::lan_project_snapshot::catalog_for_public_table(
                                HEADER,
                                "p",
                                &artifact_id,
                                lifetime,
                                revision,
                            )?;
                            core.catalog_from_owner(&m, grant, &checked, now).ok()?;
                            let (read, range) = core
                                .begin_read(
                                    &m,
                                    &grant,
                                    &artifact_id,
                                    revision,
                                    start,
                                    limit as usize,
                                    now,
                                )
                                .ok()?;
                            assert_eq!(range["artifactId"], "n");
                            assert_eq!(range["revision"], 2);
                            let checked = core.finish_read(&m, read, PAGE, now).ok()?;
                            Some(ProjectOutput::Rows(serde_json::from_slice(&checked).ok()?))
                        }
                        _ => None,
                    }
                })
            }),
        };
        let (retire, rx) = watch::channel(false);
        let lease = ProjectReadLease::from_native(provider, rx);
        for bad in [
            b"PUT /api/desktop-project".as_slice(),
            b"/mcp",
            b"/api/desktop-project?extra=private",
            b"https://else/api/desktop-project",
        ] {
            assert!(lease.read(bad, deadline()).await.is_none());
        }
        assert_eq!(hits.load(Ordering::SeqCst), 0);
        let catalog: serde_json::Value = serde_json::from_slice(
            &lease
                .read(b"/api/desktop-project", deadline())
                .await
                .unwrap(),
        )
        .unwrap();
        assert_eq!(
            catalog["workflows"][0]["pages"][0]["testType"],
            "pmu-smu-hybrid"
        );
        let index: serde_json::Value = serde_json::from_slice(
            &lease
                .read(b"/api/desktop-project/index?offset=0", deadline())
                .await
                .unwrap(),
        )
        .unwrap();
        assert_eq!(index["tables"][0]["classification"], "dkts-committed");
        let workflows: serde_json::Value = serde_json::from_slice(
            &lease
                .read(
                    b"/api/desktop-project/workflows?offset=0&revision=2",
                    deadline(),
                )
                .await
                .unwrap(),
        )
        .unwrap();
        assert_eq!(workflows["rows"][0]["test"]["testType"], "pmu-smu-hybrid");
        let page: serde_json::Value =
            serde_json::from_slice(&lease.read(ROWS, deadline()).await.unwrap()).unwrap();
        assert_eq!(page["values"][0][0], 3.5);
        assert!(lease
            .read(
                b"/api/desktop-project/rows?id=n&lifetime=1&revision=3&start=0&limit=1",
                deadline()
            )
            .await
            .is_none());
        transport.lock().unwrap().started(9, true);
        assert!(lease.read(ROWS, deadline()).await.is_none());
        assert_eq!(hits.load(Ordering::SeqCst), 5);
        drop(retire);
        assert!(!lease.current());
    }
    #[tokio::test]
    async fn active_retirement_cancels_inflight_provider_and_disallows_new_dispatch() {
        let (retire, rx) = watch::channel(false);
        let (started, mut dispatch) = watch::channel(false);
        let provider = ProjectProvider {
            live: Arc::new(|| true),
            read: Arc::new(move |_| {
                started.send_replace(true);
                Box::pin(std::future::pending())
            }),
        };
        let lease = Arc::new(ProjectReadLease::from_native(provider, rx));
        let work = lease.clone();
        let result =
            tokio::spawn(async move { work.read(b"/api/desktop-project", deadline()).await });
        dispatch.wait_for(|flag| *flag).await.unwrap();
        retire.send_replace(true);
        assert!(
            timeout_at(Instant::now() + Duration::from_millis(150), result)
                .await
                .unwrap()
                .unwrap()
                .is_none()
        );
        assert!(lease.read(ROWS, deadline()).await.is_none());
    }
    #[test]
    fn write_cap_rejects_overflow_without_allocating_or_retaining_it() {
        let mut cap = Cap {
            bytes: vec![],
            limit: 4,
        };
        assert!(cap.write_all(b"1234").is_ok());
        assert!(cap.write_all(b"5").is_err());
        assert_eq!(cap.bytes, b"1234");
    }
    #[tokio::test]
    async fn approval_audience_never_crosses_and_old_retire_cannot_remove_replacement() {
        let mut slot = ViewerSlot::default();
        let g = [7; 24];
        assert!(slot.install(g, ViewerAudience::Browser).is_none());
        assert!(slot.matches(g, ViewerAudience::Browser));
        assert!(!slot.matches(g, ViewerAudience::Companion));
        let mut retired = slot.install(g, ViewerAudience::Companion).unwrap();
        assert!(slot.matches(g, ViewerAudience::Companion));
        assert!(!slot.matches(g, ViewerAudience::Browser));
        assert!(!*retired.borrow());
        slot.install([8; 24], ViewerAudience::Browser);
        assert!(*retired.wait_for(|v| *v).await.unwrap());
        assert!(!slot.matches(g, ViewerAudience::Companion));
        assert!(slot.matches([8; 24], ViewerAudience::Browser));
        let paired=slot.install([9;24],ViewerAudience::PairedCompanion).unwrap();
        assert!(slot.matches([9;24],ViewerAudience::PairedCompanion));
        assert!(!slot.matches([9;24],ViewerAudience::Companion));
        assert!(!slot.matches([9;24],ViewerAudience::Browser));
        slot.clear();
        assert!(*paired.borrow());
        assert!(slot.hot_update_idle());
    }
    #[tokio::test]
    async fn exact_localhost_address_generation_change_and_source_drop_revoke() {
        use std::net::{Ipv4Addr, SocketAddrV4};
        let ok = SocketAddrV4::new(Ipv4Addr::LOCALHOST, 40123);
        let (address, rx) = watch::channel(Some(ok));
        let mut witness = LoopbackWitness::new(rx).unwrap();
        assert!(witness.current());
        address.send_replace(None);
        address.send_replace(Some(ok));
        assert!(!witness.current());
        witness.invalidated().await;
        let (address, rx) = watch::channel(Some(ok));
        let mut witness = LoopbackWitness::new(rx).unwrap();
        drop(address);
        witness.invalidated().await;
        assert!(!witness.current());
        for invalid in [
            SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, 1024),
            SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0),
            SocketAddrV4::new(Ipv4Addr::new(127, 0, 0, 2), 40123),
        ] {
            let (_win, rx) = watch::channel(Some(invalid));
            assert!(LoopbackWitness::new(rx).is_none());
        }
    }
}
