//! Fixed packaged Windows owner and build-time seal inspection only.
//! Native owner attestation is mandatory before any account/project actor.
#[cfg(windows)]
fn main(){
    let args:Vec<_>=std::env::args_os().skip(1).collect();
    let success=match args.as_slice(){
        [arg] if arg.as_os_str()==std::ffi::OsStr::new("--verify-package-seal")=>{
            if let Some(receipt)=dkds_paired_project_core::verify_installed_electron_package_seal(){
                println!("{receipt}");true
            }else{false}
        }
        [arg] if arg.as_os_str()==std::ffi::OsStr::new("--dkds-paired-project-owner-v1")=>
            dkds_paired_project_core::run_installed_electron_owner(),
        _=>false,
    };
    // Dedicated helper exit even if bounded actor/reader/writer cleanup failed.
    std::process::exit(if success{0}else{1});
}
#[cfg(not(windows))]
fn main(){std::process::exit(1);}
