//! Hosted-only independent SMB picker prototype. No production feature enables
//! this executable. It is not a packaged/signed Electron helper.
#[cfg(windows)] #[path="smb_files.rs"] mod smb_files;
#[cfg(windows)] #[path="smb_selection.rs"] mod smb_selection;
#[cfg(windows)] #[path="smb_picker_native_dialog.rs"] mod smb_picker_native_dialog;
#[cfg(windows)] #[path="smb_picker_proof_owner.rs"] mod smb_picker_proof_owner;
#[cfg(windows)] #[path="smb_picker_proof_protocol.rs"] mod smb_picker_proof_protocol;
#[cfg(windows)] #[path="smb_picker_proof_parent.rs"] mod smb_picker_proof_parent;
#[cfg(windows)]
fn main(){
    let hosted=std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
        &&std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")
        &&std::env::var("DKDS_SMB_PICKER_PROOF").as_deref()==Ok("1");
    let args=std::env::args_os().skip(1).collect::<Vec<_>>();
    let success=hosted&&match args.as_slice(){
        [arg] if arg=="--dkds-smb-picker-proof-parent-v1"=>smb_picker_proof_parent::parent(),
        [arg] if arg=="--dkds-smb-picker-proof-helper-v1"=>smb_picker_proof_protocol::helper(),
        _=>false,
    };
    std::process::exit(if success{0}else{1});
}
#[cfg(not(windows))]
fn main(){std::process::exit(1);}
