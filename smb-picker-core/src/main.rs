//! Production independent fixed Windows SMB picker, not the paired project
//! helper. Its only runtime entry point is the exact sealed parent owner.
#[cfg(windows)] #[path="../../src-tauri/src/smb_files.rs"] mod smb_files;
#[cfg(windows)] #[path="../../src-tauri/src/smb_selection.rs"] mod smb_selection;
#[cfg(windows)] mod native_dialog;
#[cfg(windows)] mod package_family;
#[cfg(windows)] mod package_owner;
#[cfg(windows)] mod owner;
#[cfg(windows)] mod wire;

#[cfg(windows)]
fn main(){
    let args=std::env::args_os().skip(1).collect::<Vec<_>>();
    let success=match args.as_slice(){
        [arg] if arg.as_os_str()==std::ffi::OsStr::new("--verify-package-seal")=>{
            if let Some(receipt)=package_owner::verified_installed_seal(){println!("{receipt}");true}else{false}
        }
        [arg] if arg.as_os_str()==std::ffi::OsStr::new("--dkds-smb-picker-owner-v1")=>wire::helper(),
        _=>false,
    };
    // Only retire our own helper. No external process, data, session or
    // instrument writes are available to this fixed binary.
    std::process::exit(if success{0}else{1});
}
#[cfg(not(windows))]
fn main(){std::process::exit(1);}
