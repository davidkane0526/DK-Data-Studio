//! Shared bounded read-only current-project projection contract. No HTTP,
//! Tauri window, renderer or storage authority. A host adapter owns its lease.
use std::{future::Future,pin::Pin,sync::Arc};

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
pub(crate) fn project_path(path: &str) -> bool {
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

