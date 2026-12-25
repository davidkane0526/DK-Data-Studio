//! Shared typed schemas and remote receiver, not the native owner broker.
#[path="../../src-tauri/src/lan_project_snapshot_types.rs"]
mod types;
pub(crate) use types::{Catalog,Page,ProjectIndexPage,WorkflowIndex,WorkflowWireFailure,ApprovedTable,catalog_for_public_table,WORKFLOW_WEBVIEW_CAP};
use types::{id,Table,MAX_CATALOG_BYTES,MAX_PAGE_BYTES,MAX_ROWS,MAX_SAFE};
#[path="../../src-tauri/src/lan_project_remote_snapshot.rs"]
pub(crate) mod remote_receiver;
