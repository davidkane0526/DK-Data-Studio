//! Hosted-only synthetic package parent. This binary is never shipped or signed.
//! The separately built production SMB helper has the exact embedded package
//! seal; the fixture's own executable + synthetic app archive are the held witness.
#[cfg(windows)] #[path="../../src-tauri/src/smb_files.rs"] mod smb_files;
#[cfg(windows)] #[path="../../src-tauri/src/smb_selection.rs"] mod smb_selection;
#[cfg(windows)] mod native_dialog;
#[cfg(windows)] mod package_family;
#[cfg(windows)] mod package_owner;
#[cfg(windows)] mod owner;
#[cfg(windows)] mod wire;

#[cfg(windows)] mod fixture_parent;
#[cfg(windows)]
fn main(){
    let hosted=std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
        &&std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")
        &&std::env::var("DKDS_SMB_PICKER_PROOF").as_deref()==Ok("1");
    let args=std::env::args_os().skip(1).collect::<Vec<_>>();
    let success=hosted&&matches!(args.as_slice(),[arg] if arg.as_os_str()==std::ffi::OsStr::new("--dkds-smb-picker-proof-parent-v1"))&&fixture_parent::parent();
    std::process::exit(if success{0}else{1});
}
#[cfg(not(windows))]
fn main(){std::process::exit(1);}
