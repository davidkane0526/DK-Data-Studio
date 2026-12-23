// Internal handoff for the native main-document adapter. No IPC/HTTP handler.
use crate::{lan_project_owner::ProjectOwner, lan_project_snapshot::SnapshotBroker};
use std::time::Instant;

#[derive(Clone, PartialEq, Eq)]
pub(crate) struct Document {
    navigation_id: u64,
    challenge: [u8; 24],
}
impl Document {
    // Opaque native scope identity; never return the bridge challenge itself.
    pub(crate) fn presentation_id(&self) -> String {
        use sha2::{Digest, Sha256};
        let mut hash = Sha256::new();
        hash.update(b"DKDS local TOP presentation scope v1");
        hash.update(self.navigation_id.to_le_bytes());
        hash.update(self.challenge);
        hash.finalize()[..16].iter().map(|b| format!("{b:02x}")).collect()
    }
}
#[derive(Clone, PartialEq, Eq)]
pub(crate) struct Mount {
    document: Document,
    project: String,
    tab: String,
    generation: u64,
}
pub(crate) struct Read {
    mount: Mount,
    request_id: u64,
}
#[derive(Default)]
pub(crate) struct ProjectTransport {
    pending_navigation: Option<u64>,
    document: Option<Document>,
    mount: Option<Mount>,
    owner: ProjectOwner,
    broker: SnapshotBroker,
}

impl ProjectTransport {
    pub(crate) fn hot_update_idle(&self)->bool{self.owner.hot_update_idle()}
    // Native COM adapter only. Every top-level start retires the owner even
    // when it is not the production document.
    pub(crate) fn started(&mut self, id: u64, exact_target: bool) {
        self.destroyed();
        self.owner.navigation_started();
        self.pending_navigation = exact_target.then_some(id);
    }

    pub(crate) fn completed(
        &mut self,
        id: u64,
        exact_source: bool,
        success: bool,
    ) -> Option<Document> {
        if self.pending_navigation != Some(id) {
            return None;
        }
        self.pending_navigation = None;
        if !exact_source || !success {
            self.destroyed();
            return None;
        }
        let doc = Document {
            navigation_id: id,
            challenge: self.owner.navigation_finished()?,
        };
        self.document = Some(doc.clone());
        Some(doc)
    }

    pub(crate) fn observe_mount(
        &mut self,
        doc: &Document,
        project: &str,
        tab: &str,
        generation: u64,
    ) -> Option<Mount> {
        if self.document.as_ref() != Some(doc)
            || !self
                .owner
                .observe_mount(&doc.challenge, project, tab, generation)
        {
            return None;
        }
        self.broker.revoke();
        let mount = Mount {
            document: doc.clone(),
            project: project.into(),
            tab: tab.into(),
            generation,
        };
        self.mount = Some(mount.clone());
        Some(mount)
    }

    // Adapter calls these around an actual parented consent dialog. No LAN
    // handler or renderer-supplied allow value may call finish_consent.
    pub(crate) fn begin_consent(&mut self, mount: &Mount, now: Instant) -> Option<[u8; 24]> {
        if self.mount.as_ref() != Some(mount) {
            return None;
        }
        let ticket = self.owner.begin_consent(now)?;
        self.broker.revoke();
        Some(ticket)
    }

    pub(crate) fn finish_consent(
        &mut self,
        mount: &Mount,
        ticket: &[u8; 24],
        allow: bool,
        now: Instant,
    ) -> Option<[u8; 24]> {
        if self.mount.as_ref() != Some(mount) {
            return None;
        }
        self.owner.finish_native_consent(ticket, allow, now)
    }

    pub(crate) fn revoke(&mut self) {
        self.owner.revoke_transport();
        self.broker.revoke();
    }

    // Start is fail-closed until its metadata is read; failed completion
    // metadata invalidates every witness, even when its ID is unavailable.
    pub(crate) fn native_metadata_failed(&mut self) {
        self.destroyed();
    }

    pub(crate) fn destroyed(&mut self) {
        self.pending_navigation = None;
        self.document = None;
        self.mount = None;
        self.owner.destroyed();
        self.broker.revoke(); // preserve monotone request IDs for this instance
    }

    pub(crate) fn catalog_from_owner(
        &mut self,
        mount: &Mount,
        grant: [u8; 24],
        raw: &[u8],
        now: Instant,
    ) -> Result<(), &'static str> {
        if self.mount.as_ref() != Some(mount) {
            return Err("stale document or mount");
        }
        self.broker
            .catalog(&self.owner, &mount.project, &mount.tab, grant, raw, now)
    }

    pub(crate) fn approval_current(&self, mount: &Mount, grant: &[u8; 24], now: Instant) -> bool {
        self.mount.as_ref() == Some(mount)
            && self
                .owner
                .approval_matches(&mount.project, &mount.tab, grant, now)
    }
    pub(crate) fn read_catalog(
        &self,
        mount: &Mount,
        grant: &[u8; 24],
        now: Instant,
    ) -> Result<Vec<u8>, &'static str> {
        if self.mount.as_ref() != Some(mount)
            || !self
                .owner
                .approval_matches(&mount.project, &mount.tab, grant, now)
        {
            return Err("approval expired");
        }
        self.broker.read_catalog(&self.owner, now)
    }

    pub(crate) fn begin_read(
        &mut self,
        mount: &Mount,
        grant: &[u8; 24],
        artifact: &str,
        revision: u64,
        start: u64,
        limit: usize,
        now: Instant,
    ) -> Result<(Read, serde_json::Value), &'static str> {
        if self.mount.as_ref() != Some(mount)
            || !self
                .owner
                .approval_matches(&mount.project, &mount.tab, grant, now)
        {
            return Err("approval expired");
        }
        let request_id = self
            .broker
            .issue(&self.owner, artifact, revision, start, limit, now)?;
        let range = self.broker.owner_range(&self.owner, request_id, now)?;
        Ok((
            Read {
                mount: mount.clone(),
                request_id,
            },
            range,
        ))
    }

    // The same exact document/mount must have been re-observed by the caller
    // at dispatch and completion, not merely captured before ExecuteScript.
    pub(crate) fn finish_read(
        &mut self,
        callback_mount: &Mount,
        read: Read,
        raw: &[u8],
        now: Instant,
    ) -> Result<Vec<u8>, &'static str> {
        if &read.mount != callback_mount || self.mount.as_ref() != Some(callback_mount) {
            return Err("stale document or mount");
        }
        self.broker.accept(&self.owner, read.request_id, raw, now)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const CATALOG: &[u8] = br#"{"projectId":"p","tables":[{"id":"n","name":"samples","revision":2,"rowCount":1,"omittedColumnCount":0,"columns":[{"id":"v","name":"Voltage","unit":"V"}]}],"workflows":[{"id":"w","name":"flow","pages":[{"id":"t","name":"test","testType":"pmu-smu-hybrid"}]}]}"#;
    const PAGE: &[u8] = br#"{"artifactId":"n","revision":2,"start":0,"values":[[3.5]]}"#;

    fn live() -> (ProjectTransport, Document, Mount, [u8; 24], Instant) {
        let mut transport = ProjectTransport::default();
        transport.started(4, true);
        let doc = transport.completed(4, true, true).unwrap();
        let mount = transport.observe_mount(&doc, "p", "tab-a", 1).unwrap();
        let now = Instant::now();
        assert!(transport
            .catalog_from_owner(&mount, [0; 24], CATALOG, now)
            .is_err());
        let ticket = transport.begin_consent(&mount, now).unwrap();
        let grant = transport
            .finish_consent(&mount, &ticket, true, now)
            .unwrap();
        transport
            .catalog_from_owner(&mount, grant, CATALOG, now)
            .unwrap();
        (transport, doc, mount, grant, now)
    }

    #[test]
    fn only_current_consent_and_fixed_revision_can_transfer() {
        let (mut transport, _, mount, grant, now) = live();
        assert!(transport.read_catalog(&mount, &[0; 24], now).is_err());
        assert_eq!(
            transport.read_catalog(&mount, &grant, now).unwrap(),
            CATALOG
        );
        assert!(transport
            .begin_read(&mount, &grant, "n", 1, 0, 100, now)
            .is_err());
        let (read, query) = transport
            .begin_read(&mount, &grant, "n", 2, 0, 100, now)
            .unwrap();
        assert_eq!(
            query,
            serde_json::json!({"artifactId":"n","revision":2,"start":0,"limit":1})
        );
        assert_eq!(
            transport.finish_read(&mount, read, PAGE, now).unwrap(),
            PAGE
        );
    }

    #[test]
    fn same_project_remount_rejects_a_previously_dispatched_page_and_consent() {
        let (mut transport, doc, mount, grant, now) = live();
        let (read, _) = transport
            .begin_read(&mount, &grant, "n", 2, 0, 1, now)
            .unwrap();
        transport.observe_mount(&doc, "p", "tab-b", 2).unwrap();
        let current = transport.observe_mount(&doc, "p", "tab-a", 3).unwrap();
        assert!(transport.finish_read(&current, read, PAGE, now).is_err());
        assert!(transport.read_catalog(&current, &grant, now).is_err());
        let ticket = transport.begin_consent(&current, now).unwrap();
        transport.revoke();
        assert!(transport
            .finish_consent(&current, &ticket, true, now)
            .is_none());
    }

    #[test]
    fn missing_start_metadata_invalidates_an_already_approved_mount() {
        let (mut transport, doc, mount, grant, now) = live();
        transport.native_metadata_failed();
        assert!(transport.read_catalog(&mount, &grant, now).is_err());
        assert!(transport.observe_mount(&doc, "p", "tab-a", 2).is_none());
    }

    #[test]
    fn failed_completion_metadata_consumes_the_pending_witness() {
        let mut transport = ProjectTransport::default();
        transport.started(4, true);
        transport.native_metadata_failed();
        assert!(transport.completed(4, true, true).is_none());
        transport.started(5, true);
        assert!(transport.completed(5, true, true).is_some());
    }

    #[test]
    fn foreign_and_late_native_completions_fail_closed() {
        let (mut transport, old_doc, mount, grant, now) = live();
        let (read, _) = transport
            .begin_read(&mount, &grant, "n", 2, 0, 1, now)
            .unwrap();
        transport.started(5, true);
        transport.started(6, false);
        assert!(transport.completed(5, true, true).is_none());
        assert!(transport.completed(6, true, true).is_none());
        assert!(transport.observe_mount(&old_doc, "p", "tab-a", 2).is_none());
        assert!(transport.finish_read(&mount, read, PAGE, now).is_err());
    }
}
