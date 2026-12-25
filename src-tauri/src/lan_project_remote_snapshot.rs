//! Native-only typed consumer for one explicitly consented paired project
//! view. The TLS receiver separately pins the exact ephemeral lease instance.
//! This model never imports/writes a local project or grants an operation.
use super::{id,Page,ProjectIndexPage,WorkflowIndex,Table,MAX_CATALOG_BYTES,MAX_PAGE_BYTES,MAX_ROWS,MAX_SAFE};
use crate::lan_project_projection::ProjectOutput;

#[derive(Clone,Copy)]
pub(crate) enum RemoteRead {
    Index {offset:u64,revision:Option<u64>},
    Workflows {offset:u64,revision:Option<u64>},
    Rows {start:u64,limit:u8},
}
#[derive(Clone,Copy)]
struct Cursor {revision:u64,total:u64}
enum PreparedKind {
    Index {offset:u64,revision:Option<u64>},
    Workflows {offset:u64,revision:Option<u64>},
    Rows {header:Table,start:u64,limit:u8},
}
pub(crate) struct PreparedRead {
    generation:u64,
    kind:PreparedKind,
}
fn cursor_allowed(cursor:Option<Cursor>,offset:u64,revision:Option<u64>)->bool {
    match revision {
        None=>offset==0,
        Some(revision)=>cursor.is_some_and(|current|revision==current.revision && offset<=current.total),
    }
}
fn index_query(route:&str,offset:u64,revision:Option<u64>)->String {
    let mut path=format!("/api/desktop-project/{route}?offset={offset}");
    if let Some(rev)=revision {path.push_str(&format!("&revision={rev}"))}
    path
}
fn encode_id(id:&str)->String {
    const HEX:&[u8;16]=b"0123456789ABCDEF";
    let mut out=String::with_capacity(id.len());
    for b in id.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b,b'-'|b'_'|b'.'|b'~') {out.push(b as char)}
        else {out.push('%');out.push(HEX[(b>>4) as usize] as char);out.push(HEX[(b&15) as usize] as char)}
    }
    out
}
impl PreparedRead {
    pub(crate) fn query(&self)->String {
        match &self.kind {
            PreparedKind::Index{offset,revision}=>index_query("index",*offset,*revision),
            PreparedKind::Workflows{offset,revision}=>index_query("workflows",*offset,*revision),
            PreparedKind::Rows{header,start,limit}=>format!(
                "/api/desktop-project/rows?id={}&lifetime={}&revision={}&start={start}&limit={limit}",
                encode_id(&header.id),header.lifetime.expect("validated table lifetime"),header.revision),
        }
    }
}

#[derive(Default)]
pub(crate) struct RemoteProjectSnapshot {
    project:Option<String>,
    generation:u64,
    retired:bool,
    index:Option<Cursor>,
    workflows:Option<Cursor>,
    // At most one bounded eight-table index page; no retained raw table rows,
    // opaque metadata, complete remote history, or local project object.
    tables:Vec<Table>,
    selected:Option<Table>,
}
impl RemoteProjectSnapshot {
    fn advance(&mut self)->bool {
        if let Some(next)=self.generation.checked_add(1) {self.generation=next;true}
        else {self.retired=true;false}
    }
    // A transport interruption clears the view but never clears its pinned
    // project identity or makes a retired model live again. Retry of the
    // same TLS lease can refresh from offset zero without another prompt.
    pub(crate) fn clear_view(&mut self) {
        self.index=None;self.workflows=None;self.tables.clear();self.selected=None;
        self.advance();
    }
    fn retire(&mut self) {self.retired=true;self.clear_view()}
    pub(crate) fn prepare(&self,request:RemoteRead)->Option<PreparedRead> {
        if self.retired {return None}
        let kind=match request {
            RemoteRead::Index{offset,revision} if cursor_allowed(self.index,offset,revision)=>
                PreparedKind::Index{offset,revision},
            RemoteRead::Workflows{offset,revision} if cursor_allowed(self.workflows,offset,revision)=>
                PreparedKind::Workflows{offset,revision},
            RemoteRead::Rows{start,limit} if (1..=MAX_ROWS).contains(&(limit as usize)) && start<=MAX_SAFE=>{
                let header=self.selected.clone()?;
                if start>header.row_count || header.lifetime.is_none() {return None}
                PreparedKind::Rows{header,start,limit}
            }
            _=>return None,
        };
        Some(PreparedRead{generation:self.generation,kind})
    }
    pub(crate) fn select(&mut self,artifact:&str,lifetime:u64,revision:u64)->bool {
        if self.retired {return false}
        let table=id(artifact).then(||self.tables.iter().find(|t|t.id==artifact && t.lifetime==Some(lifetime) && t.revision==revision).cloned()).flatten();
        let Some(table)=table else {self.selected=None;self.advance();return false};
        if !self.advance() {self.clear_view();return false}
        self.selected=Some(table);true
    }
    // An outdated local prepared request cannot change the current view. A
    // malformed/mismatching authenticated response is a failed peer view,
    // and no later response can renew the retired typed session.
    pub(crate) fn accept(&mut self,request:PreparedRead,raw:&[u8])->Option<ProjectOutput> {
        if self.retired || request.generation!=self.generation {return None}
        let output=match request.kind {
            PreparedKind::Index{offset,revision}=>self.accept_index(raw,offset,revision),
            PreparedKind::Workflows{offset,revision}=>self.accept_workflows(raw,offset,revision),
            PreparedKind::Rows{header,start,limit}=>self.accept_rows(raw,&header,start,limit),
        };
        if output.is_none() {self.retire();return None}
        if !self.advance() {self.clear_view();return None}
        output
    }
    fn accept_index(&mut self,raw:&[u8],offset:u64,revision:Option<u64>)->Option<ProjectOutput> {
        if raw.len()>MAX_CATALOG_BYTES || !cursor_allowed(self.index,offset,revision) {return None}
        // First response is bounded and strictly typed before establishing
        // remote project identity. Once pinned, no response chooses it.
        let project=match &self.project {
            Some(project)=>project.clone(),
            None=>serde_json::from_slice::<ProjectIndexPage>(raw).ok()?.project_id,
        };
        let page=ProjectIndexPage::checked(raw,&project,offset,revision)?;
        if self.project.is_none() {self.project=Some(project)}
        self.index=Some(Cursor{revision:page.revision,total:page.total});
        // Live refresh should not make the user reselect on every numerical
        // revision. Preserve only the same committed lifetime and exact
        // visible column schema on this bounded page, then use the NEW header.
        // A same-ID replacement or different schema requires new selection.
        self.selected=self.selected.as_ref().and_then(|old|page.tables.iter()
            .find(|table|table.id==old.id && table.lifetime==old.lifetime && table.columns==old.columns).cloned());
        self.tables=page.tables.clone();
        Some(ProjectOutput::Index(page))
    }
    fn accept_workflows(&mut self,raw:&[u8],offset:u64,revision:Option<u64>)->Option<ProjectOutput> {
        if raw.len()>MAX_CATALOG_BYTES || !cursor_allowed(self.workflows,offset,revision) {return None}
        let project=match &self.project {
            Some(project)=>project.clone(),
            None=>serde_json::from_slice::<WorkflowIndex>(raw).ok()?.project_id,
        };
        let page=WorkflowIndex::checked(raw,&project,offset,revision)?;
        if self.project.is_none() {self.project=Some(project)}
        self.workflows=Some(Cursor{revision:page.revision,total:page.total});
        Some(ProjectOutput::Workflows(page))
    }
    fn accept_rows(&self,raw:&[u8],header:&Table,start:u64,limit:u8)->Option<ProjectOutput> {
        if raw.len()>MAX_PAGE_BYTES || self.project.is_none() || !(1..=MAX_ROWS).contains(&(limit as usize)) {
            return None;
        }
        let current=self.selected.as_ref()?;
        if current.id!=header.id || current.lifetime!=header.lifetime || header.lifetime.is_none() ||
           current.revision!=header.revision || current.row_count!=header.row_count || current.columns!=header.columns ||
           start>header.row_count {
            return None;
        }
        let page:Page=serde_json::from_slice(raw).ok()?;
        let rows=(header.row_count-start).min(limit as u64) as usize;
        if page.artifact_id!=header.id || page.revision!=header.revision || page.start!=start ||
            page.values.len()!=rows || !page.values.iter().all(|row|row.len()==header.columns.len() &&
            row.iter().all(|v|v.is_none_or(f64::is_finite))) {
            return None;
        }
        Some(ProjectOutput::Rows(page))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lan_project_projection::{projection,Projection};
    const INDEX:&[u8]=br#"{"projectId":"p","revision":2,"total":1,"offset":0,"nextOffset":null,"omittedTableCount":0,"legacyTableCount":0,"tables":[{"id":"iv","name":"Sampling","classification":"dkts-committed","lifetime":1,"revision":2,"rowCount":1,"omittedColumnCount":0,"columns":[{"id":"v","name":"Voltage","unit":"V"}]}]}"#;
    const FLOWS:&[u8]=br#"{"projectId":"p","revision":4,"total":1,"offset":0,"omitted":0,"nextOffset":null,"rows":[{"workflowId":"flow","workflowName":"Flow","test":{"id":"test","name":"Sweep","testType":"dc"}}]}"#;
    const ROWS:&[u8]=br#"{"artifactId":"iv","revision":2,"start":0,"values":[[-3.5]]}"#;
    const INDEX_START:RemoteRead=RemoteRead::Index{offset:0,revision:None};
    const FLOWS_START:RemoteRead=RemoteRead::Workflows{offset:0,revision:None};
    const ROW_START:RemoteRead=RemoteRead::Rows{start:0,limit:1};
    fn initial()->RemoteProjectSnapshot {
        let mut model=RemoteProjectSnapshot::default();
        let request=model.prepare(INDEX_START).unwrap();
        assert!(matches!(model.accept(request,INDEX),Some(ProjectOutput::Index(_))));
        model
    }
    #[test]
    fn exact_remote_project_pin_and_independent_cursor_revision() {
        let mut model=RemoteProjectSnapshot::default();
        assert!(model.prepare(RemoteRead::Index{offset:1,revision:None}).is_none());
        assert!(model.prepare(RemoteRead::Index{offset:0,revision:Some(2)}).is_none());
        let request=model.prepare(FLOWS_START).unwrap();
        assert!(matches!(model.accept(request,FLOWS),Some(ProjectOutput::Workflows(_))));
        assert_eq!(model.project.as_deref(),Some("p"));
        let request=model.prepare(INDEX_START).unwrap();
        assert!(matches!(model.accept(request,INDEX),Some(ProjectOutput::Index(_))));
        assert!(model.prepare(RemoteRead::Index{offset:1,revision:Some(2)}).is_some());
        assert!(model.prepare(RemoteRead::Index{offset:2,revision:Some(2)}).is_none());
        assert!(model.prepare(RemoteRead::Index{offset:1,revision:Some(4)}).is_none());
        assert!(model.prepare(RemoteRead::Workflows{offset:1,revision:Some(4)}).is_some());
        assert!(model.prepare(RemoteRead::Workflows{offset:1,revision:Some(2)}).is_none());
        let changed=String::from_utf8_lossy(INDEX).replace("\"projectId\":\"p\"","\"projectId\":\"other\"");
        let request=model.prepare(INDEX_START).unwrap();
        assert!(model.accept(request,changed.as_bytes()).is_none());
        assert!(model.retired);assert_eq!(model.project.as_deref(),Some("p"));
        assert!(model.prepare(INDEX_START).is_none());
    }
    #[test]
    fn selected_lifetime_revision_and_exact_numeric_dimensions() {
        let mut model=initial();
        assert!(model.prepare(ROW_START).is_none());
        assert!(!model.select("iv",2,2));assert!(!model.select("iv",1,3));assert!(!model.select("other",1,2));
        assert!(model.select("iv",1,2));
        assert!(model.prepare(RemoteRead::Rows{start:2,limit:1}).is_none());
        assert!(model.prepare(RemoteRead::Rows{start:0,limit:101}).is_none());
        let request=model.prepare(ROW_START).unwrap();
        assert_eq!(request.query(),"/api/desktop-project/rows?id=iv&lifetime=1&revision=2&start=0&limit=1");
        let Some(ProjectOutput::Rows(page))=model.accept(request,ROWS) else {panic!("typed row denied")};
        assert_eq!(page.values,vec![vec![Some(-3.5)]]);
        for malformed in [
            br#"{"artifactId":"iv","revision":2,"start":0,"values":[[-3.5,2]]}"#.as_slice(),
            br#"{"artifactId":"iv","revision":2,"start":0,"values":[]}"#,
            br#"{"artifactId":"iv","revision":3,"start":0,"values":[[-3.5]]}"#,
            br#"{"artifactId":"other","revision":2,"start":0,"values":[[-3.5]]}"#,
            br#"{"artifactId":"iv","revision":2,"start":1,"values":[[-3.5]]}"#,
            br#"{"artifactId":"iv","revision":2,"start":0,"values":[[-3.5]],"raw":"private"}"#,
        ] {
            let mut invalid=initial();assert!(invalid.select("iv",1,2));
            let request=invalid.prepare(ROW_START).unwrap();
            assert!(invalid.accept(request,malformed).is_none());
            assert!(invalid.retired);assert!(invalid.prepare(ROW_START).is_none());
        }
    }
    #[test]
    fn stale_prepared_request_and_transport_clear_never_release_old_project() {
        let mut model=initial();assert!(model.select("iv",1,2));
        let stale=model.prepare(ROW_START).unwrap();
        let fresh=model.prepare(INDEX_START).unwrap();
        assert!(model.accept(fresh,INDEX).is_some());
        assert!(model.accept(stale,ROWS).is_none());
        assert!(model.prepare(ROW_START).is_some(),"Unchanged live header should preserve selection");
        model.clear_view();assert_eq!(model.project.as_deref(),Some("p"));
        assert!(!model.select("iv",1,2));
        let request=model.prepare(INDEX_START).unwrap();
        assert!(model.accept(request,INDEX).is_some());
        let stale_revision=String::from_utf8_lossy(INDEX).replace("\"revision\":2","\"revision\":3");
        let request=model.prepare(RemoteRead::Index{offset:0,revision:Some(2)}).unwrap();
        assert!(model.accept(request,stale_revision.as_bytes()).is_none());
        assert!(model.retired);
    }
    #[test]
    fn live_index_refresh_preserves_only_same_table_lifetime_and_schema() {
        let mut model=initial();assert!(model.select("iv",1,2));
        let old_request=model.prepare(ROW_START).unwrap();
        let new_index=String::from_utf8_lossy(INDEX).replace("\"revision\":2","\"revision\":3");
        let refresh=model.prepare(INDEX_START).unwrap();
        assert!(model.accept(refresh,new_index.as_bytes()).is_some());
        assert!(model.accept(old_request,ROWS).is_none());
        let request=model.prepare(ROW_START).unwrap();
        assert!(request.query().contains("lifetime=1&revision=3"));
        let new_rows=String::from_utf8_lossy(ROWS).replace("\"revision\":2","\"revision\":3");
        assert!(matches!(model.accept(request,new_rows.as_bytes()),Some(ProjectOutput::Rows(_))));
        let replacement=new_index.replace("\"lifetime\":1","\"lifetime\":2");
        let refresh=model.prepare(INDEX_START).unwrap();
        assert!(model.accept(refresh,replacement.as_bytes()).is_some());
        assert!(model.prepare(ROW_START).is_none());
        assert!(!model.select("iv",1,3));assert!(model.select("iv",2,3));
        let changed_schema=replacement.replace("\"unit\":\"V\"","\"unit\":\"mV\"");
        let refresh=model.prepare(INDEX_START).unwrap();
        assert!(model.accept(refresh,changed_schema.as_bytes()).is_some());
        assert!(model.prepare(ROW_START).is_none());
    }
    #[test]
    fn exact_artifact_identifier_is_encoded_never_interpreted_as_query() {
        let mut model=RemoteProjectSnapshot::default();
        let unusual="iv?x=&雪";
        let raw=String::from_utf8_lossy(INDEX).replace("\"id\":\"iv\"",&format!("\"id\":\"{unusual}\""));
        let request=model.prepare(INDEX_START).unwrap();
        assert!(model.accept(request,raw.as_bytes()).is_some());
        assert!(model.select(unusual,1,2));
        let query=model.prepare(ROW_START).unwrap().query();
        let (path,args)=query.split_once('?').unwrap();
        assert!(matches!(projection(path,Some(args)),Some(Projection::Rows{artifact_id,lifetime:Some(1),revision:2,start:0,limit:1}) if artifact_id==unusual));
        assert!(query.contains("iv%3Fx%3D%26%E9%9B%AA"));
    }
}
