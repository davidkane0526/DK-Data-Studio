use std::{fs,path::PathBuf};
fn main(){
 let p=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../src-tauri/src/ui_hot_payload.rs");
 println!("cargo:rerun-if-changed={}",p.display());
 let mut n=0;
 let kept=fs::read_to_string(p).unwrap().lines().filter(|line|{
  let skip=line.starts_with("//!") || *line=="#[path = \"ui_hot_service.rs\"]" || *line=="pub mod ui_hot_service;";
  n+=usize::from(*line=="pub mod ui_hot_service;");
  !skip
 }).collect::<Vec<_>>().join("\n");
 assert_eq!(n,1,"native validator module wrapper changed");
 let gate=r#"
 pub fn check_unsigned_for_publisher(installed: &Installed<'_>, bytes: &[u8]) -> Result<Verified,&'static str> {
   if bytes.is_empty() || bytes.len() > 2*1024*1024 { return Err("invalid unsigned envelope size"); }
   validate_signed(installed, bytes)
 }"#;
 fs::write(PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("validator.rs"),kept+gate).unwrap();
}
