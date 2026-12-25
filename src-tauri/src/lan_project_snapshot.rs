// Native approval/one-shot broker remains here; the shared types and
// strict bounded projection checks are transport/host independent.
use crate::lan_project_owner::ProjectOwner;
use std::{collections::HashMap,time::{Duration,Instant}};
#[path="lan_project_snapshot_types.rs"]
mod types;
pub(crate) use types::{Catalog,Page,ProjectIndexPage,WorkflowIndex,WorkflowWireFailure,ApprovedTable,catalog_for_public_table,WORKFLOW_WEBVIEW_CAP};
use types::{id,Table,MAX_CATALOG_BYTES,MAX_PAGE_BYTES,MAX_ROWS,MAX_SAFE};
const MAX_PENDING:usize=16;
const TTL:Duration=Duration::from_secs(10);
impl Catalog {
    pub(crate) fn first_sample_table(&self) -> Option<crate::lan_committed_mirror::Table> {
        let row = self
            .tables
            .iter()
            .find(|t| (1..=10_000).contains(&t.row_count) && t.columns.len() <= 32)?;
        Some(crate::lan_committed_mirror::Table {
            id: row.id.clone(),
            revision: row.revision,
            columns: row.columns.iter().map(|c| c.id.clone()).collect(),
            rows: row.row_count.try_into().ok()?,
        })
    }
}

#[derive(Clone)]
struct Scope {
    project: String,
    tab: String,
    grant: [u8; 24],
}
struct Pending {
    scope: Scope,
    artifact: String,
    revision: u64,
    start: u64,
    rows: usize,
    columns: usize,
    expires: Instant,
}
#[derive(Default)]
pub(crate) struct SnapshotBroker {
    catalog: Option<(Scope, Catalog)>,
    next: u64,
    pending: HashMap<u64, Pending>,
}
impl Scope {
    fn approved(&self, owner: &ProjectOwner, now: Instant) -> bool {
        owner.approval_matches(&self.project, &self.tab, &self.grant, now)
    }
}
impl SnapshotBroker {
    pub(crate) fn revoke(&mut self) {
        self.catalog = None;
        self.pending.clear();
    }
    pub(crate) fn catalog(
        &mut self,
        owner: &ProjectOwner,
        project: &str,
        tab: &str,
        grant: [u8; 24],
        raw: &[u8],
        now: Instant,
    ) -> Result<(), &'static str> {
        if raw.len() > MAX_CATALOG_BYTES {
            return Err("catalog too large");
        }
        let scope = Scope {
            project: project.into(),
            tab: tab.into(),
            grant,
        };
        if !scope.approved(owner, now) {
            return Err("approval expired");
        }
        let cat: Catalog = serde_json::from_slice(raw).map_err(|_| "malformed catalog")?;
        if !cat.validate(project) {
            return Err("invalid catalog");
        }
        self.pending.clear();
        self.catalog = Some((scope, cat));
        Ok(())
    }
    /// Requests are limited, exact and one-use. The future bridge forwards only
    /// this sanitized row request, not a file name, source expression or SQL.
    pub(crate) fn issue(
        &mut self,
        owner: &ProjectOwner,
        artifact: &str,
        revision: u64,
        start: u64,
        limit: usize,
        now: Instant,
    ) -> Result<u64, &'static str> {
        self.pending
            .retain(|_, p| p.expires > now && p.scope.approved(owner, now));
        let (scope, cat) = self.catalog.as_ref().ok_or("no catalog")?;
        if !scope.approved(owner, now) {
            return Err("approval expired");
        }
        if !id(artifact)
            || revision > MAX_SAFE
            || start > MAX_SAFE
            || !(1..=MAX_ROWS).contains(&limit)
            || self.pending.len() >= MAX_PENDING
        {
            return Err("invalid or busy request");
        }
        let t = cat
            .tables
            .iter()
            .find(|t| t.id == artifact && t.revision == revision)
            .ok_or("table revision changed")?;
        if start > t.row_count {
            return Err("range invalid");
        }
        let rows = (t.row_count - start).min(limit as u64) as usize;
        self.next = self
            .next
            .checked_add(1)
            .filter(|n| *n <= MAX_SAFE)
            .ok_or("request sequence overflow")?;
        self.pending.insert(
            self.next,
            Pending {
                scope: scope.clone(),
                artifact: artifact.into(),
                revision,
                start,
                rows,
                columns: t.columns.len(),
                expires: now.checked_add(TTL).ok_or("request expiry overflow")?,
            },
        );
        Ok(self.next)
    }
    /// Intended for the already-attested owner transport, not the renderer IPC.
    /// No grant or metadata is serialized until the current approval is checked.
    pub(crate) fn read_catalog(
        &self,
        owner: &ProjectOwner,
        now: Instant,
    ) -> Result<Vec<u8>, &'static str> {
        let (scope, catalog) = self.catalog.as_ref().ok_or("no catalog")?;
        if !scope.approved(owner, now) {
            return Err("approval expired");
        }
        let bytes = serde_json::to_vec(catalog).map_err(|_| "encode failed")?;
        if bytes.len() > MAX_CATALOG_BYTES {
            return Err("catalog too large");
        }
        Ok(bytes)
    }
    /// Builds a single fixed renderer range message from a native-issued ID.
    /// The transport must keep the ID native-side and verify the exact COM
    /// document/mount again before accepting the callback.
    pub(crate) fn owner_range(
        &self,
        owner: &ProjectOwner,
        request: u64,
        now: Instant,
    ) -> Result<serde_json::Value, &'static str> {
        let pending = self.pending.get(&request).ok_or("stale request")?;
        if pending.expires <= now || !pending.scope.approved(owner, now) {
            return Err("approval expired");
        }
        Ok(
            serde_json::json!({"artifactId":pending.artifact,"revision":pending.revision,"start":pending.start,
            "limit":pending.rows.max(1)}),
        )
    }
    pub(crate) fn accept(
        &mut self,
        owner: &ProjectOwner,
        request: u64,
        raw: &[u8],
        now: Instant,
    ) -> Result<Vec<u8>, &'static str> {
        let p = self.pending.remove(&request).ok_or("stale request")?;
        if now >= p.expires || !p.scope.approved(owner, now) {
            return Err("approval expired");
        }
        if raw.len() > MAX_PAGE_BYTES {
            return Err("page too large");
        }
        let page: Page = serde_json::from_slice(raw).map_err(|_| "malformed page")?;
        if page.artifact_id != p.artifact
            || page.revision != p.revision
            || page.start != p.start
            || page.values.len() != p.rows
            || !page.values.iter().all(|row| {
                row.len() == p.columns && row.iter().all(|v| v.is_none_or(f64::is_finite))
            })
        {
            return Err("invalid page");
        }
        let bytes = serde_json::to_vec(&page).map_err(|_| "encode failed")?;
        if bytes.len() > MAX_PAGE_BYTES {
            return Err("page too large");
        }
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn approved() -> (ProjectOwner, [u8; 24], Instant) {
        let now = Instant::now();
        let mut owner = ProjectOwner::default();
        owner.navigation_started();
        let doc = owner.navigation_finished().unwrap();
        assert!(owner.observe_mount(&doc, "p", "t", 1));
        let ticket = owner.begin_consent(now).unwrap();
        let grant = owner.finish_native_consent(&ticket, true, now).unwrap();
        (owner, grant, now)
    }
    const CAT:&[u8]=br#"{"projectId":"p","tables":[{"id":"a","name":"A","revision":2,"rowCount":2,"omittedColumnCount":1,"columns":[{"id":"v","name":"V","unit":"V"}]}],"workflows":[{"id":"w","name":"Flow","pages":[{"id":"page","name":"Test","testType":"Pulse"}]}]}"#;
    const PAGE: &[u8] = br#"{"artifactId":"a","revision":2,"start":0,"values":[[-1],[null]]}"#;
    #[test]
    fn scope_revision_and_raw_null_preserved() {
        let (owner, g, now) = approved();
        let mut b = SnapshotBroker::default();
        b.catalog(&owner, "p", "t", g, CAT, now).unwrap();
        let req = b.issue(&owner, "a", 2, 0, 100, now).unwrap();
        let raw = b.accept(&owner, req, PAGE, now).unwrap();
        let page: Page = serde_json::from_slice(&raw).unwrap();
        assert_eq!(page.values, vec![vec![Some(-1.0)], vec![None]]);
        assert!(b.accept(&owner, req, PAGE, now).is_err());
        assert!(b.issue(&owner, "a", 1, 0, 1, now).is_err());
        assert!(b.issue(&owner, "a", 2, 3, 1, now).is_err())
    }
    #[test]
    fn stale_mount_or_rotation_denies_pending() {
        let (mut owner, g, now) = approved();
        let mut b = SnapshotBroker::default();
        b.catalog(&owner, "p", "t", g, CAT, now).unwrap();
        let req = b.issue(&owner, "a", 2, 0, 100, now).unwrap();
        assert!(b.read_catalog(&owner, now).is_ok());
        assert_eq!(
            b.owner_range(&owner, req, now).unwrap(),
            serde_json::json!({"artifactId":"a","revision":2,"start":0,"limit":2})
        );
        owner.revoke_transport();
        assert!(b.read_catalog(&owner, now).is_err());
        assert!(b.owner_range(&owner, req, now).is_err());
        assert!(b.accept(&owner, req, PAGE, now).is_err());
        assert!(b.issue(&owner, "a", 2, 0, 1, now).is_err());
        b.revoke();
        assert!(b.catalog(&owner, "p", "t", g, CAT, now).is_err())
    }
    #[test]
    fn rejects_extra_private_fields_and_bad_shape() {
        let (owner, g, now) = approved();
        let mut b = SnapshotBroker::default();
        let raw = String::from_utf8(CAT.to_vec()).unwrap().replace(
            "\"unit\":\"V\"",
            "\"unit\":\"V\",\"credential\":\"private\"",
        );
        assert!(b.catalog(&owner, "p", "t", g, raw.as_bytes(), now).is_err());
        b.catalog(&owner, "p", "t", g, CAT, now).unwrap();
        let r = b.issue(&owner, "a", 2, 0, 100, now).unwrap();
        assert!(b
            .accept(
                &owner,
                r,
                br#"{"artifactId":"a","revision":2,"start":0,"values":[[-1,2],[null]]}"#,
                now
            )
            .is_err());
        let r = b.issue(&owner, "a", 2, 0, 1, now).unwrap();
        assert!(b.accept(&owner, r, PAGE, now).is_err())
    }
    #[test]
    fn bounded_inflight_and_expiry() {
        let (owner, g, now) = approved();
        let mut b = SnapshotBroker::default();
        b.catalog(&owner, "p", "t", g, CAT, now).unwrap();
        for _ in 0..MAX_PENDING {
            b.issue(&owner, "a", 2, 0, 1, now).unwrap();
        }
        assert!(b.issue(&owner, "a", 2, 0, 1, now).is_err());
        let later = now + TTL;
        let r = b.issue(&owner, "a", 2, 0, 1, later).unwrap();
        assert!(b.accept(&owner, r, PAGE, later + TTL).is_err());
        assert!(b
            .catalog(&owner, "p", "t", g, &vec![b' '; MAX_CATALOG_BYTES + 1], now)
            .is_err())
    }
    #[test]
    fn catalog_refresh_invalidates_old_revision_reply() {
        let (owner, g, now) = approved();
        let mut b = SnapshotBroker::default();
        b.catalog(&owner, "p", "t", g, CAT, now).unwrap();
        let req = b.issue(&owner, "a", 2, 0, 2, now).unwrap();
        let new = String::from_utf8(CAT.to_vec())
            .unwrap()
            .replace("\"revision\":2", "\"revision\":3");
        b.catalog(&owner, "p", "t", g, new.as_bytes(), now).unwrap();
        assert!(b.accept(&owner, req, PAGE, now).is_err());
        assert!(b.issue(&owner, "a", 2, 0, 1, now).is_err());
    }
}

#[cfg(test)]
#[test]
fn view_approval_rejects_same_id_resurrection_schema_or_scope_expansion() {
    let raw = serde_json::json!({
       "projectId":"p",
       "tables":[{"id":"t","name":"Voltage","revision":4,"lifetime":2,"rowCount":2,"omittedColumnCount":0,
                  "columns":[{"id":"v","name":"Voltage","unit":"V"}]}],
       "workflows":[]
    });
    let initial = Catalog::for_analysis(raw.to_string().as_bytes(), "p").unwrap();
    let view = initial.first_view_table().unwrap();
    let baseline = &raw["tables"][0];
    assert!(view.matches_header(&baseline.to_string(), Some(4)));
    let mut next = baseline.clone();
    next["revision"] = 5.into();
    assert!(view.matches_header(&next.to_string(), Some(5)));
    assert!(!view.matches_header(&next.to_string(), Some(4)));
    for (name, replacement) in [
        ("lifetime", 5.into()),
        ("rowCount", 3.into()),
        ("omittedColumnCount", 1.into()),
        (
            "columns",
            serde_json::json!([{"id":"private","name":"Private","unit":"V"}]),
        ),
    ] {
        let mut wrong = next.clone();
        wrong[name] = replacement;
        assert!(!view.matches_header(&wrong.to_string(), None), "{name}");
    }
    let mut replaced = raw.clone();
    replaced["tables"][0] = next.clone();
    replaced["tables"][0]["lifetime"] = 5.into();
    assert!(!Catalog::for_analysis(replaced.to_string().as_bytes(), "p")
        .unwrap()
        .restrict_to(&view));
}

#[cfg(test)]
#[test]
fn project_index_requires_exact_cursor_revision_and_explicit_omissions() {
    let mut page = serde_json::json!({
      "projectId":"p","revision":8,"total":19,"offset":8,"nextOffset":16,
      "omittedTableCount":7,"legacyTableCount":1,"tables":[{"id":"t","name":"T","revision":7,"lifetime":3,"classification":"legacy-iv",
      "rowCount":2,"omittedColumnCount":0,"columns":[{"id":"v","name":"V","unit":"V"}]}]
    });
    let valid = |page: &serde_json::Value, offset, rev| {
        ProjectIndexPage::checked(page.to_string().as_bytes(), "p", offset, rev).is_some()
    };
    assert!(valid(&page, 8, Some(8)));
    assert!(!valid(&page, 8, Some(7)));
    assert!(!valid(&page, 8, None));
    assert!(!valid(&page, 0, Some(8)));
    page["omittedTableCount"] = 8.into();
    assert!(!valid(&page, 8, Some(8)));
    page["omittedTableCount"] = 7.into();
    page["tables"][0]["lifetime"] = serde_json::Value::Null;
    assert!(!valid(&page, 8, Some(8)));
}

#[cfg(test)]
#[test]
fn workflow_webview_envelope_keeps_full_uint32_and_strict_page_contract() {
    use WorkflowWireFailure::*;
    // Same stamp as the actual hosted 35-test fixture and JS-producer
    // regression. A WebView2 object result may be serialized as a JSON
    // double; canonical JSON from JS preserves the exact integer token.
    let row = serde_json::json!({"workflowId":"f","workflowName":"Fixture workflow",
        "test":{"id":"test-0","name":"Fixture test 0","testType":"smu-list-pulse"}});
    let mut page = serde_json::json!({"projectId":"p","revision":4202990926u64,
        "offset":0,"total":1,"omitted":0,"nextOffset":null,"rows":[row]});
    let wire = |v: &serde_json::Value| serde_json::to_vec(&v.to_string()).unwrap();
    let first = wire(&page);
    assert!(WorkflowIndex::checked_webview(&first, "p", 0, None).is_ok());
    assert!(WorkflowIndex::checked_webview(&first, "p", 0, Some(4202990926)).is_ok());
    assert_eq!(WorkflowIndex::checked_webview(&first, "q", 0, None).err(), Some(Scope));
    assert_eq!(WorkflowIndex::checked_webview(&first, "p", 0, Some(1)).err(), Some(Cursor));
    assert_eq!(WorkflowIndex::checked_webview(&first, "p", 1, None).err(), Some(Cursor));
    let direct = page.to_string();
    assert_eq!(WorkflowIndex::checked_webview(direct.as_bytes(), "p", 0, None).err(), Some(Envelope));
    let double_wrapped = serde_json::to_vec(&String::from_utf8(first).unwrap()).unwrap();
    assert_eq!(WorkflowIndex::checked_webview(&double_wrapped, "p", 0, None).err(), Some(Schema));
    let float = direct.replace("4202990926", "4202990926.0");
    let float_wire = serde_json::to_vec(&float).unwrap();
    assert_eq!(WorkflowIndex::checked_webview(&float_wire, "p", 0, None).err(), Some(Schema));
    page["revision"] = (u32::MAX as u64 + 1).into();
    assert_eq!(WorkflowIndex::checked_webview(&wire(&page), "p", 0, None).err(), Some(Cursor));
    page["revision"] = 4202990926u64.into();
    page["rows"][0]["test"]["testType"] = "".into();
    assert_eq!(WorkflowIndex::checked_webview(&wire(&page), "p", 0, None).err(), Some(Rows));
    assert_eq!(WorkflowIndex::checked_webview(&vec![b' '; WORKFLOW_WEBVIEW_CAP + 1], "p", 0, None).err(), Some(Envelope));
    let oversized_inner = serde_json::to_vec(&" ".repeat(MAX_CATALOG_BYTES + 1)).unwrap();
    assert_eq!(WorkflowIndex::checked_webview(&oversized_inner, "p", 0, None).err(), Some(Schema));
}

// Separate native-only paired receiver; existing sender/parser contracts unchanged.
#[cfg(feature="paired-peer")]
#[path="lan_project_remote_snapshot.rs"]
pub(crate) mod remote_receiver;
