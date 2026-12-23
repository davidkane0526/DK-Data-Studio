// Private, memory-only mirror for one exact scoped table. No renderer IPC,
// filesystem write or route. It must be fed by a separately trusted producer.
use std::collections::HashSet;

const CHUNK: usize = 100;
const MAX_COLS: usize = 32;
const MAX_CELLS: usize = 4 * 1024 * 1024; // <=64 MiB Option<f64> values
const MAX_SAFE: u64 = 9_007_199_254_740_991;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Scope {
    pub project: String,
    pub tab: String,
    pub generation: u64,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Table {
    pub id: String,
    pub revision: u64,
    pub columns: Vec<String>, // already selected public exact IDs, in fixed order
    pub rows: usize,
}
#[derive(Debug)]
pub(crate) struct Rows {
    pub artifact_id: String,
    pub revision: u64,
    pub start: usize,
    pub values: Vec<Vec<Option<f64>>>,
}
struct Mirror {
    table: Table,
    chunks: Vec<Box<[Option<f64>]>>,
    finished_rows: usize,
    complete: bool,
}
#[derive(Default)]
pub(crate) struct CommittedMirror {
    scope: Option<Scope>,
    revision_floor: u64,
    last_generation: u64,
    tombstone: bool,
    mirror: Option<Mirror>,
}

fn id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 160 && !s.chars().any(char::is_control)
}

impl CommittedMirror {
    pub(crate) fn bind(&mut self, scope: Scope) -> bool {
        if !id(&scope.project) || !id(&scope.tab) || !(1..=MAX_SAFE).contains(&scope.generation) {
            return false;
        }
        if self.last_generation >= scope.generation {
            return false;
        }
        self.last_generation = scope.generation;
        self.scope = Some(scope);
        self.mirror = None;
        self.revision_floor = 0;
        self.tombstone = false;
        true
    }

    pub(crate) fn retire(&mut self) {
        self.scope = None;
        self.mirror = None;
    }

    // Called on actual commit/replacement/removal, before any new revision can
    // be served. No source state changes; drop stale copies only.
    pub(crate) fn invalidate(&mut self, scope: &Scope, revision: u64, removed: bool) -> bool {
        if self.scope.as_ref() != Some(scope)
            || !(1..=MAX_SAFE).contains(&revision)
            || revision <= self.revision_floor
        {
            return false;
        }
        self.mirror = None;
        self.revision_floor = revision;
        self.tombstone = removed;
        true
    }

    pub(crate) fn begin(&mut self, scope: &Scope, table: Table) -> bool {
        let mut ids = HashSet::new();
        if self.scope.as_ref() != Some(scope)
            || !id(&table.id)
            || table.revision < self.revision_floor
            || (self.tombstone && table.revision == self.revision_floor)
            || !(1..=MAX_SAFE).contains(&table.revision)
            || self.mirror.is_some()
            || table.columns.is_empty()
            || table.columns.len() > MAX_COLS
            || !table.columns.iter().all(|s| id(s) && ids.insert(s))
            || table
                .rows
                .checked_mul(table.columns.len())
                .is_none_or(|n| n > MAX_CELLS)
        {
            return false;
        }
        self.revision_floor = table.revision;
        self.tombstone = false;
        let complete = table.rows == 0;
        self.mirror = Some(Mirror {
            table,
            chunks: vec![],
            finished_rows: 0,
            complete,
        });
        true
    }

    // Only contiguous fixed-size blocks with the announced exact public
    // columns are accepted; ownership must already be validated by the caller.
    pub(crate) fn push(
        &mut self,
        scope: &Scope,
        table: &str,
        revision: u64,
        start: usize,
        columns: &[String],
        values: Vec<Option<f64>>,
    ) -> bool {
        if self.scope.as_ref() != Some(scope) {
            return false;
        }
        let Some(m) = self.mirror.as_mut() else {
            return false;
        };
        let count = (m.table.rows - m.finished_rows).min(CHUNK);
        if m.complete
            || m.table.id != table
            || m.table.revision != revision
            || m.finished_rows != start
            || m.table.columns != columns
            || values.len() != count * columns.len()
            || values.iter().any(|n| n.is_some_and(|v| !v.is_finite()))
        {
            return false;
        }
        m.chunks.push(values.into_boxed_slice());
        m.finished_rows += count;
        m.complete = m.finished_rows == m.table.rows;
        true
    }

    pub(crate) fn read(
        &self,
        scope: &Scope,
        artifact_id: &str,
        revision: u64,
        start: usize,
        limit: usize,
    ) -> Option<Rows> {
        if self.scope.as_ref() != Some(scope) || !(1..=CHUNK).contains(&limit) {
            return None;
        }
        let m = self.mirror.as_ref()?;
        if !m.complete
            || m.table.id != artifact_id
            || m.table.revision != revision
            || start > m.table.rows
        {
            return None;
        }
        let width = m.table.columns.len();
        let values = (start..(start + limit).min(m.table.rows))
            .map(|row| {
                let i = (row % CHUNK) * width;
                m.chunks[row / CHUNK][i..i + width].to_vec()
            })
            .collect();
        Some(Rows {
            artifact_id: artifact_id.into(),
            revision,
            start,
            values,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_revision_atomic_ranges_and_no_stale_rows() {
        let scope = Scope {
            project: "unsaved".into(),
            tab: "a".into(),
            generation: 1,
        };
        let table = Table {
            id: "iv".into(),
            revision: 7,
            columns: vec!["v".into(), "i".into()],
            rows: 103,
        };
        let mut m = CommittedMirror::default();
        assert!(m.bind(scope.clone()));
        assert!(m.begin(&scope, table.clone()));
        let data = (0..200).map(|n| Some(n as f64)).collect();
        assert!(m.push(&scope, "iv", 7, 0, &table.columns, data));
        assert!(m.read(&scope, "iv", 7, 0, 100).is_none());
        assert!(!m.push(
            &scope,
            "iv",
            7,
            100,
            &["v".into(), "rawCommand".into()],
            vec![Some(9.); 6]
        ));
        assert!(!m.push(&scope, "iv", 7, 99, &table.columns, vec![Some(9.); 6]));
        assert!(m.push(
            &scope,
            "iv",
            7,
            100,
            &table.columns,
            vec![None, Some(-1.), Some(-2.), Some(-3.), Some(-4.), Some(-5.)]
        ));
        let page = m.read(&scope, "iv", 7, 99, 100).unwrap();
        assert_eq!(
            (page.artifact_id.as_str(), page.revision, page.start),
            ("iv", 7, 99)
        );
        assert_eq!(
            page.values,
            vec![
                vec![Some(198.), Some(199.)],
                vec![None, Some(-1.)],
                vec![Some(-2.), Some(-3.)],
                vec![Some(-4.), Some(-5.)]
            ]
        );
        assert!(m.read(&scope, "other", 7, 0, 1).is_none());
        assert!(m.invalidate(&scope, 8, true));
        assert!(m.read(&scope, "iv", 7, 99, 1).is_none());
        assert!(!m.begin(
            &scope,
            Table {
                revision: 8,
                ..table.clone()
            }
        ));
        assert!(!m.begin(&scope, table.clone()));
        m.retire();
        assert!(!m.bind(scope.clone()));
        let fresh = Scope {
            generation: 2,
            ..scope.clone()
        };
        assert!(m.bind(fresh));
        assert!(!m.begin(&scope, table));
    }
}
