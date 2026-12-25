//! Build-only resource adapter boundary. No runtime plugin may supply these files.
use sha2::{Digest,Sha256};
use std::{fs,path::{Path,PathBuf}};
use serde_json::Value;

const FILES:[(&str,usize);3]=[("mod.rs",128*1024),("recipe.json",64*1024),("installer.ps1",128*1024)];

fn regular(parent:&Path,name:&str,max:usize)->Vec<u8>{
    let path=parent.join(name);
    let info=fs::symlink_metadata(&path).expect("missing staged resource adapter file");
    assert!(info.is_file()&&!info.file_type().is_symlink()&&info.len()>0&&info.len()<=max as u64,
        "invalid resource adapter file");
    let expected=fs::canonicalize(parent).expect("canonical resource adapter parent").join(name);
    assert_eq!(fs::canonicalize(&path).expect("canonical resource adapter file"),expected,"linked resource adapter file");
    let raw=fs::read(&path).expect("read staged adapter file");
    assert_eq!(raw.len() as u64,info.len(),"resource adapter file changed during read");
    raw
}
fn json(parent:&Path,name:&str,max:usize)->Value{
    serde_json::from_slice(&regular(parent,name,max)).expect("invalid build resource adapter metadata")
}
fn exists(path:&Path)->bool {
    match fs::symlink_metadata(path) {Ok(_)=>true,Err(e) if e.kind()==std::io::ErrorKind::NotFound=>false,
        Err(e)=>panic!("cannot inspect resource adapter path: {e}")}
}

pub fn prepare(){
    println!("cargo:rustc-check-cfg=cfg(product_resource_adapter)");
    let native=PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("native source"));
    let root=native.parent().expect("staged product");
    let marker=native.join("product-resource-adapter.json");
    let folder=native.join("src/product_resource_adapter");
    for path in [&marker,&folder,&root.join("package.json"),&native.join("tauri.conf.json"),&root.join("dist/tauri-builtin-plugin-ids.txt")]{
        println!("cargo:rerun-if-changed={}",path.display());
    }
    let pkg=json(root,"package.json",1024*1024);
    if pkg.get("productResourceAdapterRequired").is_none(){
        assert!(!exists(&marker)&&!exists(&folder),"unexpected resource adapter in unconfigured host");
        return;
    }
    assert_eq!(pkg["productResourceAdapterRequired"],true,"invalid resource adapter build requirement");
    let stage=json(&native,"product-resource-adapter.json",16*1024);
    let native_config=json(&native,"tauri.conf.json",1024*1024);
    let package=stage["packageName"].as_str().expect("adapter package identity");
    let app_name=stage["appName"].as_str().expect("adapter app identity");
    let app_id=pkg["build"]["appId"].as_str().expect("staged app identity");
    let plugin=stage["pluginId"].as_str().expect("adapter bundled owner identity");
    let native_id=stage["nativeIdentifier"].as_str().expect("adapter native identity");
    assert!(stage.as_object().is_some_and(|v|v.len()==6)&&stage["schema"]==1&&
        package!="dk-data-studio"&&pkg["name"]==package&&pkg["productName"]==app_name&&
        pkg["sdkExportIdentity"]["appName"]==app_name&&
        native_id==format!("{app_id}.tauripreview")&&native_config["identifier"]==native_id,
        "resource adapter must belong to the exact branded build");
    assert!(!plugin.is_empty()&&plugin.len()<=96&&plugin.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||b"._-".contains(&b)),
        "invalid resource adapter owner");
    let ids=fs::read_to_string(root.join("dist/tauri-builtin-plugin-ids.txt")).expect("staged bundled owner registry");
    assert!(ids.lines().any(|id|id==plugin),"resource adapter owner not bundled");
    let canonical_parent=fs::canonicalize(native.join("src")).expect("canonical native source");
    let info=fs::symlink_metadata(&folder).expect("missing product adapter directory");
    assert!(info.is_dir()&&!info.file_type().is_symlink()&&
        fs::canonicalize(&folder).expect("canonical product adapter directory")==canonical_parent.join("product_resource_adapter"),
        "linked product adapter source");
    assert_eq!(fs::read_dir(&folder).expect("adapter inventory").count(),FILES.len(),"unexpected adapter source inventory");
    let files=stage["files"].as_object().expect("adapter file seals");
    assert_eq!(files.len(),FILES.len(),"invalid adapter file seal inventory");
    for (name,max) in FILES{
        println!("cargo:rerun-if-changed={}",folder.join(name).display());
        let raw=regular(&folder,name,max);
        let entry=files.get(name).expect("missing adapter source seal");
        assert!(entry.as_object().is_some_and(|v|v.len()==2)&&
            entry["bytes"].as_u64()==Some(raw.len() as u64)&&entry["sha256"]==format!("{:x}",Sha256::digest(&raw)),
            "resource adapter source digest mismatch");
    }
    println!("cargo:rustc-cfg=product_resource_adapter");
}
