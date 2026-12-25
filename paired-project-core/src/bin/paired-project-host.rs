//! Public build-time seal inspection only. A distinct native owner command
//! is not enabled until typed local pairing/project authority is integrated.
#[cfg(windows)]
fn main(){
    let args:Vec<_>=std::env::args_os().skip(1).collect();
    if matches!(args.as_slice(),[arg] if arg.as_os_str()==std::ffi::OsStr::new("--verify-package-seal")){
        if let Some(receipt)=dkds_paired_project_core::verify_installed_electron_package_seal(){
            println!("{receipt}");return;
        }
    }
    std::process::exit(1);
}

#[cfg(not(windows))]
fn main(){std::process::exit(1);}
