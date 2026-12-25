#[cfg(windows)]
fn main(){if std::env::args_os().len()!=1{std::process::exit(79)}std::process::exit(dkds_paired_project_core::hosted_owner_product_fixture::run())}
#[cfg(not(windows))]
fn main(){std::process::exit(79)}
