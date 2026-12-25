//! Standalone native paired account actions (no Tauri/HTTP or renderer
//! authority). Explicit local command is required; pair/share/receive require
//! the exact one-use sealed owner consent receipt and fresh account/scope.
use super::{Book,DeviceKey,Prompt,dpapi,hex};
use super::pairing_service::{deny,open_device_key,public_book_rows,plan_card,selected,parse_fp,address,private_scope};
use super::direct_tls::endpoint::{Scope as NetScope,project::ProjectPeer};
use crate::{electron_native_consent::{ConsentScope,ConsentReceipt,NativeDecision,digest_bytes},electron_native_profile::NativeProfile,mcp_peer_project_scope::ParentScope,mcp_peer_requests::ProjectRequest};
use serde_json::{Value,json};
use std::{fs::File,future::Future,net::SocketAddrV4,path::PathBuf,sync::Arc};

#[derive(Default)]
pub(crate) struct LocalAccount{
    profile:Option<Arc<NativeProfile>>,
    slot:Option<(PathBuf,File)>,
}
pub(crate) enum PairPreparation{Existing(Value),Pending(PendingPair)}
pub(crate) struct PendingPair{
    old:Book,prompt:Prompt,scope:ConsentScope,
}
impl PendingPair{pub(crate) fn scope(&self)->ConsentScope{self.scope.clone()}}
pub(crate) struct Selection{
    profile:Arc<NativeProfile>,owner_key:[u8;32],peer:Arc<ProjectPeer>,scope:NetScope,
    remote:SocketAddrV4,consent:ConsentScope,
}
pub(crate) struct AuthorizedSelection(Selection);
impl Selection{
    pub(crate) fn consent(&self)->ConsentScope{self.consent.clone()}
    fn current(&self)->bool{
        let route=match &self.scope{
            NetScope::Lan(interface)=>match &self.consent{
                ConsentScope::Share{..}=>interface.current(),
                ConsentScope::Receive{..}=>interface.current_on_link_peer(*self.remote.ip()),
                _=>false,
            },
            #[cfg(all(test,not(feature="hosted-owner-product-proof")))]
            NetScope::Loopback=>false,
            #[cfg(feature="hosted-owner-product-proof")]
            NetScope::Loopback=>crate::hosted_owner_product_fixture::loopback(0,"127.0.0.1"),
        };
        route&&self.profile.checked_root().ok().and_then(|root|dpapi::load(root,self.owner_key).ok()).is_some_and(|book|self.peer.matches_book(&book))
    }
    // Only this type is passed to the eventual native actor. No caller may
    // turn a route/Book selection directly into project sharing authority.
    pub(crate) fn authorize(self,receipt:ConsentReceipt,current_owner:impl Fn()->bool)->Result<Option<AuthorizedSelection>,String>{
        if receipt.scope()!=&self.consent||!current_owner()||!self.current(){return Err(deny())}
        if receipt.decision()==NativeDecision::Cancel{return Ok(None)}
        if !current_owner()||!self.current(){return Err(deny())}
        Ok(Some(AuthorizedSelection(self)))
    }
}
impl AuthorizedSelection{
    pub(crate) fn scope(&self)->NetScope{self.0.scope}
    pub(crate) fn remote(&self)->SocketAddrV4{self.0.remote}
    pub(crate) fn peer(&self)->Arc<ProjectPeer>{self.0.peer.clone()}
    pub(crate) fn consent(&self)->&ConsentScope{&self.0.consent}
    pub(crate) fn current(&self)->bool{self.0.current()}
}
impl LocalAccount{
    #[cfg(feature="hosted-owner-product-proof")]
    pub(crate) fn hosted_fixture(base:&std::path::Path)->Result<Self,String>{let profile=NativeProfile::synthetic(base,true).map_err(|_|deny())?.ok_or_else(deny)?;Ok(Self{profile:Some(Arc::new(profile)),slot:None})}
    fn profile(&mut self,create:bool)->Result<Option<Arc<NativeProfile>>,String>{
        if self.profile.is_none(){
            self.profile=NativeProfile::resolve(create).map_err(|_|deny())?.map(Arc::new);
        }
        Ok(self.profile.clone())
    }
    fn key(&mut self,create:bool)->Result<Option<(Arc<NativeProfile>,Arc<DeviceKey>)>,String>{
        let Some(profile)=self.profile(create)? else{return Ok(None)};
        let root=profile.checked_root().map_err(|_|deny())?;
        let key=open_device_key(root,create,&mut self.slot)?;
        if let Some((path,file))=&self.slot{
            if path!=root{return Err(deny())}
            crate::mcp_peer_account_file::checked_lock(root,file).map_err(|_|deny())?;
        }
        Ok(key.map(|key|(profile,key)))
    }
    fn existing(&mut self)->Result<(Arc<NativeProfile>,Arc<DeviceKey>,Book),String>{
        let (profile,key)=self.key(false)?.ok_or("请先生成本机配对卡。")?;
        let book=dpapi::load(profile.checked_root().map_err(|_|deny())?,key.public_key())?;
        Ok((profile,key,book))
    }
    pub(crate) fn status(&mut self)->Result<Value,String>{
        let mut result=json!({"supported":true,"interfaces":crate::lan_project_companion_private::list_private_interfaces(),"initialized":false,"peers":[],"revision":0});
        if let Some((profile,key))=self.key(false)?{
            let rows=public_book_rows(profile.checked_root().map_err(|_|deny())?,&key)?;
            for name in ["initialized","ownCard","ownFingerprint","peers","revision"]{result[name]=rows[name].clone();}
        }
        Ok(result)
    }
    // Explicit trusted local Initialize command only, not background status.
    pub(crate) fn initialize(&mut self,current:impl Fn()->bool)->Result<Value,String>{
        if !current(){return Err(deny())}
        self.key(true)?.ok_or_else(deny)?;
        if !current(){return Err(deny())}
        self.status()
    }
    pub(crate) fn prepare_pair(&mut self,card:&str,current:impl Fn()->bool)->Result<PairPreparation,String>{
        if !current(){return Err(deny())}
        let (_,_,book)=self.existing()?;
        let Some(prompt)=plan_card(&book,card)? else{return Ok(PairPreparation::Existing(self.status()?))};
        if !current(){return Err(deny())}
        let scope=ConsentScope::Pair{peer:prompt.offer.stable_peer.clone(),fingerprint:hex(prompt.fingerprint),
            revision:book.revision,replaces:prompt.replaces.map(hex),card_digest:digest_bytes(card.as_bytes())};
        Ok(PairPreparation::Pending(PendingPair{old:book,prompt,scope}))
    }
    pub(crate) async fn commit_pair<F:Future<Output=Result<(),String>>>(&mut self,pending:PendingPair,receipt:ConsentReceipt,current:impl Fn()->bool,retire_project:impl FnOnce()->F)->Result<Value,String>{
        if receipt.scope()!=&pending.scope||!current(){return Err(deny())}
        let (profile,key,book)=self.existing()?;
        if book!=pending.old||key.public_key()!=pending.old.owner_key||!current(){return Err(deny())}
        if receipt.decision()==NativeDecision::Cancel{return self.status()}
        let next=book.approve(pending.prompt,true).map_err(|_|deny())?.ok_or_else(deny)?;
        // Existing native project grants depend on the exact Book revision.
        // Retire them before changing that revision; a failed commit cannot
        // leave the old permission active.
        retire_project().await?;
        if !current(){return Err(deny())}
        dpapi::commit(profile.checked_root().map_err(|_|deny())?,&book,&next)?;
        self.status()
    }
    pub(crate) async fn revoke<F:Future<Output=Result<(),String>>>(&mut self,peer:&str,fingerprint:&str,revision:u64,current:impl Fn()->bool,retire_project:impl FnOnce()->F)->Result<Value,String>{
        if !current(){return Err(deny())}
        let (profile,_,book)=self.existing()?;
        selected(&book,revision,peer,fingerprint)?;
        let next=book.revoke(revision,peer,parse_fp(fingerprint)?).map_err(|_|deny())?;
        retire_project().await?;
        if !current(){return Err(deny())}
        dpapi::commit(profile.checked_root().map_err(|_|deny())?,&book,&next)?;
        self.status()
    }
    pub(crate) fn select_project(&mut self,request:&ProjectRequest,owner:ParentScope,current:impl Fn()->bool)->Result<Selection,String>{
        if !owner.valid()||!current(){return Err(deny())}
        let (profile,key,book)=self.existing()?;
        let (peer_name,fp,revision,index,local,port,target)=match request{
            ProjectRequest::Share{peer,fingerprint,revision,index,address,port}=>(peer,fingerprint,*revision,*index,address,*port,None),
            ProjectRequest::Receive{peer,fingerprint,revision,index,address,target,port}=>(peer,fingerprint,*revision,*index,address,*port,Some(target)),
            _=>return Err(deny()),
        };
        if port<1024||port==8766{return Err(deny())}
        let identity=selected(&book,revision,peer_name,fp)?;
        let fingerprint=parse_fp(fp)?;
        let local_ip=address(local)?;
        #[cfg(feature="hosted-owner-product-proof")]
        let scope=if crate::hosted_owner_product_fixture::loopback(index,local)&&target.is_none_or(|ip|ip=="127.0.0.1"){NetScope::Loopback}else{private_scope(index,local_ip)?};
        #[cfg(not(feature="hosted-owner-product-proof"))]
        let scope=private_scope(index,local_ip)?;
        let remote=SocketAddrV4::new(match target{Some(ip)=>address(ip)?,None=>local_ip},port);
        let consent=match target{
            Some(target)=>ConsentScope::Receive{peer:peer_name.clone(),fingerprint:fp.clone(),revision,owner,index,address:local.clone(),target:target.clone(),port},
            None=>ConsentScope::Share{peer:peer_name.clone(),fingerprint:fp.clone(),revision,owner,index,address:local.clone(),port},
        };
        let owner_key=key.public_key();
        let peer=Arc::new(ProjectPeer::checked(&book,key,identity,revision,fingerprint).map_err(|_|deny())?);
        let selected=Selection{profile,owner_key,peer,scope,remote,consent};
        if !current()||!selected.current(){return Err(deny())}
        Ok(selected)
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    use crate::electron_native_consent::ConsentGate;
    use super::super::{Card,pairing_service::lan_id};
    use ring::{rand::SystemRandom,signature::Ed25519KeyPair};
    use std::cell::Cell;
    fn fixture()->(tempfile::TempDir,LocalAccount){
        let dir=tempfile::tempdir().unwrap();
        let profile=NativeProfile::synthetic(dir.path(),true).unwrap().unwrap();
        (dir,LocalAccount{profile:Some(Arc::new(profile)),slot:None})
    }
    fn card()->String{
        let pkcs8=Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();let key=DeviceKey::from_pkcs8(pkcs8.as_ref()).unwrap();
        serde_json::to_string(&Card::own(lan_id(key.public_key()),&key).unwrap()).unwrap()
    }
    fn pending(account:&mut LocalAccount,card:&str)->PendingPair{
        match account.prepare_pair(card,||true).unwrap(){PairPreparation::Pending(plan)=>plan,_=>panic!("expected new card")}
    }
    fn receipt(scope:ConsentScope,decision:&str)->ConsentReceipt{
        let gate=ConsentGate::new([9;32],1,scope).unwrap();
        let envelope:Value=serde_json::from_slice(&gate.envelope().unwrap()).unwrap();let data:Value=serde_json::from_str(envelope["payload"].as_str().unwrap()).unwrap();
        let reply=json!({"kind":"consent_reply","owner_nonce":data["owner_nonce"],"sequence":1,"consent_nonce":data["consent_nonce"],"digest":envelope["digest"],"decision":decision});
        gate.finish(&serde_json::to_vec(&reply).unwrap()).unwrap()
    }
    #[tokio::test]
    async fn standalone_account_explicit_init_cancel_pair_revoke_and_no_hidden_status_creation(){
        let (_dir,mut account)=fixture();let root=account.profile.as_ref().unwrap().checked_root().unwrap().to_owned();
        assert_eq!(account.status().unwrap()["initialized"],false);assert!(!root.join("mcp-device-key.dpapi").exists());
        assert_eq!(account.initialize(||true).unwrap()["initialized"],true);
        let remote=card();let plan=pending(&mut account,&remote);let canceled=receipt(plan.scope(),"cancel");
        let retired=Cell::new(0);
        assert_eq!(account.commit_pair(plan,canceled,||true,||async{retired.set(1);Ok(())}).await.unwrap()["revision"],0);assert_eq!(retired.get(),0);
        let plan=pending(&mut account,&remote);let yes=receipt(plan.scope(),"approve");
        let paired=account.commit_pair(plan,yes,||true,||async{retired.set(2);Ok(())}).await.unwrap();assert_eq!(retired.get(),2);assert_eq!(paired["revision"],1);
        assert!(matches!(account.prepare_pair(&remote,||true).unwrap(),PairPreparation::Existing(_)));
        let peer=paired["peers"][0]["id"].as_str().unwrap();let fingerprint=paired["peers"][0]["fingerprint"].as_str().unwrap();
        assert!(account.revoke(peer,fingerprint,0,||true,||async{panic!("stale revoke retired")}).await.is_err());
        let revoked=account.revoke(peer,fingerprint,1,||true,||async{retired.set(3);Ok(())}).await.unwrap();
        assert_eq!(revoked["revision"],2);assert_eq!(revoked["peers"],json!([]));assert_eq!(retired.get(),3);
    }
    #[tokio::test]
    async fn standalone_pair_refuses_wrong_receipt_and_stale_book_without_mutation(){
        let (_dir,mut account)=fixture();account.initialize(||true).unwrap();
        let first=card();let second=card();
        let a=pending(&mut account,&first);let b=pending(&mut account,&second);
        let wrong=receipt(b.scope(),"approve");
        assert!(account.commit_pair(a,wrong,||true,||async{panic!("wrong receipt retired")}).await.is_err());assert_eq!(account.status().unwrap()["revision"],0);
        let a=pending(&mut account,&first);let yes=receipt(a.scope(),"approve");
        account.commit_pair(a,yes,||true,||async{Ok(())}).await.unwrap();
        let stale=receipt(b.scope(),"approve");
        assert!(account.commit_pair(b,stale,||true,||async{panic!("stale receipt retired")}).await.is_err());
        assert_eq!(account.status().unwrap()["revision"],1);
    }
}
