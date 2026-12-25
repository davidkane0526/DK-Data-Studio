use sha2::{Digest, Sha256};
use std::{env, fs, path::PathBuf};
#[path = "product-resource-adapter-build.rs"]
mod product_resource_adapter_build;

fn prepare_embedded_sdk() {
    let root = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("..");
    let archive = root.join("src/generated/dkds-sdk-export.zip");
    let seal = root.join("dist/tauri-sdk-export.sha256");
    for path in [&archive, &seal] {
        println!("cargo:rerun-if-changed={}", path.display());
    }
    let max_bytes = 16 * 1024 * 1024;
    let size = fs::metadata(&archive).expect("stage the DKDS SDK ZIP before building Tauri").len();
    assert!((30..=max_bytes).contains(&size), "invalid SDK ZIP size");
    let bytes = fs::read(&archive).expect("read the generated DKDS SDK ZIP");
    let expected = fs::read_to_string(&seal).expect("run prepare-tauri-desktop.cjs to seal the SDK ZIP");
    assert!(
        bytes.starts_with(b"PK\x03\x04") && format!("{:x}", Sha256::digest(&bytes)) == expected.trim(),
        "DKDS SDK ZIP differs from the staged archive; rerun prepare-tauri-desktop.cjs"
    );
    // Compile the verified bytes, never re-open a renderer or installed path.
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    fs::write(out.join("dkds-sdk-export.zip"), bytes).expect("embed the verified SDK ZIP");
}

fn prepare_builtin_windows() {
    let root = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("..");
    let catalog = root.join("dist/tauri-builtin-windows.json");
    println!("cargo:rerun-if-changed={}", catalog.display());
    let size = fs::metadata(&catalog).expect("stage the DKDS built-in TOP window catalog").len();
    assert!((3..=4 * 1024 * 1024).contains(&size), "invalid TOP catalog size");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("tauri-builtin-windows.json");
    fs::copy(catalog, out).expect("embed the built-in TOP catalog");
    let deps = root.join("dist/tauri-top-dependencies.json");
    println!("cargo:rerun-if-changed={}", deps.display());
    fs::copy(&deps,env::var_os("OUT_DIR").map(PathBuf::from).unwrap().join("tauri-top-dependencies.json"))
        .expect("embed TOP dependency policy");
    let plugin_ids = root.join("dist/tauri-builtin-plugin-ids.txt");
    println!("cargo:rerun-if-changed={}", plugin_ids.display());
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("tauri-builtin-plugin-ids.txt");
    fs::copy(plugin_ids, out).expect("embed the bundled plugin ID registry");
}

fn prepare_builtin_plugin_exports() {
    let dist = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("../dist");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let archive = dist.join("tauri-builtin-plugin-export.bin");
    let catalog = dist.join("tauri-builtin-plugin-export.tsv");
    let registry = dist.join("tauri-builtin-plugin-ids.txt");
    let dkts = dist.join("tauri-dkts-plugin-version.txt");
    println!("cargo:rerun-if-changed={}",dkts.display());
    let version=fs::read_to_string(dkts).expect("stage the exact DKTS plugin identity");
    assert!(version.len()<=54 && version.bytes().all(|b| b.is_ascii_digit()||b==b'.'||b==b'\n'),"invalid DKTS plugin version seal");
    fs::write(out.join("tauri-dkts-plugin-version.txt"),&version).expect("embed the bundled DKTS plugin floor");
    for path in [&archive,&catalog,&registry] {
        println!("cargo:rerun-if-changed={}",path.display());
    }
    let size = fs::metadata(&archive).expect("stage the bundled plugin exports").len();
    assert!((30..=64*1024*1024).contains(&size),"invalid bundled plugin export size");
    let bytes=fs::read(&archive).expect("read bundled plugin exports");
    let known=fs::read_to_string(registry).expect("read bundled plugin IDs");
    let known=known.lines().collect::<std::collections::BTreeSet<_>>();
    let mut seen=std::collections::BTreeSet::new();
    let mut offset=0_usize;
    let mut entries=String::from("&[\n");
    let mut dkts_digest=None;
    for row in fs::read_to_string(catalog).expect("read bundled plugin export index").lines() {
        let fields=row.split('\t').collect::<Vec<_>>();
        assert_eq!(fields.len(),3,"malformed bundled plugin export index");
        let id=fields[0];
        let lower=id.to_ascii_lowercase();
        assert!(known.contains(lower.as_str())&&seen.insert(lower)
            &&id.bytes().all(|b| b.is_ascii_alphanumeric()||b"._-".contains(&b)),"unknown bundled plugin export ID");
        let length=fields[1].parse::<usize>().expect("invalid bundled plugin export size");
        assert!((30..=10*1024*1024).contains(&length),"invalid bundled plugin export range");
        let end=offset+length;
        let package=bytes.get(offset..end).expect("missing bundled plugin export bytes");
        assert!(package.starts_with(b"PK\x03\x04")&&format!("{:x}",Sha256::digest(package))==fields[2],
            "bundled plugin export SHA mismatch");
        if id=="com.dkts.keithley-4200" { dkts_digest=Some(fields[2].to_owned()); }
        entries.push_str(&format!("    ({id:?}, {offset}, {end}),\n"));
        offset=end;
    }
    assert!(offset==bytes.len()&&seen.len()==known.len(),"bundled plugin export inventory mismatch");
    prepare_baseline_history(&out,&version,dkts_digest.as_deref());
    entries.push_str("]\n");
    fs::write(out.join("tauri-builtin-plugin-export.rs"),entries).expect("write bundled plugin export index");
    fs::write(out.join("tauri-builtin-plugin-export.bin"),bytes).expect("embed bundled plugin exports");
}


// Current digest comes from the final canonical bundled export inventory, after
// DKTS branding has independently checked publisher ZIP byte equality. History
// must originate in release-tracked DKTS source, then be embedded in this image.
fn prepare_baseline_history(out:&std::path::Path,seal:&str,current_digest:Option<&str>){
    let target=out.join("dkts-bundled-baseline-history.tsv");
    let Some(current_digest)=current_digest else { fs::write(target,"").expect("write absent DKTS baseline history");return; };
    let current=seal.lines().next().expect("DKTS baseline version missing");
    let history=PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("dkts-official-baseline-history.json");
    println!("cargo:rerun-if-changed={}",history.display());
    if env::var_os("CARGO_FEATURE_OFFICIAL_HOT_MAIN").is_none(){
        fs::write(target,format!("{current}\t{current_digest}\n")).expect("seal current bundled baseline");return;
    }
    let raw=fs::read(&history).expect("official hot DKTS build needs release-tracked baseline-history.json");
    assert!(raw.len()<=32*1024,"DKTS historical seal oversized");
    let rows:Vec<serde_json::Value>=serde_json::from_slice(&raw).expect("DKTS historical baseline array");
    assert!(rows.len()<=128,"DKTS historical seal oversized");
    let parse=|s:&str|{
        let parts:Vec<u32>=s.split('.').map(|n|{assert!(!n.is_empty()&&(n=="0"||!n.starts_with('0'))&&n.len()<=8,"invalid historical baseline");n.parse::<u32>().expect("invalid historical version")}).collect();
        assert_eq!(parts.len(),3,"invalid historical version");parts
    };
    let floor=parse(current);let mut versions=std::collections::BTreeSet::new();let mut digests=std::collections::BTreeSet::new();let mut text=String::new();let mut found=false;
    for row in rows{
        assert_eq!(row.as_object().expect("historical baseline object").len(),2,"unexpected history fields");
        let v=row["version"].as_str().expect("historical baseline version");let d=row["sha256"].as_str().expect("historical baseline digest");
        assert!(parse(v)<=floor&&versions.insert(v.to_owned())&&digests.insert(d.to_owned())&&d.len()==64&&d.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)),"ambiguous historical baseline");
        if v==current{assert_eq!(d,current_digest,"release history current digest differs from actual canonical bundle");found=true;}
        text.push_str(&format!("{v}\t{d}\n"));
    }
    assert!(found,"release history missing exact current canonical archive");
    fs::write(target,text).expect("seal authenticated bundled historical baselines");
}

// Bind UI patch compatibility to the exact product/Core and inline icons
// staged into this executable, not data from a renderer or downloaded bundle.
fn prepare_ui_hot_metadata() {
    if env::var_os("CARGO_FEATURE_PREVIEW_UPDATER").is_none() {
        return;
    }
    let root = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("..");
    let package = root.join("package.json");
    println!("cargo:rerun-if-changed={}", package.display());
    let pkg: serde_json::Value = serde_json::from_slice(&fs::read(package).expect("read package metadata"))
        .expect("valid staged package metadata");
    let (identity, core, plugin) = match pkg["name"].as_str() {
        Some("dk-data-studio") => ("com.dk.datastudio.tauripreview", pkg["version"].as_str(), None),
        Some("dk-test-studio-host") if pkg["sdkExportIdentity"]["appName"].as_str()==Some("DK Test Studio") => ("studio.dk.test.tauripreview", pkg["sdkExportIdentity"]["coreVersion"].as_str(),
            Some("src/plugins/dkts-4200a/ui-shell.css")),
        _ => panic!("Unexpected staged Tauri product"),
    };
    let core = core.expect("installed Core version");
    assert!(core.len()<=32 && core.split('.').count()==3 && core.split('.').all(|x| !x.is_empty() &&
        x.bytes().all(|b|b.is_ascii_digit()) && (x=="0"||!x.starts_with('0'))), "invalid staged Core version");
    let files = ["src/styles/structure/connectivity-panels.css",
        "src/styles/platform/native-client-shell.css", "src/styles/theme/component-appearance.css"];
    let mut icons=std::collections::BTreeSet::new();
    for name in files.into_iter().chain(plugin) {
        let asset=root.join("dist/tauri-web").join(name);
        println!("cargo:rerun-if-changed={}",asset.display());
        let css=fs::read_to_string(asset).expect("read exact bundled CSS asset");
        assert!(!css.is_empty()&&css.len()<=150_000,"invalid bundled CSS asset size");
        for (offset,_) in css.match_indices("url(\"data:image/svg+xml,") {
            let tail=&css[offset+4..];
            let end=tail.find("\")").expect("bounded bundled inline SVG");
            let literal=&tail[..=end];
            assert!(literal.len()<=8192 && !literal.bytes().any(|b|b==b'\\'||b.is_ascii_control()),"invalid bundled inline SVG literal");
            icons.insert(literal.to_owned());
        }
    }
    assert!(icons.len()<=64,"unexpected bundled icon count");
    let generated=format!("const BUNDLED_IDENTITY: &str = {identity:?};\nconst BUNDLED_CORE: &str = {core:?};\nconst BUNDLED_ICONS: &[&str] = &{icons:?};\n",icons=icons.into_iter().collect::<Vec<_>>());
    let out=PathBuf::from(env::var_os("OUT_DIR").unwrap());
    fs::write(out.join("ui_hot_installed.rs"),generated).expect("embed immutable UI patch metadata");
    fs::write(out.join("signed_pulse_core.txt"),core).expect("embed signed Pulse Core floor");
}

fn main() {
    prepare_ui_hot_metadata();
    prepare_embedded_sdk();
    prepare_builtin_windows();
    prepare_builtin_plugin_exports();
    product_resource_adapter_build::prepare();
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "confirm_dialog",
                "appearance_get", "appearance_set",
                "runtime_native_memory", "interface_layout_request", "interface_layout_next", "interface_layout_ack",
                "official_dkts_plugin", "official_main_hot_rpc",
                "lan_web_service", "preview_update_status", "preview_update_download", "preview_update_request_install", "ui_hot_status", "ui_hot_check", "ui_hot_css", "diagnostics_save_report", "diagnostics_open_folder", "mcp_bind", "mcp_next", "mcp_status", "mcp_start", "mcp_stop", "mcp_claim", "mcp_respond", "mcp_fixture_probe", "paired_peer", "paired_project",
                "agent_secret_status", "agent_secret_save", "agent_request", "agent_cancel",
                "smb_pick_folder", "smb_list_folder", "smb_read_files",
                "capture_pick_directory", "capture_screenshot", "capture_recording_frame", "capture_recording_session",
                "capture_native_recording_support", "capture_native_recording_choose", "capture_native_recording_control",
                "project_open", "project_save", "project_close_response", "main_window_chrome", "export_save", "sdk_export", "clipboard_write_text", "data_pick_files", "data_pick_folder", "data_folder_page", "data_folder_read_open", "data_release_folder", "data_pick_pdf_reference", "data_read_open",
                "data_read_chunk", "data_read_close", "data_release_pick", "activity_window_catalog", "activity_window_open", "activity_hot_main_scope", "activity_hot_current", "activity_hot_request", "activity_hot_result", "activity_hot_take", "activity_hot_reply", "activity_hot_candidate_stage", "activity_hot_candidate_ready", "activity_hot_candidate_probe", "activity_hot_candidate_take", "activity_hot_candidate_status", "activity_signed_bundled_main_package", "activity_signed_bundled_main_ack", "activity_signed_bundled_startup", "activity_hot_candidate_commit", "activity_hot_candidate_reply", "activity_hot_candidate_discard", "activity_hot_candidate_publish", "activity_hot_retire_original", "activity_hot_close_transient", "activity_hot_registry_event",
                "activity_window_bootstrap", "activity_window_ready", "activity_window_failed",
                "activity_controls_inspect", "activity_controls_take", "activity_controls_reply",
                "activity_presentation_enable", "activity_presentation_disable", "activity_presentation_take", "activity_presentation_reply",
                "activity_window_control", "activity_window_submit_snapshot", "activity_window_submit_checkpoint", "activity_window_checkpoint_result", "activity_window_ack_checkpoint", "activity_window_request_owner_import", "activity_window_owner_import_result", "activity_window_ack_owner_import",
                "activity_window_push_owner_artifact", "activity_window_pull_owner_artifact",
                "activity_window_take_snapshot", "activity_window_ack_snapshot", "plugin_authoring_preflight", "plugin_authoring_select_source", "plugin_authoring_select_roots", "plugin_js_draft_stage", "plugin_js_draft_export", "plugin_authoring_build", "plugin_authoring_export", "plugin_authoring_install", "top_fixture_report", "main_hot_fixture_rpc", "main_hot_product_rpc", "device_fixture", "tcp_open", "tcp_exchange", "tcp_close", "plugin_zip_stage", "plugin_zip_install", "plugin_zip_list", "plugin_hot_scope", "plugin_hot_begin", "plugin_hot_finish", "plugin_resource_status", "plugin_zip_uninstall", "plugin_zip_open_folder", "plugin_zip_export", "plugin_algorithm_manifest_catalog",
            ]),
        ),
    )
    .expect("validate DKDS Tauri project permissions");
}
