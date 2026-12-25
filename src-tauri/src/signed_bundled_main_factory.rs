//! Native-only signed bundled main factory script grant.
//! No renderer command can create this authority. A future independent
//! signed selector caller must supply the exact staged native ticket and
//! current main document owner; navigation invalidates every script grant.
use std::{collections::BTreeMap,sync::Mutex};
use serde_json::{json,Value};
#[derive(Default)]
pub struct Host(Mutex<Option<Grant>>);
struct Grant{ticket:String,document:String,token:String,metadata:Value,scripts:BTreeMap<String,String>,acknowledged:bool}
impl Host{
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    pub(crate) fn reserve(&self,staged:&crate::signed_bundled_tool::StagedBundledTool,previous:&crate::activity_hot_owner::Owner,document:&str)->Result<Value,String>{
        if previous.plugin_id!="com.dkds.tools.pulse-sampler"||previous.activity_id!="pulse-sampler-tool"||
            previous.session_id!="main"||previous.version!=staged.old_version()||previous.document_generation!=document||document.is_empty(){
            return Err("Signed bundled main owner changed".into());
        }
        let verified=staged.verified();let manifest=verified.manifest();
        let mut owner=previous.clone();owner.version=manifest["version"].as_str().ok_or("Missing signed main version")?.to_owned();
        let mut bytes=[0u8;24];getrandom::fill(&mut bytes).map_err(|_|"Main factory token unavailable")?;
        let token=bytes.iter().map(|b|format!("{b:02x}")).collect::<String>();
        getrandom::fill(&mut bytes).map_err(|_|"Main factory checkpoint unavailable")?;
        let receipt=bytes.iter().map(|b|format!("{b:02x}")).collect::<String>();
        let mut scripts=BTreeMap::new();
        for row in manifest["scripts"].as_array().ok_or("Signed main script contract missing")?{
            let name=row.as_str().ok_or("Signed main script invalid")?;
            if name.contains('/')||name.contains('\\')||!name.ends_with(".js")||
                scripts.insert(name.to_owned(),verified.files().get(name).ok_or("Signed main script missing")?.clone()).is_some(){
                return Err("Signed main script identity invalid".into());
            }
        }
        let worker=verified.files().get("steady-state-task.js").ok_or("Signed main worker missing")?;
        let metadata=json!({"ticket":staged.ticket(),"packageDigest":verified.digest(),"manifest":manifest,
            "mainOwner":owner,"previousMainOwner":previous,"previousPackageDigest":staged.old_digest(),"checkpointReceipt":receipt,
            "scriptBase":format!("http://dkds-plugin.localhost/{token}/"),"taskSources":{"steady-state-task.js":worker},
            "taskCoreSources":verified.baseline()["taskCoreSources"]});
        let mut held=self.0.lock().map_err(|_|"Main factory grant unavailable")?;
        if let Some(old)=held.as_ref(){
            if old.ticket==staged.ticket()&&old.document==document&&old.metadata["previousMainOwner"]==json!(previous)&&old.metadata["packageDigest"]==verified.digest(){
                return Ok(old.metadata.clone());
            }
            return Err("Another signed main factory grant held".into());
        }
        *held=Some(Grant{ticket:staged.ticket().into(),document:document.into(),token,metadata:metadata.clone(),scripts,acknowledged:false});Ok(metadata)
    }
    pub(crate) fn script(&self,label:&str,path:&str)->Option<String>{
        if label!="main"{return None;}
        let (token,file)=path.strip_prefix('/')?.split_once('/')?;
        let held=self.0.lock().ok()?;let grant=held.as_ref()?;
        if grant.token!=token{return None;}grant.scripts.get(file).cloned()
    }
    pub(crate) fn read(&self,ticket:&str,document:&str)->Option<Value>{
        let held=self.0.lock().ok()?;held.as_ref().filter(|row|row.ticket==ticket&&row.document==document).map(|row|row.metadata.clone())
    }
    // Main acknowledgement records only the exact native grant identity.
    // This is not publication; the future signed selector CAS must check
    // it alongside child publish ACK, old owner verification and visibility.
    pub(crate) fn acknowledge(&self,ticket:&str,document:&str,owner:&crate::activity_hot_owner::Owner,receipt:&str)->bool{
        let Ok(mut held)=self.0.lock()else{return false;};
        let Some(grant)=held.as_mut().filter(|g|g.ticket==ticket&&g.document==document)else{return false;};
        if grant.metadata["mainOwner"]!=json!(owner)||grant.metadata["checkpointReceipt"].as_str()!=Some(receipt){return false;}
        grant.acknowledged=true;true
    }
    pub(crate) fn acknowledged(&self,ticket:&str,document:&str)->bool{
        self.0.lock().ok().is_some_and(|held|held.as_ref().is_some_and(|g|g.ticket==ticket&&g.document==document&&g.acknowledged))
    }
    pub(crate) fn with_exact_ack<T>(&self,ticket:&str,document:&str,previous:&crate::activity_hot_owner::Owner,next:&crate::activity_hot_owner::Owner,previous_digest:&str,digest:&str,f:impl FnOnce()->Result<T,String>)->Result<T,String>{
        let held=self.0.lock().map_err(|_|"Main factory grant unavailable")?;
        let grant=held.as_ref().filter(|g|g.ticket==ticket&&g.document==document&&g.acknowledged&&
            g.metadata["previousMainOwner"]==json!(previous)&&g.metadata["mainOwner"]==json!(next)&&g.metadata["previousPackageDigest"].as_str()==Some(previous_digest)&&g.metadata["packageDigest"].as_str()==Some(digest))
            .ok_or("Exact signed main acknowledgement missing")?;
        let _=grant;
        f()
    }
    pub(crate) fn finish(&self,ticket:&str,document:&str)->bool{
        let Ok(mut held)=self.0.lock()else{return false;};
        if held.as_ref().is_some_and(|r|r.ticket==ticket&&r.document==document){*held=None;true}else{false}
    }
    pub(crate) fn abandon(&self,ticket:&str){
        if let Ok(mut held)=self.0.lock(){if held.as_ref().is_some_and(|r|r.ticket==ticket){*held=None;}}
    }
    pub(crate) fn invalidate(&self){if let Ok(mut held)=self.0.lock(){*held=None;}}
}
