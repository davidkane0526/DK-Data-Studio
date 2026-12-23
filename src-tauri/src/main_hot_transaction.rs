//! Native-process-preserving main/SUPER candidate transaction foundation.
//! It stores an immutable all-tab checkpoint, verifies actual restored snapshots,
//! and journals exact preview/reload/rollback generations. No renderer command,
//! window reload, package selection or device action is enabled by this module.
use serde::{Deserialize,Serialize};
use serde_json::Value;
use sha2::{Digest,Sha256};
use std::{collections::BTreeSet,fs,io::Write,path::{Path,PathBuf}};
use tempfile::NamedTempFile;

const LIMIT:usize=16*1024*1024;
const JOURNAL_LIMIT:u64=64*1024;
const TOP_LIMIT:usize=64;
const STORE:&str="main-hot-transactions";

#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct MainOwner{
    pub plugin_id:String,pub owner_id:String,pub project_id:String,pub tab_id:String,
    pub activity_id:String,pub session_id:String,pub document_generation:String,pub version:String,
}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Pending{
    pub version:String,pub package_digest:String,
}
#[derive(Clone,Debug,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct WorkspaceSnapshot{
    pub schema:u32,pub active_tab_id:String,pub activity_id:String,pub tabs:Vec<TabSnapshot>,
}
#[derive(Clone,Debug,PartialEq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct TabSnapshot{
    pub id:String,pub project_id:String,pub title:String,pub project_path:Option<String>,
    pub dirty:bool,pub main_view:Value,pub plugin_state:Value,pub host:Value,pub data_model:Value,
    pub artifact_revision:u64,pub saved_project:Option<Value>,
}
fn bounded(value:&str,max:usize)->bool{!value.is_empty()&&value.len()<=max&&!value.chars().any(char::is_control)}
fn hex(value:&str,n:usize)->bool{value.len()==n&&value.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))}
fn digest(bytes:&[u8])->String{format!("{:x}",Sha256::digest(bytes))}
fn token()->Result<String,String>{
    let mut bytes=[0u8;24];getrandom::fill(&mut bytes).map_err(|_|"Main hot token unavailable")?;
    Ok(bytes.iter().map(|b|format!("{b:02x}")).collect())
}
fn is_false(value:&bool)->bool{!*value}
fn version(value:&str)->bool{semver::Version::parse(value).is_ok()}
impl MainOwner{
    fn valid(&self)->bool{
        hex(&self.document_generation,48)&&crate::plugin_stage::wire_id(&self.plugin_id)&&version(&self.version)&&
            [&self.owner_id,&self.project_id,&self.tab_id,&self.activity_id,&self.session_id].iter().all(|s|bounded(s,128))
    }
    fn same_scope(&self,other:&Self)->bool{
        self.plugin_id==other.plugin_id&&self.owner_id==other.owner_id&&self.project_id==other.project_id&&
            self.tab_id==other.tab_id&&self.activity_id==other.activity_id
    }
    fn same_generation(&self,other:&Self)->bool{
        self.session_id==other.session_id||self.document_generation==other.document_generation
    }
}
impl WorkspaceSnapshot{
    fn matches_owner(&self,owner:&MainOwner)->bool{
        self.active_tab_id==owner.tab_id&&self.activity_id==owner.activity_id&&self.tabs.iter().any(|t|t.id==owner.tab_id&&t.project_id==owner.project_id)
    }
    fn bytes(&self)->Result<Vec<u8>,String>{
        if self.schema!=1||self.tabs.is_empty()||self.tabs.len()>TOP_LIMIT||!bounded(&self.active_tab_id,128)||
            !bounded(&self.activity_id,128){return Err("Invalid all-tab workspace checkpoint".into());}
        let mut tabs=BTreeSet::new();let mut projects=BTreeSet::new();
        for tab in &self.tabs{
            if !bounded(&tab.id,128)||!bounded(&tab.project_id,128)||!tabs.insert(&tab.id)||!projects.insert(&tab.project_id)||
                tab.title.len()>1024||tab.title.chars().any(char::is_control)||tab.project_path.as_ref().is_some_and(|p|!bounded(p,32768))||
                !tab.main_view.is_object()||!tab.plugin_state.is_object()||!tab.host.is_object()||
                tab.host["projectId"].as_str()!=Some(tab.project_id.as_str())||
                tab.artifact_revision>9_007_199_254_740_991||
                tab.data_model["schema"].as_u64()!=Some(2){
                return Err("Invalid scoped tab checkpoint".into());
            }
            let rows=tab.data_model["artifacts"].as_array().ok_or("Missing checkpoint artifacts")?;
            let mut ids=BTreeSet::new();
            for row in rows{
                let id=row["id"].as_str().filter(|id|bounded(id,1024)).ok_or("Invalid artifact checkpoint identity")?;
                if !ids.insert(id){return Err("Duplicate artifact checkpoint identity".into());}
            }
        }
        if !tabs.iter().any(|id|id.as_str()==self.active_tab_id){return Err("Active tab not in checkpoint".into());}
        // Bounded writer avoids building an unbounded temporary Vec; the first
        // synthetic path intentionally rejects giant snapshots. Production
        // needs the existing streaming/append-only recovery store.
        struct Bounded(Vec<u8>);
        impl Write for Bounded{
            fn write(&mut self,bytes:&[u8])->std::io::Result<usize>{
                if self.0.len()+bytes.len()>LIMIT{return Err(std::io::Error::other("All-tab checkpoint exceeds fixture limit"));}
                self.0.extend_from_slice(bytes);Ok(bytes.len())
            }
            fn flush(&mut self)->std::io::Result<()>{Ok(())}
        }
        // Canonicalize object-key order, not values or array ordering. The
        // actual restored snapshot must match data and identity exactly;
        // insertion order of equivalent JSON object keys is not a mutation.
        fn canonical(value:Value)->Value{
            match value{
                Value::Object(rows)=>{
                    let ordered:std::collections::BTreeMap<_,_>=rows.into_iter().collect();
                    Value::Object(ordered.into_iter().map(|(k,v)|(k,canonical(v))).collect())
                },
                Value::Array(rows)=>Value::Array(rows.into_iter().map(canonical).collect()),
                v=>v,
            }
        }
        let canonical=canonical(serde_json::to_value(self).map_err(|e|e.to_string())?);
        let mut output=Bounded(Vec::new());
        serde_json::to_writer(&mut output,&canonical).map_err(|e|e.to_string())?;
        Ok(output.0)
    }
}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="kebab-case")]
pub enum Phase{Prepared,PreviewReady,ReloadArmed,Reloading,CommitPrepared,SelectorPublished,Committed,RollbackArmed,RollingBack,RollbackReady,RollbackLocalCommitted,RolledBack,Aborted}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct SignedSelectorEvidence{pub original_watermark:Option<String>,pub candidate_watermark:String}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="kebab-case")]
pub enum CrashRecoveryPhase{Armed,Restoring,Ready,LocalCommitted,NativeCommitted,Completed}
#[derive(Clone,Debug,PartialEq,Eq,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct CrashRecovery {
    pub ticket:String,pub owner:MainOwner,pub retained_watermark:Option<String>,pub phase:CrashRecoveryPhase,
}
#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Journal{
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub crash_recovery:Option<CrashRecovery>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub signed_selector:Option<SignedSelectorEvidence>,
    #[serde(default,skip_serializing_if="is_false")]
    pub native_authority_published:bool,
    #[serde(default,skip_serializing_if="is_false")] pub ui_visibility_required:bool,
    #[serde(default,skip_serializing_if="is_false")] pub ui_visibility_authorized:bool,
    #[serde(default,skip_serializing_if="is_false")] pub ui_finalization_authorized:bool,
    #[serde(default,skip_serializing_if="is_false")] pub ui_delivery_authorized:bool,
    #[serde(default,skip_serializing_if="is_false")] pub ui_visible_acknowledged:bool,
    pub ticket:String,pub old:MainOwner,pub old_package_digest:String,pub pending:Pending,
    pub lease_id:String,pub checkpoint_receipt:String,pub checkpoint_digest:String,pub phase:Phase,
    pub preview:Option<MainOwner>,pub preview_label:Option<String>,pub new_main:Option<MainOwner>,pub rollback_main:Option<MainOwner>,
    pub navigation_nonce:Option<String>,pub rollback_ticket:Option<String>,
}
#[derive(Clone,Debug,PartialEq,Eq,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ProviderReady {
    pub provider:ReadyProvider,pub lease_id:String,pub connection_lease_id:String,
    pub session_id:String,pub ticket:String,pub checkpoint_receipt:String,pub owner:MainOwner,
}
#[derive(Clone,Debug,PartialEq,Eq,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ReadyProvider {pub plugin_id:String,pub version:String}
#[derive(Clone,Debug,Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ReadyReceipt{
    #[serde(default)] pub provider_ready:Option<ProviderReady>,
    pub ticket:String,pub owner:MainOwner,pub package_digest:String,
    pub checkpoint_receipt:String,#[serde(rename="workspaceDigest")] pub checkpoint_digest:String,
    #[serde(default)] pub restored:Option<bool>,
    #[serde(default)] pub artifact_revision:Option<u64>,
    #[serde(default)] pub rollback_of_ticket:Option<String>,
    // Actual restored workspace re-captured by the private Core controller,
    // not merely the expected digest echoed by candidate bootstrap.
    pub snapshot:WorkspaceSnapshot,
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub enum Recovery{RestoreOldCheckpoint,ResumePublicationDenied,ResumeSelectedCheckpoint,Committed,ReconcileRequired}
pub struct Transaction{
    dir:PathBuf,journal:Journal,checkpoint:WorkspaceSnapshot,
}
fn canonical_ordinary_dir(path:&Path)->Result<PathBuf,String>{
    if !path.is_absolute()||path.components().any(|c|c==std::path::Component::ParentDir){return Err("Main hot journal root not absolute".into());}
    // Native-owned journal root only. Validate every ancestor before resolving
    // Windows long-path aliases (e.g. runner's 8.3 TEMP spelling). Never
    // canonicalize a renderer-supplied data path or bypass its identity check.
    for parent in path.ancestors(){crate::plugin_stage::ordinary_dir(parent)?;}
    let canonical=fs::canonicalize(path).map_err(|e|e.to_string())?;
    for parent in canonical.ancestors(){crate::plugin_stage::ordinary_dir(parent)?;}
    Ok(canonical)
}
fn store_dir(root:&Path)->Result<PathBuf,String>{
    let root=canonical_ordinary_dir(root)?;
    let dir=root.join(STORE);
    match fs::create_dir(&dir){Ok(())=>(),Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists=>(),Err(e)=>return Err(e.to_string())}
    canonical_ordinary_dir(&dir)
}
impl Journal{
    pub(crate) fn visibility_pending(&self)->bool{self.ui_visibility_required&&!self.ui_visible_acknowledged}
    pub(crate) fn recovery_selected(&self)->bool{self.native_authority_published&&self.ui_visibility_required&&self.phase==Phase::Committed}
    pub(crate) fn recovery_version(&self)->&str{if self.recovery_selected(){&self.pending.version}else{&self.old.version}}
    pub(crate) fn recovery_digest(&self)->&str{if self.recovery_selected(){&self.pending.package_digest}else{&self.old_package_digest}}
    fn validate(&self)->Result<(),String>{
        let invalid=||Err("Main hot journal identity/phase invalid".into());
        if self.native_authority_published&&(self.signed_selector.is_none()||!matches!(self.phase,Phase::Committed|Phase::RolledBack)){return invalid();}
        if self.ui_visibility_authorized&&!self.native_authority_published&&!self.crash_recovery.as_ref().is_some_and(|r|matches!(r.phase,CrashRecoveryPhase::NativeCommitted|CrashRecoveryPhase::Completed)){return invalid();}
        if self.ui_visibility_required&&self.signed_selector.is_none()||self.ui_visibility_authorized&&!self.ui_visibility_required||self.ui_finalization_authorized&&!self.ui_visibility_authorized||self.ui_delivery_authorized&&!self.ui_finalization_authorized||self.ui_visible_acknowledged&&(!self.ui_visibility_required||!self.ui_delivery_authorized||!self.native_authority_published){return invalid();}
        if let Some(r)=self.crash_recovery.as_ref(){
            let Some(e)=self.signed_selector.as_ref()else{return invalid()};
            if r.phase==CrashRecoveryPhase::NativeCommitted&&!self.ui_visibility_required{return invalid();}
            if (self.native_authority_published&&(!self.ui_visibility_required||self.ui_visible_acknowledged&&r.phase!=CrashRecoveryPhase::Completed))||self.phase==Phase::Aborted||!hex(&r.ticket,48)||r.ticket==self.ticket||
                self.rollback_ticket.as_ref()==Some(&r.ticket)||!r.owner.valid()||!r.owner.same_scope(&self.old)||
                r.owner.version!=self.recovery_version()||r.owner.same_generation(&self.old)||
                [&self.preview,&self.new_main,&self.rollback_main].iter().any(|o|o.as_ref().is_some_and(|x|r.owner.same_generation(x)))||
                !(r.retained_watermark==e.original_watermark||r.retained_watermark.as_deref()==Some(e.candidate_watermark.as_str())){return invalid();}
        }
        if self.signed_selector.as_ref().is_some_and(|e|!hex(&e.candidate_watermark,64)||e.original_watermark.as_ref().is_some_and(|w|!hex(w,64))){return invalid();}
        if !hex(&self.ticket,48)||!hex(&self.checkpoint_digest,64)||!hex(&self.old_package_digest,64)||!hex(&self.pending.package_digest,64)||self.pending.package_digest==self.old_package_digest||!self.old.valid()||!bounded(&self.lease_id,128)||!bounded(&self.checkpoint_receipt,128)||!semver::Version::parse(&self.pending.version).ok().zip(semver::Version::parse(&self.old.version).ok()).is_some_and(|(n,o)|n.cmp_precedence(&o).is_gt()){return invalid();}
        let version_new=|o:&MainOwner|o.valid()&&o.same_scope(&self.old)&&o.version==self.pending.version&&!o.same_generation(&self.old);
        if self.preview.is_some()!=self.preview_label.is_some()||self.preview_label.as_ref().is_some_and(|s|!s.starts_with("dkds-main-hot-")||!bounded(s,100))||self.preview.as_ref().is_some_and(|o|!version_new(o))||self.new_main.as_ref().is_some_and(|o|!version_new(o)||self.preview.as_ref().is_none_or(|p|p.same_generation(o)))||self.rollback_main.as_ref().is_some_and(|o|!o.valid()||!o.same_scope(&self.old)||o.version!=self.old.version||o.same_generation(&self.old)||self.preview.as_ref().is_none_or(|p|p.same_generation(o))||self.new_main.as_ref().is_none_or(|p|p.same_generation(o))){return invalid();}
        let flags=(self.preview.is_some(),self.new_main.is_some(),self.rollback_main.is_some(),self.navigation_nonce.is_some());
        let valid=match self.phase{
            Phase::Prepared=>flags==(false,false,false,false),Phase::PreviewReady=>flags==(true,false,false,false),Phase::ReloadArmed=>flags==(true,false,false,true),
            Phase::Reloading|Phase::CommitPrepared|Phase::SelectorPublished|Phase::Committed=>flags==(true,true,false,false),Phase::RollbackArmed=>flags==(true,true,false,true),
            Phase::RollingBack|Phase::RollbackReady|Phase::RollbackLocalCommitted|Phase::RolledBack=>flags==(true,true,true,false),Phase::Aborted=>!flags.1&&!flags.2&&!flags.3,
        };
        let rollback=matches!(self.phase,Phase::RollbackArmed|Phase::RollingBack|Phase::RollbackReady|Phase::RollbackLocalCommitted|Phase::RolledBack);
        if !valid||self.navigation_nonce.as_ref().is_some_and(|n|!hex(n,48))||rollback!=self.rollback_ticket.is_some()||
          self.rollback_ticket.as_ref().is_some_and(|t|!hex(t,48)||t==&self.ticket){return invalid();}Ok(())
    }
}
fn persist_journal(dir:&Path,journal:&Journal)->Result<(),String>{
    journal.validate()?;
    let mut file=NamedTempFile::new_in(dir).map_err(|e|e.to_string())?;
    serde_json::to_writer(&mut file,journal).map_err(|e|e.to_string())?;
    file.as_file().sync_all().map_err(|e|e.to_string())?;
    file.persist(dir.join("journal.json")).map_err(|e|e.error.to_string())?;Ok(())
}
impl Transaction{
    // Native caller must already hold the exact cooperative all-scope idle
    // lease and a verified package pin. This constructor grants no authority.
    pub fn begin(root:&Path,old:MainOwner,old_digest:String,pending:Pending,lease_id:String,checkpoint_receipt:String,checkpoint:WorkspaceSnapshot)->Result<Self,String>{
        Self::begin_with(root,old,old_digest,pending,lease_id,checkpoint_receipt,checkpoint,None,false)
    }
    pub(crate) fn begin_signed_product(root:&Path,old:MainOwner,old_digest:String,pending:Pending,lease_id:String,checkpoint_receipt:String,checkpoint:WorkspaceSnapshot,evidence:SignedSelectorEvidence)->Result<Self,String>{
        Self::begin_with(root,old,old_digest,pending,lease_id,checkpoint_receipt,checkpoint,Some(evidence),true)
    }
    fn begin_with(root:&Path,old:MainOwner,old_digest:String,pending:Pending,lease_id:String,checkpoint_receipt:String,checkpoint:WorkspaceSnapshot,signed_selector:Option<SignedSelectorEvidence>,ui_visibility_required:bool)->Result<Self,String>{
        if !old.valid()||!bounded(&lease_id,128)||!bounded(&checkpoint_receipt,128)||checkpoint.active_tab_id!=old.tab_id||checkpoint.activity_id!=old.activity_id||
            !checkpoint.tabs.iter().any(|tab|tab.id==old.tab_id&&tab.project_id==old.project_id)||!hex(&old_digest,64)||!hex(&pending.package_digest,64)||old_digest==pending.package_digest||
            !semver::Version::parse(&pending.version).ok().zip(semver::Version::parse(&old.version).ok()).is_some_and(|(n,o)|n.cmp_precedence(&o).is_gt()){
            return Err("Main hot package scope invalid".into());
        }
        let bytes=checkpoint.bytes()?;let checkpoint_digest=digest(&bytes);
        let ticket=token()?;let dir=store_dir(root)?.join(&ticket);
        fs::create_dir(&dir).map_err(|e|e.to_string())?;crate::plugin_stage::ordinary_dir(&dir)?;
        let path=dir.join(format!("{checkpoint_digest}.checkpoint.json"));
        let mut file=fs::OpenOptions::new().write(true).create_new(true).open(path).map_err(|e|e.to_string())?;
        file.write_all(&bytes).and_then(|_|file.sync_all()).map_err(|e|e.to_string())?;
        let journal=Journal{crash_recovery:None,signed_selector,native_authority_published:false,ui_visibility_required,ui_visibility_authorized:false,ui_finalization_authorized:false,ui_delivery_authorized:false,ui_visible_acknowledged:false,ticket,old,old_package_digest:old_digest,pending,lease_id,checkpoint_receipt,checkpoint_digest,
            phase:Phase::Prepared,preview:None,preview_label:None,new_main:None,rollback_main:None,navigation_nonce:None,rollback_ticket:None};
        persist_journal(&dir,&journal)?;
        Ok(Self{dir,journal,checkpoint})
    }
    fn read_journal(root:&Path,ticket:&str)->Result<(PathBuf,Journal),String>{
        if !hex(ticket,48){return Err("Main hot transaction ticket invalid".into());}
        let dir=canonical_ordinary_dir(&store_dir(root)?.join(ticket))?;
        let bytes=crate::data_read::read_local_bounded(&dir.join("journal.json"),JOURNAL_LIMIT)?;
        let journal:Journal=serde_json::from_slice(&bytes).map_err(|e|e.to_string())?;
        if journal.ticket!=ticket{return Err("Main hot journal ticket mismatched".into());}
        journal.validate()?;
        Ok((dir,journal))
    }
    pub fn open(root:&Path,ticket:&str)->Result<Self,String>{
        let (dir,journal)=Self::read_journal(root,ticket)?;
        Self::open_checkpoint(dir,journal)
    }
    fn open_checkpoint(dir:PathBuf,journal:Journal)->Result<Self,String>{
        let bytes=crate::data_read::read_local_bounded(&dir.join(format!("{}.checkpoint.json",journal.checkpoint_digest)),LIMIT as u64)?;
        if digest(&bytes)!=journal.checkpoint_digest{return Err("Main hot checkpoint digest mismatch".into());}
        let checkpoint:WorkspaceSnapshot=serde_json::from_slice(&bytes).map_err(|e|e.to_string())?;
        if !checkpoint.matches_owner(&journal.old)||checkpoint.bytes()?!=bytes{return Err("Main hot checkpoint canonical bytes changed".into());}
        Ok(Self{dir,journal,checkpoint})
    }
    pub fn journal(&self)->&Journal{&self.journal}
    pub fn checkpoint(&self)->&WorkspaceSnapshot{&self.checkpoint}
    fn change(&mut self,f:impl FnOnce(&mut Journal))->Result<(),String>{
        let mut next=self.journal.clone();f(&mut next);persist_journal(&self.dir,&next)?;self.journal=next;Ok(())
    }
    fn owner_new(&self,owner:&MainOwner)->bool{
        owner.valid()&&owner.same_scope(&self.journal.old)&&owner.version==self.journal.pending.version&&
            !owner.same_generation(&self.journal.old)
    }
    fn ready(&self,receipt:&ReadyReceipt,expected:&MainOwner,digest_expected:&str)->Result<(),String>{
        let rollback=self.journal.phase==Phase::RollingBack;
        let expected_ticket=if rollback{self.journal.rollback_ticket.as_deref().ok_or("Rollback ticket missing")?}else{self.journal.ticket.as_str()};
        let expected_origin=rollback.then_some(self.journal.ticket.as_str());
        if receipt.ticket!=expected_ticket||receipt.rollback_of_ticket.as_deref()!=expected_origin||&receipt.owner!=expected||receipt.restored==Some(false)||receipt.artifact_revision.is_some_and(|r|self.checkpoint.tabs.iter().find(|t|t.id==self.checkpoint.active_tab_id).is_none_or(|t|t.artifact_revision!=r))||
            receipt.package_digest!=digest_expected||receipt.checkpoint_receipt!=self.journal.checkpoint_receipt||
            receipt.checkpoint_digest!=self.journal.checkpoint_digest||
            digest(&receipt.snapshot.bytes()?)!=self.journal.checkpoint_digest{
            return Err("Main hot restored workspace receipt mismatch".into());
        }
        if let Some(provider)=&receipt.provider_ready{
            if self.journal.phase==Phase::Prepared||expected.plugin_id!="com.dkts.keithley-4200"||
                provider.provider.plugin_id!="builtin.connectivity-center"||provider.provider.version!="1.2.12"||
                provider.owner!=*expected||provider.ticket!=expected_ticket||provider.checkpoint_receipt!=self.journal.checkpoint_receipt||
                ![&provider.lease_id,&provider.connection_lease_id,&provider.session_id].iter().all(|x|bounded(x,128))||
                provider.lease_id==provider.connection_lease_id||provider.lease_id==self.journal.lease_id||provider.connection_lease_id==self.journal.lease_id{
                return Err("Connected provider readiness scope mismatch".into());
            }
        }
        Ok(())
    }
    pub fn preview_ready(&mut self,label:&str,expected:&MainOwner,receipt:ReadyReceipt)->Result<(),String>{
        if self.journal.phase!=Phase::Prepared||!label.starts_with("dkds-main-hot-")||!bounded(label,100)||
            !self.owner_new(expected){return Err("Main hot preview identity stale".into());}
        self.ready(&receipt,expected,&self.journal.pending.package_digest)?;
        self.change(|j|{j.preview=Some(receipt.owner);j.preview_label=Some(label.to_owned());j.phase=Phase::PreviewReady;})
    }
    pub fn arm_reload(&mut self,old:&MainOwner,selected:&str)->Result<String,String>{
        if self.journal.phase!=Phase::PreviewReady||old!=&self.journal.old||selected!=self.journal.old_package_digest{
            return Err("Main hot reload authority stale".into());
        }
        let nonce=token()?;self.change(|j|{j.navigation_nonce=Some(nonce.clone());j.phase=Phase::ReloadArmed;})?;Ok(nonce)
    }
    pub fn observe_reload(&mut self,nonce:&str,old:&MainOwner,new:MainOwner)->Result<(),String>{
        if self.journal.phase!=Phase::ReloadArmed||self.journal.navigation_nonce.as_deref()!=Some(nonce)||old!=&self.journal.old||
            !self.owner_new(&new)||self.journal.preview.as_ref().is_some_and(|p|p.same_generation(&new)){
            return Err("Main hot navigation generation stale".into());
        }
        self.change(|j|{j.navigation_nonce=None;j.new_main=Some(new);j.phase=Phase::Reloading;})
    }
    // Persist verified new-main Ready BEFORE the native package selector CAS.
    // A crash after the selector changes but before complete_commit can then
    // be reconciled exactly, never activate an unverified candidate.
    pub fn prepare_commit(&mut self,receipt:ReadyReceipt,selected:&str)->Result<(),String>{
        if self.journal.phase!=Phase::Reloading||selected!=self.journal.old_package_digest{return Err("Main hot selector changed".into());}
        let owner=self.journal.new_main.as_ref().ok_or("New main document missing")?;
        if receipt.restored!=Some(true)||receipt.artifact_revision.is_none(){return Err("Main restore acknowledgement missing".into());}
        self.ready(&receipt,owner,&self.journal.pending.package_digest)?;
        self.change(|j|j.phase=Phase::CommitPrepared)
    }
    // Durable selector publication does not grant device/data rights. The
    // exact candidate document may still fail its local publish callback.
    pub fn selector_published(&mut self,selected:&str)->Result<(),String>{
        if selected!=self.journal.pending.package_digest{return Err("Main hot candidate selector not committed".into());}
        if self.journal.phase==Phase::SelectorPublished{return Ok(());}
        if self.journal.phase!=Phase::CommitPrepared{return Err("Main hot commit not verified".into());}
        self.change(|j|j.phase=Phase::SelectorPublished)
    }
    pub fn complete_commit(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str,selected:&str)->Result<(),String>{
        if selected!=self.journal.pending.package_digest||self.journal.new_main.as_ref()!=Some(owner)||ticket!=self.journal.ticket||checkpoint_receipt!=self.journal.checkpoint_receipt{
            return Err("Main hot publication ACK scope stale".into());
        }
        if self.journal.phase==Phase::Committed{return Ok(());}
        if self.journal.phase!=Phase::SelectorPublished{return Err("Main hot publication not verified".into());}
        self.change(|j|j.phase=Phase::Committed)
    }
    pub fn abort_before_reload(&mut self,old:&MainOwner,selected:&str)->Result<(),String>{
        if !matches!(self.journal.phase,Phase::Prepared|Phase::PreviewReady|Phase::ReloadArmed)||old!=&self.journal.old||
            selected!=self.journal.old_package_digest{return Err("Main hot abort requires original authority".into());}
        self.change(|j|{j.navigation_nonce=None;j.phase=Phase::Aborted;})
    }
    pub fn arm_rollback(&mut self,current:&MainOwner,selected:&str)->Result<String,String>{
        if !matches!(self.journal.phase,Phase::Reloading|Phase::CommitPrepared|Phase::SelectorPublished)||self.journal.new_main.as_ref()!=Some(current)||
            selected!=self.journal.old_package_digest{return Err("Main hot rollback is not safe after selector publication".into());}
        let nonce=token()?;let rollback_ticket=token()?;if rollback_ticket==self.journal.ticket{return Err("Rollback ticket collided".into());}
        self.change(|j|{j.navigation_nonce=Some(nonce.clone());j.rollback_ticket=Some(rollback_ticket);j.phase=Phase::RollbackArmed;})?;Ok(nonce)
    }
    pub fn observe_rollback(&mut self,nonce:&str,current:&MainOwner,restored:MainOwner)->Result<(),String>{
        if self.journal.phase!=Phase::RollbackArmed||self.journal.navigation_nonce.as_deref()!=Some(nonce)||
            self.journal.new_main.as_ref()!=Some(current)||!restored.valid()||!restored.same_scope(&self.journal.old)||
            restored.version!=self.journal.old.version||restored.same_generation(current)||
            restored.same_generation(&self.journal.old)||self.journal.preview.as_ref().is_some_and(|p|p.same_generation(&restored)){
            return Err("Main hot rollback generation stale".into());
        }
        self.change(|j|{j.navigation_nonce=None;j.rollback_main=Some(restored);j.phase=Phase::RollingBack;})
    }
    pub fn prepare_rollback_ready(&mut self,receipt:ReadyReceipt,selected:&str)->Result<(),String>{
        if self.journal.phase!=Phase::RollingBack||selected!=self.journal.old_package_digest{return Err("Main hot rollback selector changed".into());}
        let owner=self.journal.rollback_main.as_ref().ok_or("Rollback main document missing")?;
        if receipt.restored!=Some(true)||receipt.artifact_revision.is_none(){return Err("Main rollback acknowledgement missing".into());}
        self.ready(&receipt,owner,&self.journal.old_package_digest)?;
        self.change(|j|j.phase=Phase::RollbackReady)
    }
    fn rollback_ack_matches(&self,owner:&MainOwner,ticket:&str,receipt:&str,selected:&str)->bool{
        selected==self.journal.old_package_digest&&self.journal.rollback_main.as_ref()==Some(owner)&&self.journal.rollback_ticket.as_deref()==Some(ticket)&&receipt==self.journal.checkpoint_receipt
    }
    pub fn rollback_local_commit(&mut self,owner:&MainOwner,ticket:&str,receipt:&str,selected:&str)->Result<(),String>{
        if !self.rollback_ack_matches(owner,ticket,receipt,selected){return Err("Main rollback local commit scope stale".into());}
        if self.journal.phase==Phase::RollbackLocalCommitted{return Ok(());}
        if self.journal.phase!=Phase::RollbackReady{return Err("Main rollback Ready not verified".into());}
        self.change(|j|j.phase=Phase::RollbackLocalCommitted)
    }
    pub fn complete_rollback(&mut self,owner:&MainOwner,ticket:&str,receipt:&str,selected:&str)->Result<(),String>{
        if !self.rollback_ack_matches(owner,ticket,receipt,selected){return Err("Main rollback publication scope stale".into());}
        if self.journal.phase==Phase::RolledBack{return Ok(());}
        if self.journal.phase!=Phase::RollbackLocalCommitted{return Err("Main rollback local commit not verified".into());}
        self.change(|j|j.phase=Phase::RolledBack)
    }
    // Read-only restart reconciliation. The caller must verify the selected
    // immutable archive independently. No unrecognized digest is activated.
    #[allow(dead_code)]
    pub fn bind_signed_selector(&mut self,evidence:SignedSelectorEvidence)->Result<(),String>{
        if self.journal.phase!=Phase::Prepared||self.journal.signed_selector.is_some(){return Err("Signed selector evidence already bound".into());}
        self.change(|j|j.signed_selector=Some(evidence))
    }
    #[allow(dead_code)]
    pub fn finish_native_authority(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        let j=&self.journal;
        let expected=match j.phase{
            Phase::Committed=>j.new_main.as_ref().map(|o|(o,j.ticket.as_str())),
            Phase::RolledBack=>j.rollback_main.as_ref().zip(j.rollback_ticket.as_deref()),
            _=>None,
        };
        if j.signed_selector.is_none()||expected!=Some((owner,ticket))||j.checkpoint_receipt!=checkpoint_receipt{return Err("Native final authority publication scope mismatch".into());}
        if j.native_authority_published{return Ok(());}
        self.change(|j|j.native_authority_published=true)
    }
    pub(crate) fn authorize_ui_visibility(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        let j=&self.journal;if !j.ui_visibility_required||j.checkpoint_receipt!=checkpoint_receipt{return Err("Native UI visibility scope mismatch".into());}
        let expected=if let Some(r)=j.crash_recovery.as_ref(){
            matches!(r.phase,CrashRecoveryPhase::NativeCommitted|CrashRecoveryPhase::Completed).then_some((&r.owner,r.ticket.as_str()))
        }else if j.native_authority_published{match j.phase{Phase::Committed=>j.new_main.as_ref().map(|o|(o,j.ticket.as_str())),Phase::RolledBack=>j.rollback_main.as_ref().zip(j.rollback_ticket.as_deref()),_=>None}}else{None};
        if expected!=Some((owner,ticket)){return Err("Native UI visibility authorization stale".into());}
        if j.ui_visibility_authorized{return Ok(());}
        self.change(|j|j.ui_visibility_authorized=true)
    }
    pub(crate) fn authorize_ui_finalization(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        if !self.journal.ui_visibility_authorized{return Err("Native UI finalization not authorized".into());}
        self.authorize_ui_visibility(owner,ticket,checkpoint_receipt)?;
        if self.journal.ui_finalization_authorized{return Ok(());}
        self.change(|j|j.ui_finalization_authorized=true)
    }
    pub(crate) fn authorize_ui_delivery(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        if !self.journal.ui_finalization_authorized{return Err("Native UI delivery not authorized".into());}
        self.authorize_ui_finalization(owner,ticket,checkpoint_receipt)?;
        if self.journal.ui_delivery_authorized{return Ok(());}
        self.change(|j|j.ui_delivery_authorized=true)
    }
    pub(crate) fn finish_ui_visibility(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        let j=&self.journal;if !j.ui_visibility_required||!j.ui_delivery_authorized||j.checkpoint_receipt!=checkpoint_receipt{return Err("Native UI visibility scope not authorized or mismatched".into());}
        if let Some(r)=j.crash_recovery.as_ref(){
            if &r.owner!=owner||r.ticket!=ticket||!matches!(r.phase,CrashRecoveryPhase::NativeCommitted|CrashRecoveryPhase::Completed){return Err("Native recovered UI visibility ACK stale".into());}
            if r.phase==CrashRecoveryPhase::Completed{return Ok(());}
            return self.change(|j|{j.crash_recovery.as_mut().unwrap().phase=CrashRecoveryPhase::Completed;if j.native_authority_published{j.ui_visible_acknowledged=true;}});
        }
        let expected=match j.phase{Phase::Committed=>j.new_main.as_ref().map(|o|(o,j.ticket.as_str())),Phase::RolledBack=>j.rollback_main.as_ref().zip(j.rollback_ticket.as_deref()),_=>None};
        if !j.native_authority_published||expected!=Some((owner,ticket)){return Err("Native UI visibility authority stale".into());}
        if j.ui_visible_acknowledged{return Ok(());}
        self.change(|j|j.ui_visible_acknowledged=true)
    }
    /// Locate the sole interrupted native transaction, without accepting a
    /// caller path, opening project files, or selecting a plugin. Other
    /// transactions (completed or explicitly aborted) are retained as evidence.
    /// An unreadable or ambiguous private journal requires reconciliation.
    #[allow(dead_code)]
    pub fn interrupted(root:&Path)->Result<Option<Self>,String>{
        let root=canonical_ordinary_dir(root)?;
        let path=root.join(STORE);
        match fs::symlink_metadata(&path){
            Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(None),
            Err(e)=>return Err(e.to_string()),
            Ok(_)=>(),
        }
        let path=canonical_ordinary_dir(&path)?;
        let mut found=None;
        let mut count=0usize;
        for entry in fs::read_dir(&path).map_err(|e|e.to_string())?{
            let entry=entry.map_err(|e|e.to_string())?;
            count+=1;if count>4096{return Err("Too many native hot transaction journals".into());}
            let ticket=entry.file_name().into_string().map_err(|_|"Invalid native transaction journal name")?;
            if !hex(&ticket,48){return Err("Unknown native transaction journal entry".into());}
            // Terminal history needs only its bounded native journal, not
            // a possibly 16 MiB checkpoint decode on every startup.
            let (dir,journal)=Self::read_journal(&root,&ticket)?;
            if journal.crash_recovery.as_ref().is_some_and(|r|r.phase==CrashRecoveryPhase::Completed)||
               journal.crash_recovery.is_none()&&(journal.phase==Phase::Aborted||matches!(journal.phase,Phase::Committed|Phase::RolledBack)&&(journal.signed_selector.is_none()||journal.native_authority_published&&!journal.visibility_pending())){continue;}
            if found.is_some(){return Err("Multiple interrupted native hot transactions".into());}
            found=Some(Self::open_checkpoint(dir,journal)?);
        }
        Ok(found)
    }
    /// Classify a signed selector recovered from disk. The caller must attest
    /// both exact selected/previous identities using the signed store, and
    /// distinguish approved-but-unpublished trial from durable publication.
    /// Both watermark fingerprints are pinned before reload (including an
    /// already-accepted candidate watermark when retrying a prior release).
    /// A watermark can advance only after native final ACK. An interrupted
    /// transaction never enables hardware, data writes, or normal startup.
    #[allow(dead_code)]
    pub fn recover_signed_selector(&self,selected:&str,previous:Option<&str>,trial:bool,watermark:Option<&str>)->Recovery{
        let j=&self.journal;
        let Some(evidence)=j.signed_selector.as_ref()else{return Recovery::ReconcileRequired};
        let watermark_old=watermark==evidence.original_watermark.as_deref();
        let watermark_candidate=watermark==Some(evidence.candidate_watermark.as_str());
        let selected_new=selected==j.pending.package_digest;
        let selected_old=selected==j.old_package_digest;
        // The exact old identity is mandatory while candidate is selected;
        // even a bundled-old state must be attested with its embedded digest.
        let previous_old=previous==Some(j.old_package_digest.as_str());
        if selected_new&&!previous_old{return Recovery::ReconcileRequired;}
        if let Some(r)=j.crash_recovery.as_ref(){
            if watermark!=r.retained_watermark.as_deref(){return Recovery::ReconcileRequired;}
            if j.recovery_selected(){
                return if selected_new&&!trial{if r.phase==CrashRecoveryPhase::Completed{Recovery::Committed}else{Recovery::ResumeSelectedCheckpoint}}else{Recovery::ReconcileRequired};
            }
            if r.phase==CrashRecoveryPhase::Completed{return if selected_old&&!trial{Recovery::Committed}else{Recovery::ReconcileRequired};}
            return if (selected_old&&!trial)||(r.phase==CrashRecoveryPhase::Armed&&selected_new){Recovery::RestoreOldCheckpoint}else{Recovery::ReconcileRequired};
        }
        match j.phase{
            Phase::Prepared|Phase::PreviewReady|Phase::ReloadArmed|Phase::Reloading|Phase::CommitPrepared
                if selected_new&&trial&&watermark_old=>Recovery::RestoreOldCheckpoint,
            Phase::CommitPrepared|Phase::SelectorPublished
                if selected_new&&!trial&&watermark_old=>Recovery::ResumePublicationDenied,
            Phase::RollbackArmed|Phase::RollingBack|Phase::RollbackReady|Phase::RollbackLocalCommitted
                if selected_old&&!trial&&watermark_old=>Recovery::RestoreOldCheckpoint,
            Phase::Committed if selected_new&&!trial&&(watermark_old||watermark_candidate)=>if j.native_authority_published{if j.visibility_pending(){Recovery::ResumeSelectedCheckpoint}else{Recovery::Committed}}else{Recovery::ResumePublicationDenied},
            Phase::RolledBack|Phase::Aborted
                if selected_old&&!trial&&watermark_old=>Recovery::RestoreOldCheckpoint,
            // Candidate cannot be durably finalized before the exact native
            // final ACK; an advanced watermark before Committed is suspect.
            _=>Recovery::ReconcileRequired,
        }
    }
    pub fn recover(&self,selected:&str)->Recovery{
        match self.journal.phase{
            Phase::CommitPrepared|Phase::SelectorPublished if selected==self.journal.pending.package_digest=>Recovery::ResumePublicationDenied,
            Phase::Committed if selected==self.journal.pending.package_digest=>Recovery::Committed,
            Phase::Committed=>Recovery::ReconcileRequired,
            _ if selected==self.journal.old_package_digest=>Recovery::RestoreOldCheckpoint,
            _=>Recovery::ReconcileRequired,
        }
    }
}
include!("main_hot_crash_recovery.rs");
#[cfg(test)]
mod tests{
    use super::*;
    use serde_json::json;
    fn owner(label:&str,g:char,version:&str)->MainOwner{MainOwner{plugin_id:"org.dkds.fixture.mainhot".into(),owner_id:"main-workspace".into(),project_id:"p2".into(),tab_id:"t2".into(),activity_id:"fixture".into(),session_id:format!("{label}-{g}"),document_generation:g.to_string().repeat(48),version:version.into()}}
    fn snapshot()->WorkspaceSnapshot{
        serde_json::from_value(json!({"schema":1,"activeTabId":"t2","activityId":"fixture",
            "tabs":[{"id":"t1","projectId":"p1","title":"Unsaved A","projectPath":null,"dirty":true,"mainView":{"axes":["x","y"]},
                "pluginState":{"fixture":{"value":1}},"host":{"projectId":"p1"},"dataModel":{"schema":2,"artifacts":[{"id":"raw","x":[0,1],"y":[31,32]}]},
                "artifactRevision":7,"savedProject":null},
            {"id":"t2","projectId":"p2","title":"Unsaved B","projectPath":null,"dirty":true,"mainView":{"axes":["t","i"]},
                "pluginState":{"fixture":{"value":9}},"host":{"projectId":"p2"},"dataModel":{"schema":2,"artifacts":[{"id":"draft","transient":true,"x":[0],"y":[41]}]},
                "artifactRevision":3,"savedProject":null}]})).unwrap()
    }
    fn begin(root:&Path)->Transaction{
        Transaction::begin(root,owner("main",'a',"1.0.0"),"a".repeat(64),Pending{version:"1.1.0".into(),package_digest:"b".repeat(64)},"lease".into(),"checkpoint-receipt".into(),snapshot()).unwrap()
    }
    fn receipt(t:&Transaction,owner:MainOwner,digest:&str)->ReadyReceipt{
        let rollback=t.journal.phase==Phase::RollingBack;
        ReadyReceipt{provider_ready:None,ticket:if rollback{t.journal.rollback_ticket.clone().unwrap()}else{t.journal.ticket.clone()},owner,package_digest:digest.into(),checkpoint_receipt:t.journal.checkpoint_receipt.clone(),
            checkpoint_digest:t.journal.checkpoint_digest.clone(),restored:Some(true),artifact_revision:Some(3),rollback_of_ticket:rollback.then(||t.journal.ticket.clone()),snapshot:t.checkpoint.clone()}
    }
    fn reach_reload(t:&mut Transaction)->MainOwner{
        let preview=receipt(t,owner("dkds-main-hot-preview",'b',"1.1.0"),&"b".repeat(64));
        let expected=preview.owner.clone();t.preview_ready("dkds-main-hot-preview",&expected,preview).unwrap();let old=t.journal.old.clone();let nonce=t.arm_reload(&old,&"a".repeat(64)).unwrap();
        let new=owner("main",'c',"1.1.0");t.observe_reload(&nonce,&old,new.clone()).unwrap();
        assert!(t.observe_reload(&nonce,&old,new.clone()).is_err());new
    }
    #[test]
    fn exact_all_tab_restore_before_durable_selector_and_crash_reconcile(){
        let dir=tempfile::tempdir().unwrap();let mut t=begin(dir.path());let new=reach_reload(&mut t);
        let mut wrong=receipt(&t,new.clone(),&"b".repeat(64));wrong.snapshot.tabs[0].data_model["artifacts"][0]["y"][0]=json!(999);
        assert!(t.prepare_commit(wrong,&"a".repeat(64)).is_err());
        let correct=receipt(&t,new,&"b".repeat(64));t.prepare_commit(correct,&"a".repeat(64)).unwrap();
        let ticket=t.journal.ticket.clone();drop(t);
        let mut reopened=Transaction::open(dir.path(),&ticket).unwrap();
        assert_eq!(reopened.recover(&"a".repeat(64)),Recovery::RestoreOldCheckpoint);
        assert_eq!(reopened.recover(&"b".repeat(64)),Recovery::ResumePublicationDenied);
        assert_eq!(reopened.recover(&"c".repeat(64)),Recovery::ReconcileRequired);
        let new=reopened.journal.new_main.clone().unwrap();let ticket=reopened.journal.ticket.clone();let receipt=reopened.journal.checkpoint_receipt.clone();
        assert!(reopened.complete_commit(&new,&ticket,&receipt,&"b".repeat(64)).is_err());
        reopened.selector_published(&"b".repeat(64)).unwrap();
        assert_eq!(reopened.recover(&"b".repeat(64)),Recovery::ResumePublicationDenied);
        assert!(reopened.complete_commit(&new,&ticket,"wrong",&"b".repeat(64)).is_err());
        reopened.complete_commit(&new,&ticket,&receipt,&"b".repeat(64)).unwrap();
        reopened.complete_commit(&new,&ticket,&receipt,&"b".repeat(64)).unwrap();
        assert_eq!(reopened.checkpoint(),&snapshot());
        assert_eq!(reopened.recover(&"a".repeat(64)),Recovery::ReconcileRequired);
    }
    #[test]
    fn signed_selector_crash_recovery_is_exact_and_never_enables_unacknowledged_candidate(){
        let dir=tempfile::tempdir().unwrap();let mut t=begin(dir.path());
        let old="a".repeat(64);let candidate="b".repeat(64);let old_watermark="c".repeat(64);let next_watermark="d".repeat(64);
        t.bind_signed_selector(SignedSelectorEvidence{original_watermark:Some(old_watermark.clone()),candidate_watermark:next_watermark.clone()}).unwrap();
        assert!(t.bind_signed_selector(SignedSelectorEvidence{original_watermark:None,candidate_watermark:next_watermark.clone()}).is_err());
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),true,Some(&old_watermark)),Recovery::RestoreOldCheckpoint);
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),false,Some(&old_watermark)),Recovery::ReconcileRequired);
        let new=reach_reload(&mut t);
        let r=receipt(&t,new.clone(),&candidate);t.prepare_commit(r,&old).unwrap();
        let ticket=t.journal.ticket.clone();drop(t);
        let mut t=Transaction::interrupted(dir.path()).unwrap().unwrap();
        assert_eq!(t.journal.ticket,ticket);
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),true,Some(&old_watermark)),Recovery::RestoreOldCheckpoint);
        // Crash between selector CAS and phase journal update is still held.
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),false,Some(&old_watermark)),Recovery::ResumePublicationDenied);
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),false,Some(&next_watermark)),Recovery::ReconcileRequired);
        assert_eq!(t.recover_signed_selector(&candidate,None,false,Some(&old_watermark)),Recovery::ReconcileRequired);
        t.selector_published(&candidate).unwrap();drop(t);
        let mut t=Transaction::interrupted(dir.path()).unwrap().unwrap();
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),false,Some(&old_watermark)),Recovery::ResumePublicationDenied);
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),false,Some(&next_watermark)),Recovery::ReconcileRequired);
        let checkpoint=t.journal.checkpoint_receipt.clone();
        t.complete_commit(&new,&ticket,&checkpoint,&candidate).unwrap();drop(t);
        let mut t=Transaction::interrupted(dir.path()).unwrap().unwrap();
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),false,Some(&old_watermark)),Recovery::ResumePublicationDenied);
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),false,Some(&next_watermark)),Recovery::ResumePublicationDenied);
        assert!(t.finish_native_authority(&new,&ticket,"wrong").is_err());
        t.finish_native_authority(&new,&ticket,&checkpoint).unwrap();drop(t);
        assert!(Transaction::interrupted(dir.path()).unwrap().is_none());
        let t=Transaction::open(dir.path(),&ticket).unwrap();
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),false,Some(&old_watermark)),Recovery::Committed);
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),false,Some(&next_watermark)),Recovery::Committed);
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),false,Some(&"e".repeat(64))),Recovery::ReconcileRequired);
        assert_eq!(t.checkpoint(),&snapshot());
    }
    #[test]
    fn fresh_process_recovery_never_reuses_candidate_or_prior_document_and_keeps_full_checkpoint(){
        let dir=tempfile::tempdir().unwrap();let mut t=begin(dir.path());
        let old="a".repeat(64);let candidate="b".repeat(64);let watermark="d".repeat(64);
        t.bind_signed_selector(SignedSelectorEvidence{original_watermark:None,candidate_watermark:watermark.clone()}).unwrap();
        let old_owner=t.journal.old.clone();
        assert!(t.arm_crash_recovery(old_owner,&candidate,Some(&old),true,None).is_err());
        let first=owner("recovery",'e',"1.0.0");
        let first_ticket=t.arm_crash_recovery(first.clone(),&candidate,Some(&old),true,None).unwrap();
        assert!(t.observe_crash_selector(&first,&first_ticket,&candidate,None).is_err());
        t.observe_crash_selector(&first,&first_ticket,&old,None).unwrap();drop(t);
        let mut t=Transaction::interrupted(dir.path()).unwrap().unwrap();
        assert!(t.arm_crash_recovery(first.clone(),&old,None,false,None).is_err());
        let second=owner("recovery",'f',"1.0.0");
        let ticket=t.arm_crash_recovery(second.clone(),&old,None,false,None).unwrap();
        assert_ne!(ticket,first_ticket);
        assert!(t.observe_crash_selector(&first,&first_ticket,&old,None).is_err());
        t.observe_crash_selector(&second,&ticket,&old,None).unwrap();
        let original_ticket=t.journal.ticket.clone();
        let mut r=receipt(&t,second.clone(),&old);r.ticket=ticket.clone();r.rollback_of_ticket=Some(original_ticket.clone());r.restored=Some(true);
        r.snapshot.tabs[0].data_model["artifacts"][0]["y"][0]=json!(999);
        assert!(t.crash_ready(r.clone()).is_err());
        r.snapshot=snapshot();t.crash_ready(r).unwrap();
        assert!(t.crash_complete(&second,&ticket,"checkpoint-receipt").is_err());
        t.crash_local_ack(&second,&ticket,"checkpoint-receipt").unwrap();
        assert!(t.crash_complete(&first,&first_ticket,"checkpoint-receipt").is_err());
        t.crash_complete(&second,&ticket,"checkpoint-receipt").unwrap();drop(t);
        assert!(Transaction::interrupted(dir.path()).unwrap().is_none());
        let t=Transaction::open(dir.path(),&original_ticket).unwrap();
        assert_eq!(t.checkpoint(),&snapshot());
        assert_eq!(t.recover_signed_selector(&old,None,false,None),Recovery::Committed);
    }
    #[test]
    fn failed_new_main_restores_old_generation_and_full_workspace(){
        let dir=tempfile::tempdir().unwrap();let mut t=begin(dir.path());let new=reach_reload(&mut t);
        assert!(t.arm_rollback(&new,&"b".repeat(64)).is_err());
        let nonce=t.arm_rollback(&new,&"a".repeat(64)).unwrap();let old=owner("main",'d',"1.0.0");
        t.observe_rollback(&nonce,&new,old.clone()).unwrap();
        let r=receipt(&t,old.clone(),&"a".repeat(64));t.prepare_rollback_ready(r,&"a".repeat(64)).unwrap();
        let ticket=t.journal.rollback_ticket.clone().unwrap();let checkpoint=t.journal.checkpoint_receipt.clone();
        assert!(t.complete_rollback(&old,&ticket,&checkpoint,&"a".repeat(64)).is_err());
        t.rollback_local_commit(&old,&ticket,&checkpoint,&"a".repeat(64)).unwrap();
        assert!(t.complete_rollback(&new,&ticket,&checkpoint,&"a".repeat(64)).is_err());
        t.complete_rollback(&old,&ticket,&checkpoint,&"a".repeat(64)).unwrap();
        assert_eq!(t.journal.phase,Phase::RolledBack);assert_eq!(t.checkpoint(),&snapshot());
    }
    #[test]
    fn preview_requires_actual_restored_snapshot_and_wrong_generation_cannot_arm(){
        let dir=tempfile::tempdir().unwrap();let mut t=begin(dir.path());
        let mut preview=receipt(&t,owner("dkds-main-hot-preview",'b',"1.1.0"),&"b".repeat(64));preview.snapshot.active_tab_id="t1".into();
        let expected=preview.owner.clone();assert!(t.preview_ready("dkds-main-hot-preview",&expected,preview).is_err());
        let good=receipt(&t,owner("dkds-main-hot-preview",'b',"1.1.0"),&"b".repeat(64));let expected=good.owner.clone();t.preview_ready("dkds-main-hot-preview",&expected,good).unwrap();
        assert!(t.arm_reload(&owner("main",'z',"1.0.0"),&"a".repeat(64)).is_err());
        let old=t.journal.old.clone();t.abort_before_reload(&old,&"a".repeat(64)).unwrap();
        assert_eq!(t.journal.phase,Phase::Aborted);assert_eq!(t.checkpoint(),&snapshot());
    }
    #[test]
    fn persisted_phase_and_checkpoint_identity_are_revalidated(){
        let dir=tempfile::tempdir().unwrap();let mut t=begin(dir.path());let new=reach_reload(&mut t);
        let path=t.dir.join("journal.json");let mut j=t.journal.clone();j.new_main=Some(t.journal.preview.clone().unwrap());
        fs::write(&path,serde_json::to_vec(&j).unwrap()).unwrap();
        assert!(Transaction::open(dir.path(),&t.journal.ticket).is_err());
        fs::write(&path,serde_json::to_vec(&t.journal).unwrap()).unwrap();
        assert!(t.prepare_commit(receipt(&t,new,&"b".repeat(64)),&"c".repeat(64)).is_err());
        let checkpoint=t.dir.join(format!("{}.checkpoint.json",t.journal.checkpoint_digest));
        fs::write(checkpoint,b"{}").unwrap();
        assert!(Transaction::open(dir.path(),&t.journal.ticket).is_err());
    }
    #[test]
    fn refuses_duplicate_rows_and_bad_tab_identity(){
        let mut s=snapshot();s.tabs[0].data_model["artifacts"].as_array_mut().unwrap().push(json!({"id":"raw"}));assert!(s.bytes().is_err());
        let mut s=snapshot();s.tabs[0].project_id="p2".into();assert!(s.bytes().is_err());
    }
    fn product_begin(root:&Path)->Transaction{
        Transaction::begin_signed_product(root,owner("main",'a',"1.0.0"),"a".repeat(64),Pending{version:"1.1.0".into(),package_digest:"b".repeat(64)},"lease".into(),"checkpoint-receipt".into(),snapshot(),SignedSelectorEvidence{original_watermark:None,candidate_watermark:"d".repeat(64)}).unwrap()
    }
    #[test]
    fn product_crash_after_native_ack_before_visible_restores_selected_candidate_and_same_checkpoint(){
        let dir=tempfile::tempdir().unwrap();let mut t=product_begin(dir.path());let old="a".repeat(64);let candidate="b".repeat(64);let watermark="d".repeat(64);
        let new=reach_reload(&mut t);let original=t.journal.ticket.clone();let r=receipt(&t,new.clone(),&candidate);t.prepare_commit(r,&old).unwrap();
        t.selector_published(&candidate).unwrap();t.complete_commit(&new,&original,"checkpoint-receipt",&candidate).unwrap();
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),false,Some(&watermark)),Recovery::ResumePublicationDenied);
        assert!(t.authorize_ui_visibility(&new,&original,"checkpoint-receipt").is_err());assert!(t.finish_ui_visibility(&new,&original,"checkpoint-receipt").is_err());
        t.finish_native_authority(&new,&original,"checkpoint-receipt").unwrap();drop(t);
        let mut t=Transaction::interrupted(dir.path()).unwrap().unwrap();
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),false,Some(&watermark)),Recovery::ResumeSelectedCheckpoint);
        assert_eq!(t.checkpoint(),&snapshot());assert!(t.arm_crash_recovery(owner("bad",'d',"1.0.0"),&candidate,Some(&old),false,Some(&watermark)).is_err());
        let recovered=owner("fresh",'e',"1.1.0");let first=t.arm_crash_recovery(recovered.clone(),&candidate,Some(&old),false,Some(&watermark)).unwrap();
        assert!(t.observe_crash_selector(&recovered,&first,&old,Some(&watermark)).is_err());
        t.observe_crash_selector(&recovered,&first,&candidate,Some(&watermark)).unwrap();
        let mut ready=receipt(&t,recovered.clone(),&candidate);ready.ticket=first.clone();ready.rollback_of_ticket=None;
        t.crash_ready(ready).unwrap();t.crash_local_ack(&recovered,&first,"checkpoint-receipt").unwrap();t.crash_complete(&recovered,&first,"checkpoint-receipt").unwrap();drop(t);
        let mut t=Transaction::interrupted(dir.path()).unwrap().unwrap();assert_eq!(t.journal.crash_recovery.as_ref().unwrap().phase,CrashRecoveryPhase::NativeCommitted);
        assert_eq!(t.recover_signed_selector(&candidate,Some(&old),false,Some(&watermark)),Recovery::ResumeSelectedCheckpoint);
        let fresh=owner("fresh-again",'f',"1.1.0");let second=t.arm_crash_recovery(fresh.clone(),&candidate,Some(&old),false,Some(&watermark)).unwrap();
        assert_ne!(first,second);t.observe_crash_selector(&fresh,&second,&candidate,Some(&watermark)).unwrap();
        let mut ready=receipt(&t,fresh.clone(),&candidate);ready.ticket=second.clone();ready.rollback_of_ticket=None;
        t.crash_ready(ready).unwrap();t.crash_local_ack(&fresh,&second,"checkpoint-receipt").unwrap();t.crash_complete(&fresh,&second,"checkpoint-receipt").unwrap();
        assert!(t.finish_ui_visibility(&recovered,&first,"checkpoint-receipt").is_err());
        assert!(t.finish_ui_visibility(&fresh,&second,"checkpoint-receipt").is_err());t.authorize_ui_visibility(&fresh,&second,"checkpoint-receipt").unwrap();t.authorize_ui_visibility(&fresh,&second,"checkpoint-receipt").unwrap();drop(t);
        let mut t=Transaction::interrupted(dir.path()).unwrap().unwrap();assert!(t.journal.ui_visibility_authorized);assert!(!t.journal.ui_visible_acknowledged);
        assert!(t.finish_ui_visibility(&fresh,&second,"checkpoint-receipt").is_err());t.authorize_ui_finalization(&fresh,&second,"checkpoint-receipt").unwrap();drop(t);
        let mut t=Transaction::interrupted(dir.path()).unwrap().unwrap();assert!(t.journal.ui_finalization_authorized);assert!(!t.journal.ui_visible_acknowledged);
        assert!(t.finish_ui_visibility(&fresh,&second,"checkpoint-receipt").is_err());t.authorize_ui_delivery(&fresh,&second,"checkpoint-receipt").unwrap();drop(t);
        let mut t=Transaction::interrupted(dir.path()).unwrap().unwrap();assert!(t.journal.ui_delivery_authorized);assert!(!t.journal.ui_visible_acknowledged);t.finish_ui_visibility(&fresh,&second,"checkpoint-receipt").unwrap();t.finish_ui_visibility(&fresh,&second,"checkpoint-receipt").unwrap();drop(t);
        assert!(Transaction::interrupted(dir.path()).unwrap().is_none());let t=Transaction::open(dir.path(),&original).unwrap();
        assert!(t.journal.ui_visible_acknowledged);assert_eq!(t.checkpoint(),&snapshot());
    }
    #[test]
    fn product_crash_before_native_ack_restores_old_until_recovered_ui_visibility(){
        let dir=tempfile::tempdir().unwrap();let t=product_begin(dir.path());let original=t.journal.ticket.clone();drop(t);
        let mut t=Transaction::interrupted(dir.path()).unwrap().unwrap();let old="a".repeat(64);let candidate="b".repeat(64);
        let fresh=owner("fresh",'f',"1.0.0");let ticket=t.arm_crash_recovery(fresh.clone(),&candidate,Some(&old),true,None).unwrap();
        t.observe_crash_selector(&fresh,&ticket,&old,None).unwrap();let mut ready=receipt(&t,fresh.clone(),&old);ready.ticket=ticket.clone();ready.rollback_of_ticket=Some(original.clone());
        t.crash_ready(ready).unwrap();t.crash_local_ack(&fresh,&ticket,"checkpoint-receipt").unwrap();t.crash_complete(&fresh,&ticket,"checkpoint-receipt").unwrap();drop(t);
        let mut t=Transaction::interrupted(dir.path()).unwrap().unwrap();assert_eq!(t.journal.crash_recovery.as_ref().unwrap().phase,CrashRecoveryPhase::NativeCommitted);
        t.authorize_ui_visibility(&fresh,&ticket,"checkpoint-receipt").unwrap();t.authorize_ui_finalization(&fresh,&ticket,"checkpoint-receipt").unwrap();t.authorize_ui_delivery(&fresh,&ticket,"checkpoint-receipt").unwrap();t.finish_ui_visibility(&fresh,&ticket,"checkpoint-receipt").unwrap();drop(t);assert!(Transaction::interrupted(dir.path()).unwrap().is_none());
        let t=Transaction::open(dir.path(),&original).unwrap();assert_eq!(t.checkpoint(),&snapshot());assert!(!t.journal.native_authority_published);
    }

}
