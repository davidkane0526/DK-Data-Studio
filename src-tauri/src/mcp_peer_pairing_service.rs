//! Shared native account-bound pairing and exact private-interface selection.
//! Caller supplies an exact local profile root and genuine native confirmation;
//! this module does not expose a UI, listener, generic route or approval input.
use super::{Book,Card,DeviceKey,Identity,Prompt,dpapi,hex};
use super::direct_tls::endpoint::Scope as NetScope;
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::{fs::{self,File,OpenOptions},net::Ipv4Addr,os::windows::fs::OpenOptionsExt,path::{Path,PathBuf},sync::Arc};
pub(super) fn deny()->String{"配对状态已变更或不可用。".into()}
pub(super) fn lan_id(key:[u8;32])->Identity{Identity{stable_peer:format!("dkds-{}",hex(Sha256::digest(key).into())),user:1}}
pub(super) fn parse_fp(s:&str)->Result<[u8;32],String>{if s.len()!=64||!s.bytes().all(|b|b.is_ascii_hexdigit()&&!b.is_ascii_uppercase()){return Err(deny());}let mut out=[0;32];for(i,x)in out.iter_mut().enumerate(){*x=u8::from_str_radix(&s[i*2..i*2+2],16).map_err(|_|deny())?;}Ok(out)}
pub(super) fn selected(book:&Book,revision:u64,peer:&str,fp:&str)->Result<Identity,String>{if revision!=book.revision{return Err(deny());}let digest=parse_fp(fp)?;let c=&book.peers.iter().find(|r|r.card.stable_peer==peer).ok_or_else(deny)?.card;if c.fingerprint().map_err(|_|deny())?!=digest||lan_id(c.public_key).stable_peer!=c.stable_peer||c.user!=1{return Err(deny());}Ok(lan_id(c.public_key))}
pub(super) fn address(s:&str)->Result<Ipv4Addr,String>{let a:Ipv4Addr=s.parse().map_err(|_|deny())?;if a.to_string()!=s{return Err(deny());}Ok(a)}

pub(super) fn private_scope(index:u32,ip:Ipv4Addr)->Result<NetScope,String>{NetScope::select_lan(index,ip).map_err(|_|deny())}
// Exclusive per-native-host profile lock and original no-repair-on-missing-key
// behavior. The caller owns its slot until native host shutdown.
pub(super) fn open_device_key(root:&Path,create:bool,slot:&mut Option<(PathBuf,File)>)->Result<Option<Arc<DeviceKey>>,String>{
  let exists=match fs::symlink_metadata(root.join("mcp-device-key.dpapi")){Ok(m) if m.file_type().is_file()=>true,Ok(_)=>return Err(deny()),Err(e) if e.kind()==std::io::ErrorKind::NotFound=>false,Err(_)=>return Err(deny())};
  if !exists{match fs::symlink_metadata(root.join("mcp-peer-trust.dpapi")){Ok(_)=>return Err("设备密钥缺失，已有配对记录保持不变。请先恢复原密钥。".into()),Err(e)if e.kind()==std::io::ErrorKind::NotFound=>{},Err(_)=>return Err(deny())}if !create{return Ok(None);}}
  if let Some((p,_))=&*slot{if p!=root{return Err(deny());}}else{fs::create_dir_all(root).map_err(|_|deny())?;let file=OpenOptions::new().read(true).write(true).create(true).share_mode(0).custom_flags(crate::mcp_peer_account_file::OPEN_REPARSE_POINT).open(root.join("peer-owner.lock")).map_err(|_|"另一软件实例正在使用配对设置。")?;crate::mcp_peer_account_file::checked_lock(root,&file).map_err(|_|deny())?;*slot=Some((root.to_owned(),file));}
  Ok(Some(Arc::new(DeviceKey::load_or_create(root)?)))
}
pub(super) fn public_book_rows(root:&Path,key:&DeviceKey)->Result<Value,String>{
 let own=Card::own(lan_id(key.public_key()),key).map_err(|_|deny())?;
 let book=dpapi::load(root,key.public_key())?;let mut peers=Vec::new();
 for r in &book.peers{peers.push(json!({"id":r.card.stable_peer,"fingerprint":hex(r.card.fingerprint().map_err(|_|deny())?)}));}
 Ok(json!({"initialized":true,"ownCard":serde_json::to_string(&own).map_err(|_|deny())?,"ownFingerprint":hex(own.fingerprint().map_err(|_|deny())?),"peers":peers,"revision":book.revision}))
}
pub(super) fn plan_card(book:&Book,card:&str)->Result<Option<Prompt>,String>{
 let offer=Card::parse(card.as_bytes()).map_err(|_|deny())?;
 if offer.user!=1||offer.stable_peer!=lan_id(offer.public_key).stable_peer{return Err(deny());}
 book.plan(offer).map_err(|_|deny())
}
pub(super) fn pair_message(prompt:&Prompt)->String{
 format!("请对照另一台电脑配对卡显示的完整指纹。\n设备：{}\n指纹：\n{}\n此步骤建立设备身份信任，状态查询范围不变；工程共享需另行确认。\n{}",prompt.offer.stable_peer,hex(prompt.fingerprint),prompt.replaces.map(|x|format!("替换旧指纹 {}",hex(x))).unwrap_or_default())
}

#[cfg(test)]
mod tests {
 use super::*;
 use ring::{rand::SystemRandom,signature::Ed25519KeyPair};
 fn key()->DeviceKey{let raw=Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();DeviceKey::from_pkcs8(raw.as_ref()).unwrap()}
 #[test]fn selected_card_and_interface_require_exact_identity_and_revision(){
    let owner=key();let remote=key();let identity=lan_id(remote.public_key());let card=Card::own(identity.clone(),&remote).unwrap();
    let book=Book::empty(owner.public_key()).unwrap();let encoded=serde_json::to_string(&card).unwrap();
    let plan=plan_card(&book,&encoded).unwrap().unwrap();
    let fp=hex(plan.fingerprint);
    let next=book.approve(plan,true).unwrap().unwrap();
    assert!(selected(&next,next.revision,&identity.stable_peer,&fp).is_ok());
    assert!(selected(&next,0,&identity.stable_peer,&fp).is_err());
    assert!(selected(&next,next.revision,"foreign",&fp).is_err());
    assert!(selected(&next,next.revision,&identity.stable_peer,&"0".repeat(64)).is_err());
    assert!(parse_fp(&"A".repeat(64)).is_err());assert!(parse_fp("01").is_err());
    assert!(address("192.168.1.4").is_ok());assert!(address(" 192.168.1.4").is_err());assert!(address("::1").is_err());
    assert!(private_scope(0,Ipv4Addr::LOCALHOST).is_err());assert!(private_scope(1,"8.8.8.8".parse().unwrap()).is_err());
    let foreign=Card{stable_peer:"foreign".into(),..card};assert!(plan_card(&book,&serde_json::to_string(&foreign).unwrap()).is_err());
 }
 #[test]fn no_key_status_does_not_create_and_missing_key_never_repairs_existing_book(){
    let temp=tempfile::tempdir().unwrap();let root=temp.path().join("new-profile");let mut slot=None;
    assert!(open_device_key(&root,false,&mut slot).unwrap().is_none());assert!(!root.exists());
    std::fs::create_dir(&root).unwrap();let trust=root.join("mcp-peer-trust.dpapi");std::fs::write(&trust,b"synthetic existing trust").unwrap();
    assert!(open_device_key(&root,true,&mut slot).is_err());assert!(slot.is_none());
    assert!(!root.join("mcp-device-key.dpapi").exists());assert_eq!(std::fs::read(&trust).unwrap(),b"synthetic existing trust");
 }
 #[test]fn initialized_account_book_rows_expose_public_card_and_exact_revision_only(){
    let temp=tempfile::tempdir().unwrap();let root=temp.path().join("new-profile");let mut slot=None;
    let key=open_device_key(&root,true,&mut slot).unwrap().unwrap();assert!(slot.is_some());
    let rows=public_book_rows(&root,&key).unwrap();
    let expected=Card::own(lan_id(key.public_key()),&key).unwrap();
    assert_eq!(rows["initialized"],true);assert_eq!(rows["revision"],0);
    assert_eq!(rows["ownCard"],serde_json::to_string(&expected).unwrap());
    assert_eq!(rows["ownFingerprint"],hex(expected.fingerprint().unwrap()));
    assert_eq!(rows["peers"],json!([]));assert!(rows.get("privateKey").is_none());
 }
}
