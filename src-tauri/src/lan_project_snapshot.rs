// Bounded typed current-project transfer contract. No route, native IPC or
// renderer is connected here. Authorization remains the native ProjectOwner.
use crate::lan_project_owner::ProjectOwner;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};

const MAX_CATALOG_BYTES: usize = 256 * 1024;
// The JS owner returns a canonical JSON string for this projection. Its
// WebView2 JSON string envelope can escape each byte; the inner bound is
// still exactly MAX_CATALOG_BYTES and no other projection gets this budget.
pub(crate) const WORKFLOW_WEBVIEW_CAP: usize = MAX_CATALOG_BYTES * 6 + 2;
const MAX_PAGE_BYTES: usize = 96 * 1024;
const MAX_TABLES: usize = 512;
const MAX_COLUMNS: usize = 32;
const MAX_ROWS: usize = 100;
const MAX_PENDING: usize = 16;
const MAX_WORKFLOWS: usize = 128;
const MAX_PAGES: usize = 512;
const MAX_SAFE: u64 = 9_007_199_254_740_991;
const TTL: Duration = Duration::from_secs(10);

fn id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 160 && !s.chars().any(char::is_control)
}
fn label(s: &str, max: usize) -> bool {
    s.chars().count() <= max && !s.chars().any(char::is_control)
}
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Column {
    id: String,
    name: String,
    unit: String,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Table {
    id: String,
    name: String,
    revision: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    lifetime: Option<u64>,
    row_count: u64,
    omitted_column_count: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    classification: Option<String>,
    columns: Vec<Column>,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TestPage {
    id: String,
    name: String,
    test_type: String,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Workflow {
    id: String,
    name: String,
    pages: Vec<TestPage>,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Catalog {
    project_id: String,
    tables: Vec<Table>,
    #[serde(default)]
    workflows: Vec<Workflow>,
}
// Typed catalog page for the separate project-wide mode. No route or native
// production supplier may use it merely by enabling single-table consent.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ProjectIndexPage {
    project_id: String,
    revision: u64,
    total: u64,
    offset: u64,
    next_offset: Option<u64>,
    omitted_table_count: u64,
    legacy_table_count: u64,
    tables: Vec<Table>,
}
impl ProjectIndexPage {
    pub(crate) fn checked(
        raw: &[u8],
        project: &str,
        requested_offset: u64,
        expected_revision: Option<u64>,
    ) -> Option<Self> {
        if raw.len() > MAX_CATALOG_BYTES || (requested_offset != 0 && expected_revision.is_none()) {
            return None;
        }
        let page: Self = serde_json::from_slice(raw).ok()?;
        let scanned = page
            .omitted_table_count
            .checked_add(page.tables.len() as u64)?;
        let end = page.offset.checked_add(scanned)?;
        if page.project_id != project
            || !id(project)
            || page.offset != requested_offset
            || page.total > 100_000
            || page.revision > MAX_SAFE
            || scanned > 8
            || end > page.total
            || page.next_offset != (end < page.total).then_some(end)
            || page.legacy_table_count
                != page
                    .tables
                    .iter()
                    .filter(|t| {
                        matches!(
                            t.classification.as_deref(),
                            Some("dkts-legacy" | "legacy-iv")
                        )
                    })
                    .count() as u64
            || (scanned == 0 && end < page.total)
            || expected_revision.is_some_and(|revision| revision != page.revision)
            || page.tables.iter().any(|row| {
                row.revision > page.revision
                    || row.lifetime.is_none()
                    || !matches!(
                        row.classification.as_deref(),
                        Some("dkts-committed" | "dkts-legacy" | "legacy-iv")
                    )
            })
        {
            return None;
        }
        let catalog = Catalog {
            project_id: page.project_id.clone(),
            tables: page.tables.clone(),
            workflows: vec![],
        };
        catalog.validate(project).then_some(page)
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WorkflowIndexRow {
    workflow_id: String,
    workflow_name: String,
    test: Option<TestPage>,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct WorkflowIndex {
    project_id: String,
    revision: u64,
    total: u64,
    offset: u64,
    omitted: u64,
    next_offset: Option<u64>,
    rows: Vec<WorkflowIndexRow>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum WorkflowWireFailure {
    Envelope,
    Schema,
    Scope,
    Cursor,
    Rows,
}
impl WorkflowWireFailure {
    pub(crate) fn phase(self) -> &'static str {
        match self {
            Self::Envelope => "workflow-native-envelope-rejected",
            Self::Schema => "workflow-native-schema-rejected",
            Self::Scope => "workflow-native-scope-rejected",
            Self::Cursor => "workflow-native-cursor-rejected",
            Self::Rows => "workflow-native-row-rejected",
        }
    }
}
impl WorkflowIndex {
    // Native WebView2 gives exactly one JSON-encoded JS string. Don't
    // coerce floats, accept direct objects, or parse repeatedly.
    pub(crate) fn checked_webview(
        envelope: &[u8],
        project: &str,
        offset: u64,
        revision: Option<u64>,
    ) -> Result<Self, WorkflowWireFailure> {
        if envelope.len() > WORKFLOW_WEBVIEW_CAP {
            return Err(WorkflowWireFailure::Envelope);
        }
        let json: String = serde_json::from_slice(envelope)
            .map_err(|_| WorkflowWireFailure::Envelope)?;
        Self::checked_reason(json.as_bytes(), project, offset, revision)
    }
    pub(crate) fn checked(
        raw: &[u8],
        project: &str,
        offset: u64,
        revision: Option<u64>,
    ) -> Option<Self> {
        Self::checked_reason(raw, project, offset, revision).ok()
    }
    fn checked_reason(
        raw: &[u8],
        project: &str,
        offset: u64,
        revision: Option<u64>,
    ) -> Result<Self, WorkflowWireFailure> {
        use WorkflowWireFailure::*;
        if raw.len() > MAX_CATALOG_BYTES {
            return Err(Schema);
        }
        if offset > 0 && revision.is_none() {
            return Err(Cursor);
        }
        let page: Self = serde_json::from_slice(raw).map_err(|_| Schema)?;
        if page.project_id != project || !id(project) {
            return Err(Scope);
        }
        let end = offset.checked_add(page.rows.len() as u64).ok_or(Cursor)?;
        if page.offset != offset
            || page.revision > u32::MAX as u64
            || revision.is_some_and(|rev| rev != page.revision)
            || page.total > 100_000
            || page.omitted > MAX_SAFE
            || end > page.total
            || page.rows.len() > 32
            || page.next_offset != (end < page.total).then_some(end)
            || (end != page.total && page.rows.is_empty())
        {
            return Err(Cursor);
        }
        let mut tests = HashSet::new();
        if !page.rows.iter().all(|row| {
            id(&row.workflow_id)
                && label(&row.workflow_name, 120)
                && row.test.as_ref().is_none_or(|test| {
                    id(&test.id)
                        && tests.insert(test.id.as_str())
                        && label(&test.name, 120)
                        && label(&test.test_type, 64)
                        && !test.test_type.trim().is_empty()
                })
        }) {
            return Err(Rows);
        }
        Ok(page)
    }
}

pub(crate) fn catalog_for_public_table(
    raw: &str,
    project: &str,
    artifact: &str,
    lifetime: u64,
    revision: u64,
) -> Option<Vec<u8>> {
    let table: Table = serde_json::from_str(raw).ok()?;
    if table.id != artifact
        || table.lifetime != Some(lifetime)
        || table.revision != revision
        || !matches!(
            table.classification.as_deref(),
            Some("dkts-committed" | "dkts-legacy" | "legacy-iv")
        )
    {
        return None;
    }
    let catalog = Catalog {
        project_id: project.into(),
        tables: vec![table],
        workflows: Vec::new(),
    };
    catalog
        .validate(project)
        .then(|| serde_json::to_vec(&catalog).ok())
        .flatten()
}

// Explicit one-table approval. Neither a reused artifact ID nor a later
// table revision can increase the initial rows or change the selected schema.
#[derive(Clone)]
pub(crate) struct ApprovedTable(Table);
impl ApprovedTable {
    pub(crate) fn id(&self) -> &str {
        &self.0.id
    }
    pub(crate) fn rows(&self) -> u64 {
        self.0.row_count
    }
    pub(crate) fn display_name(&self) -> &str {
        if self.0.name.trim().is_empty() {
            &self.0.id
        } else {
            &self.0.name
        }
    }
    pub(crate) fn matches_header(&self, raw: &str, revision: Option<u64>) -> bool {
        serde_json::from_str::<Table>(raw).is_ok_and(|row| {
            self.matches(&row) && revision.is_none_or(|expected| expected == row.revision)
        })
    }
    fn matches(&self, row: &Table) -> bool {
        self.0.id == row.id
            && self.0.lifetime.is_some()
            && self.0.lifetime == row.lifetime
            && self.0.row_count == row.row_count
            && self.0.columns == row.columns
            && self.0.omitted_column_count == row.omitted_column_count
            && self.0.name == row.name
            && self.0.revision <= row.revision
            && row.revision <= MAX_SAFE
    }
}
impl Catalog {
    pub(crate) fn for_analysis(raw: &[u8], project: &str) -> Option<Self> {
        if raw.len() > MAX_CATALOG_BYTES {
            return None;
        }
        let catalog: Self = serde_json::from_slice(raw).ok()?;
        catalog.validate(project).then_some(catalog)
    }
    pub(crate) fn restrict_to(&mut self, approved: &ApprovedTable) -> bool {
        self.tables.retain(|table| approved.matches(table));
        self.tables.len() == 1
    }
    pub(crate) fn exact_revision(&self, artifact: &str) -> Option<u64> {
        self.tables
            .iter()
            .find(|table| table.id == artifact)
            .map(|t| t.revision)
    }
    pub(crate) fn first_view_table(&self) -> Option<ApprovedTable> {
        self.tables
            .iter()
            .find(|table| {
                (1..=10_000).contains(&table.row_count)
                    && table
                        .lifetime
                        .is_some_and(|id| id > 0 && id <= table.revision)
            })
            .cloned()
            .map(ApprovedTable)
    }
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
    fn validate(&self, project: &str) -> bool {
        let mut tables = HashSet::new();
        let mut flows = HashSet::new();
        let mut pages = 0usize;
        self.project_id == project
            && id(project)
            && self.tables.len() <= MAX_TABLES
            && self.workflows.len() <= MAX_WORKFLOWS
            && self.tables.iter().all(|t| {
                let mut cols = HashSet::new();
                id(&t.id)
                    && tables.insert(t.id.as_str())
                    && label(&t.name, 120)
                    && t.revision <= MAX_SAFE
                    && t.lifetime.is_none_or(|id| id > 0 && id <= t.revision)
                    && t.row_count <= MAX_SAFE
                    && t.omitted_column_count <= MAX_SAFE
                    && !t.columns.is_empty()
                    && t.columns.len() <= MAX_COLUMNS
                    && t.columns.iter().all(|c| {
                        id(&c.id)
                            && cols.insert(c.id.as_str())
                            && label(&c.name, 120)
                            && label(&c.unit, 32)
                    })
            })
            && self.workflows.iter().all(|w| {
                let mut ids = HashSet::new();
                pages += w.pages.len();
                id(&w.id)
                    && flows.insert(w.id.as_str())
                    && label(&w.name, 120)
                    && pages <= MAX_PAGES
                    && w.pages.iter().all(|p| {
                        id(&p.id)
                            && ids.insert(p.id.as_str())
                            && label(&p.name, 120)
                            && label(&p.test_type, 64)
                            && !p.test_type.trim().is_empty()
                    })
            })
    }
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Page {
    artifact_id: String,
    revision: u64,
    start: u64,
    values: Vec<Vec<Option<f64>>>,
}
impl Page {
    /// Typed helper-side revalidation against the exact header returned by
    /// an owner-attested parent. The native parent also verifies header
    /// before/after read; this does not create or transfer any approval.
    pub(crate) fn checked_public_range(raw:&[u8],header:&str,project:&str,artifact:&str,
        lifetime:u64,revision:u64,start:u64,limit:u8)->Option<Self>{
        if raw.len()>96*1024||header.len()>32*1024||!(1..=100).contains(&limit){return None}
        catalog_for_public_table(header,project,artifact,lifetime,revision)?;
        let table:Table=serde_json::from_str(header).ok()?;
        if start>table.row_count{return None}
        let page:Self=serde_json::from_slice(raw).ok()?;
        let rows=(table.row_count-start).min(u64::from(limit)) as usize;
        (page.artifact_id==artifact&&page.revision==revision&&page.start==start&&page.values.len()==rows&&
            page.values.iter().all(|row|row.len()==table.columns.len()&&row.iter().all(|cell|cell.is_none_or(f64::is_finite))))
            .then_some(page)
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
