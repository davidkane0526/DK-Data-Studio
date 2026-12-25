//! Pure bounded current-project typed snapshot/schema. No native owner,
//! Tauri/runtime, storage or listener. Host adapter owns authorization.
use serde::{Deserialize,Serialize};
use std::collections::HashSet;

pub(super) const MAX_CATALOG_BYTES: usize = 256 * 1024;
// The JS owner returns a canonical JSON string for this projection. Its
// WebView2 JSON string envelope can escape each byte; the inner bound is
// still exactly MAX_CATALOG_BYTES and no other projection gets this budget.
pub(crate) const WORKFLOW_WEBVIEW_CAP: usize = MAX_CATALOG_BYTES * 6 + 2;
pub(super) const MAX_PAGE_BYTES: usize = 96 * 1024;
const MAX_TABLES: usize = 512;
const MAX_COLUMNS: usize = 32;
pub(super) const MAX_ROWS: usize = 100;
const MAX_WORKFLOWS: usize = 128;
const MAX_PAGES: usize = 512;
pub(super) const MAX_SAFE: u64 = 9_007_199_254_740_991;

pub(super) fn id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 160 && !s.chars().any(char::is_control)
}
fn label(s: &str, max: usize) -> bool {
    s.chars().count() <= max && !s.chars().any(char::is_control)
}
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Column {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) unit: String,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Table {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) revision: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) lifetime: Option<u64>,
    pub(super) row_count: u64,
    pub(super) omitted_column_count: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) classification: Option<String>,
    pub(super) columns: Vec<Column>,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct TestPage {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) test_type: String,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Workflow {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) pages: Vec<TestPage>,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Catalog {
    pub(super) project_id: String,
    pub(super) tables: Vec<Table>,
    #[serde(default)]
    pub(super) workflows: Vec<Workflow>,
}
// Typed catalog page for the separate project-wide mode. No route or native
// production supplier may use it merely by enabling single-table consent.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ProjectIndexPage {
    pub(super) project_id: String,
    pub(super) revision: u64,
    pub(super) total: u64,
    pub(super) offset: u64,
    pub(super) next_offset: Option<u64>,
    pub(super) omitted_table_count: u64,
    pub(super) legacy_table_count: u64,
    pub(super) tables: Vec<Table>,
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
pub(super) struct WorkflowIndexRow {
    pub(super) workflow_id: String,
    pub(super) workflow_name: String,
    pub(super) test: Option<TestPage>,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct WorkflowIndex {
    pub(super) project_id: String,
    pub(super) revision: u64,
    pub(super) total: u64,
    pub(super) offset: u64,
    pub(super) omitted: u64,
    pub(super) next_offset: Option<u64>,
    pub(super) rows: Vec<WorkflowIndexRow>,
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
    pub(super) fn validate(&self, project: &str) -> bool {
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
    pub(super) artifact_id: String,
    pub(super) revision: u64,
    pub(super) start: u64,
    pub(super) values: Vec<Vec<Option<f64>>>,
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

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn pure_public_range_schema_preserves_null_and_rejects_private_or_mismatched_header(){
        let header=r#"{"id":"iv","name":"Numeric","classification":"dkts-committed","lifetime":1,"revision":2,"rowCount":2,"omittedColumnCount":1,"columns":[{"id":"v","name":"Voltage","unit":"V"}]}"#;
        let rows=br#"{"artifactId":"iv","revision":2,"start":0,"values":[[-3.5],[null]]}"#;
        let page=Page::checked_public_range(rows,header,"p","iv",1,2,0,100).unwrap();
        assert_eq!(page.values,vec![vec![Some(-3.5)],vec![None]]);
        assert!(Page::checked_public_range(rows,header,"p","iv",2,2,0,100).is_none());
        assert!(Page::checked_public_range(rows,&header.replace("\"revision\":2","\"revision\":3"),"p","iv",1,2,0,100).is_none());
        assert!(Page::checked_public_range(rows,&header.replace("\"unit\":\"V\"","\"unit\":\"V\",\"credential\":\"private\""),"p","iv",1,2,0,100).is_none());
        assert!(Page::checked_public_range(br#"{"artifactId":"iv","revision":2,"start":0,"values":[[-3.5,99],[null]]}"#,header,"p","iv",1,2,0,100).is_none());
        assert!(Page::checked_public_range(br#"{"artifactId":"iv","revision":2,"start":0,"values":[[-3.5],[null]],"private":true}"#,header,"p","iv",1,2,0,100).is_none());
    }
}
