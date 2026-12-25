//! Exact hosted-only product-dispatch witness. Not a product feature or
//! launcher; disposable loopback and temporary synthetic account only.
#[cfg(windows)]
fn root()->Option<std::path::PathBuf>{
    use std::{fs,path::Path};
    if std::env::var("GITHUB_ACTIONS").as_deref()!=Ok("true")||std::env::var("RUNNER_ENVIRONMENT").as_deref()!=Ok("github-hosted"){return None}
    let temp=fs::canonicalize(std::env::var_os("RUNNER_TEMP")?).ok()?;
    let root=fs::canonicalize(std::env::var_os("DKDS_HOSTED_PRODUCT_ROOT")?).ok()?;
    let name=root.file_name()?.to_str()?;let prefix="dkds-native-product-proof-";
    if root.parent()!=Some(temp.as_path())||!name.starts_with(prefix)||name.len()!=prefix.len()+32||!name[prefix.len()..].bytes().all(|b|b.is_ascii_hexdigit()){return None}
    let exe=fs::canonicalize(std::env::current_exe().ok()?).ok()?;
    let native=exe.parent()?;let resources=native.parent()?;let install=resources.parent()?;
    if install.parent()!=Some(root.as_path())||!matches!(install.file_name()?.to_str()?,"server"|"client")||
       resources.file_name()?.to_str()?!="resources"||native.file_name()?.to_str()?!="dkds-native"||exe.file_name()?.to_str()?!="dkds-paired-project-host.exe"{return None}
    Some(root)
}
#[cfg(windows)]
pub(crate) fn loopback(index:u32,address:&str)->bool{index==0&&address=="127.0.0.1"&&root().is_some()}
#[cfg(windows)]
pub fn run()->i32{
    let Some(root)=root() else{return 80};
    let exe=std::fs::canonicalize(std::env::current_exe().unwrap()).unwrap();
    let role=exe.parent().unwrap().parent().unwrap().parent().unwrap().file_name().unwrap().to_str().unwrap();
    let base=root.join(format!("{role}-account"));
    if !base.is_dir()||std::fs::canonicalize(&base).ok().as_deref()!=Some(base.as_path()){return 81}
    let Some((control,writer))=crate::electron_owner_handshake::establish() else{return 82};
    let Ok(account)=crate::mcp_peer_challenge::local_account::LocalAccount::hosted_fixture(&base) else{return 83};
    let Ok(runtime)=tokio::runtime::Builder::new_current_thread().enable_all().build() else{return 84};
    if runtime.block_on(crate::electron_owner_coordinator::run(control,writer,account)){0}else{85}
}
