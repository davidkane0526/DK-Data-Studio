//! Exact disposable hosted process proof entry. Not an application launcher.
#[cfg(windows)]
fn main(){std::process::exit(if dkds_paired_project_core::hosted_electron_owner_proof_entry(){0}else{1});}
#[cfg(not(windows))]
fn main(){std::process::exit(1);}
