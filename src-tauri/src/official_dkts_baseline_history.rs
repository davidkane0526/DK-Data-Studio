//! Private authenticated built-in baseline archive. The allowlist is embedded
//! in the newly signed application, not obtained from writable user data.
use sha2::{Digest,Sha256};
use semver::Version;
use std::{collections::BTreeMap,fs,io::{Read,Write},path::{Path,PathBuf}};
const MAX_ARCHIVE:usize=10*1024*1024;
const MAX_BASELINES:usize=128;
fn version(v:&str)->Result<Version,String>{
 let n=Version::parse(v).map_err(|_|"Invalid sealed historical version")?;
 if n.to_string()!=v||!n.pre.is_empty()||!n.build.is_empty()||v.len()>26{return Err("Invalid sealed historical version".into());}Ok(n)
}
fn digest(bytes:&[u8])->String{format!("{:x}",Sha256::digest(bytes))}
fn digest_valid(s:&str)->bool{s.len()==64&&s.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))}
#[derive(Clone,Debug)]
pub(crate) struct History{versions:BTreeMap<Version,String>}
impl History{
 pub(crate) fn parse(seal:&str,current:&str,current_digest:&str)->Result<Self,String>{
  let current=version(current)?;if !digest_valid(current_digest){return Err("Invalid current embedded baseline".into());}
  let mut versions=BTreeMap::new();let mut digests=std::collections::BTreeSet::new();
  if seal.len()>MAX_BASELINES*100{return Err("Historical seal oversized".into());}
  for row in seal.lines(){
   let(v,d)=row.split_once('\t').ok_or("Invalid historical baseline row")?;let v=version(v)?;
   if !digest_valid(d)||v>current||!digests.insert(d.to_owned())||versions.insert(v,d.into()).is_some(){return Err("Historical baseline ambiguity".into());}
  }
  if versions.len()>MAX_BASELINES||versions.get(&current).map(String::as_str)!=Some(current_digest){return Err("Signed application missing exact current baseline".into());}
  Ok(Self{versions})
 }
 pub(crate) fn authorises(&self,v:&str,d:&str)->bool{version(v).ok().and_then(|v|self.versions.get(&v)).map(String::as_str)==Some(d)}
}
fn ordinary_file(path:&Path)->Result<fs::Metadata,String>{
 let m=fs::symlink_metadata(path).map_err(|e|e.to_string())?;
 #[cfg(windows)]{use std::os::windows::fs::MetadataExt;if m.file_attributes()&0x400!=0{return Err("Historical archive cannot be reparse point".into());}}
 if !m.is_file()||m.file_type().is_symlink()||m.len()>MAX_ARCHIVE as u64||m.len()<30{return Err("Invalid historical archive".into());}Ok(m)
}
fn archive_dir(base:&Path)->Result<PathBuf,String>{
 crate::plugin_stage::ordinary_dir(base)?;
 let dir=base.join("historical-bundled-v1");
 match fs::create_dir(&dir){Ok(())=>(),Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists=>(),Err(e)=>return Err(e.to_string())}
 crate::plugin_stage::ordinary_dir(&dir)?;Ok(dir)
}
fn archive_path(dir:&Path,v:&str,d:&str)->Result<PathBuf,String>{
 version(v)?;if !digest_valid(d){return Err("Invalid historical archive digest".into());}Ok(dir.join(format!("{v}-{d}.dkplugin")))
}
fn exact_read(file:&Path,d:&str)->Result<Vec<u8>,String>{
 let m=ordinary_file(file)?;let reader=fs::File::open(file).map_err(|e|e.to_string())?;
 let mut bytes=Vec::with_capacity(m.len() as usize);reader.take(MAX_ARCHIVE as u64+1).read_to_end(&mut bytes).map_err(|e|e.to_string())?;
 if bytes.len()!=m.len() as usize||digest(&bytes)!=d||!bytes.starts_with(b"PK\x03\x04"){return Err("Historical archive bytes changed".into());}Ok(bytes)
}
/// Only accepts actual compile-embedded bytes checked against signed history.
pub(crate) fn preserve(base:&Path,history:&History,v:&str,d:&str,bytes:&[u8])->Result<(),String>{
 if !history.authorises(v,d)||bytes.len()<30||bytes.len()>MAX_ARCHIVE||digest(bytes)!=d||!bytes.starts_with(b"PK\x03\x04"){return Err("Embedded historical baseline identity mismatch".into());}
 let dir=archive_dir(base)?;let path=archive_path(&dir,v,d)?;
 match fs::symlink_metadata(&path){
  Ok(_)=>{exact_read(&path,d)?;return Ok(());},Err(e) if e.kind()==std::io::ErrorKind::NotFound=>(),Err(e)=>return Err(e.to_string())
 }
 let mut tmp=tempfile::NamedTempFile::new_in(dir).map_err(|e|e.to_string())?;
 tmp.write_all(bytes).and_then(|_|tmp.flush()).and_then(|_|tmp.as_file().sync_all()).map_err(|e|e.to_string())?;
 if let Err(e)=tmp.persist_noclobber(&path){if e.error.kind()!=std::io::ErrorKind::AlreadyExists{return Err(e.error.to_string());}}
 exact_read(&path,d)?;Ok(())
}
/// Never used by ordinary install or signed version selection; recovery only.
pub(crate) fn recover(base:&Path,history:&History,v:&str,d:&str)->Result<Vec<u8>,String>{
 if !history.authorises(v,d){return Err("Prior baseline is not authorised by signed application".into());}
 let dir=base.join("historical-bundled-v1");crate::plugin_stage::ordinary_dir(base)?;crate::plugin_stage::ordinary_dir(&dir)?;
 exact_read(&archive_path(&dir,v,d)?,d)
}
#[cfg(test)]
mod tests{
 use super::*;
 fn package(b:u8)->Vec<u8>{let mut bytes=b"PK\x03\x04".to_vec();bytes.extend([b;64]);bytes}
 #[test]fn append_exact_and_higher_app_history(){
  let base=tempfile::tempdir().unwrap();let old=package(1);let next=package(2);let d=digest(&old);let n=digest(&next);
  let h=History::parse(&format!("0.8.264\t{d}\n"),"0.8.264",&d).unwrap();
  preserve(base.path(),&h,"0.8.264",&d,&old).unwrap();preserve(base.path(),&h,"0.8.264",&d,&old).unwrap();
  let higher=History::parse(&format!("0.8.264\t{d}\n0.8.266\t{n}\n"),"0.8.266",&n).unwrap();
  assert_eq!(recover(base.path(),&higher,"0.8.264",&d).unwrap(),old);
  preserve(base.path(),&higher,"0.8.266",&n,&next).unwrap();
  assert_eq!(recover(base.path(),&higher,"0.8.264",&d).unwrap(),old);
  let missing=History::parse(&format!("0.8.266\t{n}\n"),"0.8.266",&n).unwrap();
  assert!(recover(base.path(),&missing,"0.8.264",&d).is_err());
  assert!(preserve(base.path(),&higher,"0.8.264",&d,&next).is_err());
  let path=archive_path(&base.path().join("historical-bundled-v1"),"0.8.264",&d).unwrap();fs::write(path,&next).unwrap();
  assert!(recover(base.path(),&higher,"0.8.264",&d).is_err());assert!(preserve(base.path(),&higher,"0.8.264",&d,&old).is_err());
 }
 #[test]fn rejects_duplicate_future_missing_current_and_wrong_digest(){
  let d=digest(&package(1));let n=digest(&package(2));
  assert!(History::parse(&format!("0.8.264\t{d}\n0.8.264\t{d}\n"),"0.8.264",&d).is_err());
  assert!(History::parse(&format!("0.8.265\t{n}\n0.8.264\t{d}\n"),"0.8.264",&d).is_err());
  assert!(History::parse("", "0.8.264",&d).is_err());assert!(History::parse(&format!("0.8.264\t{n}\n"),"0.8.264",&d).is_err());
 }
}
