//! Native document identity and offline connectivity admission for signed
//! main hot updates. The caller must supply real native page-load generations;
//! this module accepts no renderer-declared generation or arbitrary URL.
use crate::{main_hot_transaction::{MainOwner,ReadyReceipt},main_hot_callbacks::NativeAdmission,
    connectivity_hot_idle::{Gate,Witness,Counts}};
use std::sync::{Arc,Mutex};
const MAIN:&str="main";
const PAGE:&str="/src/index.html";
pub(crate) const NATIVE_SHARING_MAIN_URL:&str="http://tauri.localhost/src/index.html?dkdsNativeOwner=1";
fn token(value:&str)->bool{value.len()==48&&value.bytes().all(|x|x.is_ascii_digit()||(b'a'..=b'f').contains(&x))}
fn local_page(url:&str,nonce:Option<&str>)->bool{
    let suffix=nonce.map(|n|format!("{PAGE}?dkdsMainHot={n}")).unwrap_or(PAGE.to_owned());
    ["tauri://localhost","http://tauri.localhost","https://tauri.localhost"].iter().any(|p|url==format!("{p}{suffix}"))
}
fn main_base(url:&str)->bool{local_page(url,None)||url==NATIVE_SHARING_MAIN_URL}
fn successor_url(base:&str,nonce:&str)->String{format!("{base}{}dkdsMainHot={nonce}",if base==NATIVE_SHARING_MAIN_URL{"&"}else{"?"})}
fn fresh(old:&MainOwner,new:&MainOwner,version:&str)->bool{
    new.plugin_id==old.plugin_id&&new.owner_id==old.owner_id&&new.project_id==old.project_id&&new.tab_id==old.tab_id&&new.activity_id==old.activity_id&&
    new.version==version&&token(&new.document_generation)&&new.document_generation!=old.document_generation&&new.session_id!=old.session_id
}
#[derive(Clone)]
struct Document{owner:MainOwner,label:String,generation:u64}
#[derive(Clone)]
struct Arm{owner:MainOwner,nonce:String,from_generation:u64,rollback:bool}
struct State{
    base_url:String,last_navigation_url:Option<String>,old:Document,current:Option<Document>,preview:Option<Document>,expected_preview:Option<(String,MainOwner)>,
    arm:Option<Arm>,revoked:bool,held:bool,ticket:Option<String>,checkpoint:Option<String>,
}
#[derive(Clone)]
pub(crate) struct NativeDocuments(Arc<Mutex<State>>);
impl NativeDocuments{
    pub(crate) fn new(old:MainOwner,generation:u64,url:&str)->Result<Self,String>{
        if old.plugin_id!="com.dkts.keithley-4200"||old.activity_id!="dkts-keithley-4200"||!token(&old.document_generation)||generation==0||!main_base(url){
            return Err("Native original main document not attested".into());
        }
        let doc=Document{owner:old,label:MAIN.into(),generation};
        Ok(Self(Arc::new(Mutex::new(State{base_url:url.into(),last_navigation_url:None,old:doc.clone(),current:Some(doc),preview:None,expected_preview:None,arm:None,revoked:false,held:true,ticket:None,checkpoint:None}))))
    }
    pub(crate) fn bind(&self,ticket:&str,checkpoint:&str)->Result<(),String>{
        if !token(ticket)||checkpoint.is_empty()||checkpoint.len()>128||checkpoint.chars().any(char::is_control){return Err("Native main transaction identity invalid".into());}
        let mut s=self.0.lock().map_err(|_|"Native document state unavailable")?;
        if s.revoked||!s.held||s.ticket.is_some(){return Err("Native main transaction already bound or revoked".into());}
        s.ticket=Some(ticket.into());s.checkpoint=Some(checkpoint.into());Ok(())
    }
    pub(crate) fn expect_preview(&self,label:&str,owner:MainOwner,version:&str)->Result<(),String>{
        let mut s=self.0.lock().map_err(|_|"Native document state unavailable")?;
        if s.revoked||!s.held||s.ticket.is_none()||s.expected_preview.is_some()||s.preview.is_some()||
            !label.strip_prefix("dkds-main-hot-preview-").is_some_and(token)||!fresh(&s.old.owner,&owner,version){
            return Err("Native isolated preview identity refused".into());
        }
        s.expected_preview=Some((label.into(),owner));Ok(())
    }
    /// Only a native PageLoad event from the actually created invisible
    /// incognito/profile-isolated child can attest the preview.
    pub(crate) fn preview_started(&self,label:&str,url:&str,generation:u64,profile_isolated:bool)->Result<MainOwner,String>{
        let mut s=self.0.lock().map_err(|_|"Native document state unavailable")?;
        let (expected,owner)=s.expected_preview.clone().ok_or("Native preview not armed")?;
        if s.revoked||!s.held||expected!=label||!local_page(url,None)||generation==0||!profile_isolated||s.preview.is_some(){
            return Err("Native preview document not independently isolated".into());
        }
        s.expected_preview=None;s.preview=Some(Document{owner:owner.clone(),label:label.into(),generation});Ok(owner)
    }
    pub(crate) fn arm_main(&self,current:&MainOwner,successor:MainOwner,nonce:&str,version:&str,rollback:bool)->Result<(),String>{
        let mut s=self.0.lock().map_err(|_|"Native document state unavailable")?;
        let doc=s.current.as_ref().ok_or("Native main current document unavailable")?;
        if s.revoked||!s.held||s.arm.is_some()||s.ticket.is_none()||s.preview.is_none()||&doc.owner!=current||
            !token(nonce)||!fresh(&s.old.owner,&successor,version)||successor.document_generation==current.document_generation||successor.session_id==current.session_id||
            s.preview.as_ref().is_some_and(|p|p.owner.document_generation==successor.document_generation||p.owner.session_id==successor.session_id)||
            rollback!=(successor.version==s.old.owner.version){return Err("Native main navigation authority stale".into());}
        s.arm=Some(Arm{owner:successor,nonce:nonce.into(),from_generation:doc.generation,rollback});Ok(())
    }
    /// Unsolicited navigation revokes the held authority. A requested URL
    /// must match the entire fixed local origin/path + one-use native nonce.
    pub(crate) fn main_started(&self,url:&str,generation:u64)->Result<(MainOwner,bool),String>{
        let mut s=self.0.lock().map_err(|_|"Native document state unavailable")?;
        let Some(arm)=s.arm.take()else{s.revoked=true;s.current=None;return Err("Unarmed main navigation".into());};
        if s.revoked||!s.held||generation<=arm.from_generation||url!=successor_url(&s.base_url,&arm.nonce){
            s.revoked=true;s.current=None;return Err("Native one-use navigation nonce or document generation stale".into());
        }
        s.current=Some(Document{owner:arm.owner.clone(),label:MAIN.into(),generation});s.last_navigation_url=Some(url.into());Ok((arm.owner,arm.rollback))
    }
    pub(crate) fn base_url(&self)->Option<String>{self.0.lock().ok().map(|s|s.base_url.clone())}
    // Native COM observer may run before or after Tauri PageLoadStarted.
    // This is a peek at exactly armed or consumed nonce, never a new grant.
    pub(crate) fn authorized_native_sharing_navigation(&self,url:&str)->bool{
       self.0.lock().is_ok_and(|s|!s.revoked&&s.base_url==NATIVE_SHARING_MAIN_URL&&
           (s.arm.as_ref().is_some_and(|a|url==successor_url(&s.base_url,&a.nonce))||s.last_navigation_url.as_deref()==Some(url)))
    }
    pub(crate) fn revoke(&self){if let Ok(mut s)=self.0.lock(){s.revoked=true;s.arm=None;s.current=None;s.preview=None;}}
    /// Native IPC dispatch must check the caller label and actual current
    /// generation before invoking any Core receipt handler.
    pub(crate) fn scope(&self,label:&str,generation:u64,owner:&MainOwner)->bool{
        let Ok(s)=self.0.lock()else{return false};
        !s.revoked&&s.held&&[s.current.as_ref(),s.preview.as_ref()].into_iter().flatten().any(|d|d.label==label&&d.generation==generation&&&d.owner==owner)
    }
    pub(crate) fn exact(&self,owner:&MainOwner)->bool{
        let Ok(s)=self.0.lock()else{return false};
        !s.revoked&&s.held&&[s.current.as_ref(),s.preview.as_ref()].into_iter().flatten().any(|d|&d.owner==owner)
    }
    pub(crate) fn old_held(&self,owner:&MainOwner)->bool{
        self.0.lock().is_ok_and(|s|!s.revoked&&s.held&&&s.old.owner==owner)
    }
    pub(crate) fn can_publish(&self,owner:&MainOwner,ticket:&str,checkpoint:&str)->bool{
        self.0.lock().is_ok_and(|s|!s.revoked&&s.held&&s.current.as_ref().is_some_and(|d|&d.owner==owner)&&
            s.ticket.as_deref()==Some(ticket)&&s.checkpoint.as_deref()==Some(checkpoint))
    }
    pub(crate) fn bind_rollback_ticket(&self,prior:&str,rollback:&str)->Result<(),String>{
        let mut s=self.0.lock().map_err(|_|"Native document state unavailable")?;
        if s.revoked||!s.held||s.ticket.as_deref()!=Some(prior)||!token(rollback)||rollback==prior||s.arm.as_ref().is_none_or(|a|!a.rollback){
            return Err("Native rollback ticket binding stale".into());
        }
        s.ticket=Some(rollback.into());Ok(())
    }
    /// Final native grant marker is separate from the durable selector. The
    /// outer host keeps normal native IPC denied until its persisted authority
    /// marker and exact acknowledgement have both succeeded.
    // Native-only authoritative successor read-back; held, stale or revoked
    // transactions cannot mint the next live document identity. The outer
    // coordinator must additionally compare the actual native page generation
    // and Gate's final live owner before admitting the next update.
    pub(crate) fn published_document(&self)->Option<(MainOwner,u64)>{
        let s=self.0.lock().ok()?;
        if s.revoked||s.held||s.arm.is_some()||s.preview.is_some(){return None;}
        let d=s.current.as_ref()?;
        (d.generation>s.old.generation&&d.owner.document_generation!=s.old.owner.document_generation&&
          d.owner.session_id!=s.old.owner.session_id).then(||(d.owner.clone(),d.generation))
    }
    pub(crate) fn release(&self,owner:&MainOwner)->Result<(),String>{
        let mut s=self.0.lock().map_err(|_|"Native document state unavailable")?;
        if s.revoked||!s.held||s.current.as_ref().is_none_or(|d|&d.owner!=owner){return Err("Native owner release scope stale".into());}
        s.held=false;s.preview=None;s.expected_preview=None;s.arm=None;Ok(())
    }
}
pub(crate) struct OfflineAdmission<F:Fn()->Result<Counts,String>>{
    pub documents:NativeDocuments,gate:Gate,witness:Witness,snapshot:F,
}
impl<F:Fn()->Result<Counts,String>> OfflineAdmission<F>{
    pub(crate) fn new(documents:NativeDocuments,gate:Gate,witness:Witness,snapshot:F)->Result<Self,String>{
        if !documents.old_held(&witness.owner)||!gate.verify_idle(&witness,&snapshot){return Err("Native offline connectivity witness stale".into());}
        Ok(Self{documents,gate,witness,snapshot})
    }
}
impl<F:Fn()->Result<Counts,String>> NativeAdmission for OfflineAdmission<F>{
    fn still_held(&self,old:&MainOwner)->bool{self.documents.old_held(old)&&&self.witness.owner==old&&self.gate.verify_idle(&self.witness,&self.snapshot)}
    fn exact_document(&self,owner:&MainOwner)->bool{self.documents.exact(owner)}
    fn accepts_provider_ready(&self,receipt:&ReadyReceipt)->bool{receipt.provider_ready.is_none()&&self.gate.verify_idle(&self.witness,&self.snapshot)}
    fn can_publish(&self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->bool{self.documents.can_publish(owner,ticket,checkpoint_receipt)&&self.gate.verify_idle(&self.witness,&self.snapshot)}
    fn publish(&mut self,owner:&MainOwner,ticket:&str,checkpoint_receipt:&str)->Result<(),String>{
        if !self.can_publish(owner,ticket,checkpoint_receipt){return Err("Native offline final admission stale".into());}
        self.gate.publish_successor(&self.witness,owner,&self.snapshot)
    }
    fn defer(&mut self,old:&MainOwner)->Result<(),String>{
        if !self.still_held(old){return Err("Native offline source no longer idle".into());}
        self.gate.abort(&self.witness)?;self.documents.release(old)
    }
}

#[cfg(test)]
mod tests{
 use super::*;use crate::connectivity_hot_idle::{Provider,Reservation,Operation};
 fn owner(g:char,version:&str)->MainOwner{MainOwner{plugin_id:"com.dkts.keithley-4200".into(),owner_id:"main".into(),project_id:"p".into(),tab_id:"t".into(),activity_id:"dkts-keithley-4200".into(),session_id:g.to_string(),document_generation:g.to_string().repeat(48),version:version.into()}}
 fn zero()->Result<Counts,String>{Ok(Counts::default())}
 fn provider()->Provider{Provider{plugin_id:"builtin.connectivity-center".into(),version:"1.2.12".into()}}
 fn docs()->(NativeDocuments,MainOwner){let old=owner('a',"1.0.0");let d=NativeDocuments::new(old.clone(),1,"http://tauri.localhost/src/index.html").unwrap();d.bind(&"b".repeat(48),"checkpoint").unwrap();(d,old)}
 #[test]
 fn exact_native_main_nonce_preview_and_real_idle_gate(){
  let (docs,old)=docs();let gate=Gate::default();
  let op=gate.admit(Operation::Tcp).unwrap();
  assert_eq!(gate.reserve(&old,&provider(),zero).unwrap(),Reservation::Deferred);drop(op);
  let Reservation::Ready(w)=gate.reserve(&old,&provider(),zero).unwrap()else{panic!("expected idle gate")};
  let mut admission=OfflineAdmission::new(docs.clone(),gate.clone(),w,zero).unwrap();
  let label=format!("dkds-main-hot-preview-{}","c".repeat(48));let preview=owner('b',"1.1.0");
  docs.expect_preview(&label,preview.clone(),"1.1.0").unwrap();
  assert!(docs.preview_started(&label,"http://tauri.localhost/src/index.html",1,false).is_err());
  docs.preview_started(&label,"http://tauri.localhost/src/index.html",1,true).unwrap();
  assert!(docs.scope(&label,1,&preview));assert!(!docs.scope("main",1,&preview));
  let new=owner('c',"1.1.0");let nonce="d".repeat(48);
  docs.arm_main(&old,new.clone(),&nonce,"1.1.0",false).unwrap();
  docs.main_started(&format!("http://tauri.localhost/src/index.html?dkdsMainHot={nonce}"),2).unwrap();
  assert!(!docs.scope("main",1,&old));assert!(!docs.scope("main",1,&new));assert!(docs.scope("main",2,&new));
  assert!(gate.admit(Operation::Tcp).is_err());assert!(!admission.can_publish(&new,"wrong","checkpoint"));
  assert!(admission.can_publish(&new,&"b".repeat(48),"checkpoint"));
  admission.publish(&new,&"b".repeat(48),"checkpoint").unwrap();
  docs.release(&new).unwrap();assert!(!docs.scope("main",2,&new));assert!(gate.admit(Operation::Tcp).is_ok());
 }
 #[test]
 fn stale_or_unsolicited_main_navigation_revokes_without_native_grant(){
  let (docs,old)=docs();let gate=Gate::default();let Reservation::Ready(w)=gate.reserve(&old,&provider(),zero).unwrap()else{panic!()};
  let admission=OfflineAdmission::new(docs.clone(),gate.clone(),w,zero).unwrap();
  let label=format!("dkds-main-hot-preview-{}","c".repeat(48));let preview=owner('b',"1.1.0");
  docs.expect_preview(&label,preview,"1.1.0").unwrap();docs.preview_started(&label,"http://tauri.localhost/src/index.html",1,true).unwrap();
  let new=owner('c',"1.1.0");let nonce="d".repeat(48);
  docs.arm_main(&old,new.clone(),&nonce,"1.1.0",false).unwrap();
  assert!(docs.main_started(&format!("http://tauri.localhost/src/index.html?dkdsMainHot={nonce}&extra=1"),2).is_err());
  assert!(!admission.can_publish(&new,&"b".repeat(48),"checkpoint"));assert!(gate.admit(Operation::Tcp).is_err());
 }
 #[test]
 fn rollback_uses_new_ticket_document_and_original_version_without_old_authority(){
  let (docs,old)=docs();let gate=Gate::default();let Reservation::Ready(w)=gate.reserve(&old,&provider(),zero).unwrap()else{panic!()};
  let mut admission=OfflineAdmission::new(docs.clone(),gate.clone(),w,zero).unwrap();
  let label=format!("dkds-main-hot-preview-{}","c".repeat(48));docs.expect_preview(&label,owner('b',"1.1.0"),"1.1.0").unwrap();
  docs.preview_started(&label,"http://tauri.localhost/src/index.html",1,true).unwrap();
  let next=owner('c',"1.1.0");let nonce="d".repeat(48);
  docs.arm_main(&old,next.clone(),&nonce,"1.1.0",false).unwrap();docs.main_started(&format!("http://tauri.localhost/src/index.html?dkdsMainHot={nonce}"),2).unwrap();
  let restored=owner('e',"1.0.0");let nonce="f".repeat(48);let rollback="e".repeat(48);
  docs.arm_main(&next,restored.clone(),&nonce,"1.0.0",true).unwrap();
  docs.bind_rollback_ticket(&"b".repeat(48),&rollback).unwrap();
  docs.main_started(&format!("http://tauri.localhost/src/index.html?dkdsMainHot={nonce}"),3).unwrap();
  assert!(!admission.can_publish(&restored,&"b".repeat(48),"checkpoint"));assert!(!admission.can_publish(&old,&rollback,"checkpoint"));
  admission.publish(&restored,&rollback,"checkpoint").unwrap();docs.release(&restored).unwrap();
  assert!(gate.admit(Operation::Tcp).is_ok());
 }
 #[test]fn shipping_native_sharing_main_preserves_fixed_base_and_exact_nonce(){
   let old=owner('a',"1.0.0");let docs=NativeDocuments::new(old.clone(),1,NATIVE_SHARING_MAIN_URL).unwrap();docs.bind(&"b".repeat(48),"checkpoint").unwrap();
   let p=owner('c',"1.1.0");let label=format!("dkds-main-hot-preview-{}","d".repeat(48));docs.expect_preview(&label,p.clone(),"1.1.0").unwrap();
   docs.preview_started(&label,"http://tauri.localhost/src/index.html",1,true).unwrap();
   let next=owner('e',"1.1.0");let nonce="f".repeat(48);docs.arm_main(&old,next.clone(),&nonce,"1.1.0",false).unwrap();
   let url=format!("{NATIVE_SHARING_MAIN_URL}&dkdsMainHot={nonce}");
   assert!(docs.authorized_native_sharing_navigation(&url));assert!(!docs.authorized_native_sharing_navigation(&format!("{url}&extra=1")));
   assert!(!docs.authorized_native_sharing_navigation(&format!("http://tauri.localhost/src/index.html?dkdsMainHot={nonce}")));
   docs.main_started(&url,2).unwrap();assert!(docs.authorized_native_sharing_navigation(&url));assert_eq!(docs.base_url().as_deref(),Some(NATIVE_SHARING_MAIN_URL));
   assert!(docs.main_started(&url,3).is_err());assert!(!docs.authorized_native_sharing_navigation(&url));
 }

}
