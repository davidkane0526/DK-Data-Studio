#![cfg_attr(all(not(debug_assertions), not(any(feature = "top-ci",feature = "dkts-shadow-ci"))), windows_subsystem = "windows")]

mod agent_ipc;
mod plugin_authoring_source;
mod plugin_authoring_ipc;
mod js_authoring_draft;
#[cfg(any(test, feature = "top-ci"))]
mod agent_fixture;
mod agent_secret;
mod agent_stream;
mod agent_transport;
mod mcp_config;
mod mcp_host;
#[cfg(any(test,all(windows,feature="paired-peer")))]
mod mcp_peer_challenge;
mod mcp_peer_ipc;
#[cfg(all(windows,feature="top-ci",feature="paired-run-renderer-candidate"))]
mod mcp_peer_run_renderer_fixture;
#[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
mod mcp_peer_run_product;
mod lan_web;
mod lan_project_companion;
#[cfg(all(feature = "companion-loopback", any(windows, test)))]
mod lan_project_companion_transport;
#[cfg(all(windows, feature = "top-ci"))]
mod lan_main_mount_proof;
#[cfg(all(windows, feature = "top-ci"))]
mod top_observation_focus_proof;
mod lan_project_owner;
mod lan_project_snapshot;
mod lan_committed_mirror;
#[cfg(any(windows, test))]
mod lan_project_transport;
#[cfg(windows)]
mod lan_project_native;
mod lan_web_ipc;
#[cfg(any(windows,test))]
mod lan_project_tailnet;
mod mcp_http;
mod mcp_ipc;
mod clipboard;
mod confirm;
mod screenshot_file;
mod screenshot_ipc;
mod smb_files;
mod smb_files_ipc;
mod close_guard;
mod close_ipc;
mod preview_update;
mod ui_hot_ipc;
#[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
mod ui_hot_payload;
#[cfg(any(test, all(windows, target_arch = "x86_64", feature = "preview-updater")))]
mod preview_update_payload;
mod main_window_chrome;
mod appearance_ipc;
mod interface_layout_ipc;
mod runtime_native_memory;
mod startup_trace;
#[cfg(windows)]
mod initial_geometry;
mod data_read;
mod data_read_ipc;
mod project;
#[cfg(feature = "top-ci")]
mod project_compat_fixture;
mod export;
mod sdk_export;
mod window_catalog;
#[cfg(any(windows,test))]
mod activity_focus;
mod activity_observation;
mod activity_presentation_action;
#[cfg(any(windows,test))]
mod activity_standard_owner;
mod activity_observation_registry;
mod activity_session;
mod activity_hot_owner;
mod activity_hot_candidate;
#[cfg(any(test, feature = "top-ci", all(windows,target_arch="x86_64",feature="preview-updater")))]
mod main_hot_transaction;
#[cfg(any(test, all(windows,target_arch="x86_64",feature="preview-updater")))]
mod main_hot_callbacks;
#[cfg(any(test,all(windows,target_arch="x86_64",feature="preview-updater")))]
mod main_hot_native_documents;
#[cfg(any(test,all(windows,target_arch="x86_64",feature="preview-updater")))]
mod main_hot_live_owner;
#[cfg(any(test,all(windows,target_arch="x86_64",feature="preview-updater")))]
mod main_hot_connected_admission;
#[cfg(any(test,feature="top-ci",all(windows,target_arch="x86_64",feature="preview-updater")))]
mod tcp_existing_hot_receipts;
#[cfg(any(test,feature="top-ci",all(windows,target_arch="x86_64",feature="preview-updater")))]
mod tcp_hot_wire;
#[cfg(any(test,all(windows,target_arch="x86_64",feature="preview-updater")))]
mod main_hot_status;
#[cfg(all(windows,target_arch="x86_64",feature="official-hot-main"))]
mod main_hot_official_scope;
#[cfg(all(windows,target_arch="x86_64",feature="official-hot-main"))]
mod official_dkts_baseline_history;
#[cfg(all(windows,target_arch="x86_64",feature="official-hot-main-proof"))]
mod main_hot_product_e2e;
#[cfg(all(windows,target_arch="x86_64",feature="official-hot-main"))]
mod main_hot_official_host;
mod main_hot_product_fixture;
mod main_hot_fixture;
mod activity_windows;
mod signed_bundled_main_factory;
mod external_activity;
mod device_fixture;
#[cfg(any(test,feature="top-ci"))]
mod device_transport;
#[cfg(test)]
mod kxci_identity;
mod tcp_routes;
mod tcp_runtime;
#[cfg(any(test, feature = "top-ci"))]
mod tcp_hot_adoption;
#[cfg(any(test, feature = "top-ci"))]
mod tcp_hot_receipt;
#[cfg(any(test,feature="top-ci",all(windows,target_arch="x86_64",feature="preview-updater")))]
mod connectivity_hot_idle;
mod tcp_ipc;
mod plugin_stage;
mod plugin_stage_ipc;
mod plugin_zip;
mod plugin_install;
mod plugin_hot_ipc;
mod plugin_resource;
mod plugin_export;
mod official_dkts_plugin;
#[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
mod signed_bundled_tool;
mod algorithm_catalog;
mod diagnostics;
#[cfg(windows)]
mod windows_folder;
mod plugin_revision;

use base64::{engine::general_purpose::STANDARD, Engine};
use data_read::DataReads;
use data_read_ipc::DataPickerBusy;
use project::Projects;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize)]
struct ProjectBytes {
    path: String,
    base64: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveRequest {
    mode: String,
    path: Option<PathBuf>,
    default_name: String,
    content: String,
}

#[tauri::command]
async fn official_main_hot_rpc(app:AppHandle,window:WebviewWindow,operation:String,request:serde_json::Value)->Result<serde_json::Value,String>{
    #[cfg(all(windows,target_arch="x86_64",feature="official-hot-main"))]
    return main_hot_official_host::rpc(app,window,operation,request).await;
    #[cfg(not(all(windows,target_arch="x86_64",feature="official-hot-main")))]
    {let _=(app,window,operation,request);Err("Official native hot update disabled".into())}
}
fn local_main(window: &WebviewWindow) -> Result<(), String> {
    // Once the previously attested renderer has approved final quit, no
    // delayed main IPC can restart native work during resource retirement.
    if window.state::<close_ipc::PendingWindowClose>().quit_authorized(){
        return Err("Application quit has already been approved.".into());
    }
    let url = window.url().map_err(|e| e.to_string())?;
    let local = matches!((url.scheme(), url.host_str()), ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost")));
    if window.label() != "main" || !local || url.path() != "/src/index.html" {
        return Err("Project access is limited to the bundled main window.".into());
    }
    #[cfg(all(windows,target_arch="x86_64",feature="official-hot-main"))]
    if main_hot_official_host::rights_denied(window.app_handle(),window){return Err("Main hot staged or preview owner has no native data/device rights".into());}
    #[cfg(all(windows,feature="top-ci"))]
    if main_hot_fixture::rights_denied(window.app_handle(),window){return Err("Main hot staged or preview owner has no native data/device rights".into());}
    #[cfg(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater"))]
    if main_hot_product_fixture::rights_denied(window.app_handle(),window){return Err("Main hot staged or preview owner has no native data/device rights".into());}
    Ok(())
}

// Only the isolated test executable can choose this single disposable file.
#[cfg(feature = "dkts-shadow-ci")]
fn dkts_shadow_project_path(app: &AppHandle, window: &WebviewWindow) -> Result<Option<PathBuf>, String> {
    if app.config().identifier != "studio.dk.test.tauripreview"
        || !window.title().is_ok_and(|title| title == "DK Test Studio (Tauri preview)") {
        return Ok(None);
    }
    let root = std::env::var_os("DKTS_SHADOW_PROJECT_DIR")
        .map(PathBuf::from).ok_or("Missing disposable DKTS shadow project directory.")?;
    if !root.is_absolute() || !root.is_dir() {
        return Err("DKTS shadow project directory must be absolute and pre-created.".into());
    }
    Ok(Some(root.join("dkts-offline-replay.dkds.json")))
}

#[tauri::command]
async fn project_open(app: AppHandle, window: WebviewWindow, files: State<'_, Projects>) -> Result<Option<ProjectBytes>, String> {
    local_main(&window)?;
    #[cfg(feature = "top-ci")]
    if project_compat_fixture::enabled() {
        let picked = app.state::<project_compat_fixture::CompatPicker>().open()?;
        let (path, bytes) = files.open(&picked)?;
        return Ok(Some(ProjectBytes { path: path.to_string_lossy().into(), base64: STANDARD.encode(bytes) }));
    }
    #[cfg(feature = "dkts-shadow-ci")]
    if let Some(picked) = dkts_shadow_project_path(&app, &window)? {
        let (path, bytes) = files.open(&picked)?;
        return Ok(Some(ProjectBytes { path: path.to_string_lossy().into(), base64: STANDARD.encode(bytes) }));
    }
    let picked = app.dialog().file().set_parent(&window).add_filter("DK Data Studio project", &["json"]).blocking_pick_file();
    let Some(picked) = picked else { return Ok(None); };
    let (path, bytes) = files.open(&picked.into_path().map_err(|e| e.to_string())?)?;
    Ok(Some(ProjectBytes { path: path.to_string_lossy().into(), base64: STANDARD.encode(bytes) }))
}

#[tauri::command]
async fn project_save(app: AppHandle, window: WebviewWindow, files: State<'_, Projects>, request: SaveRequest) -> Result<Option<String>, String> {
    local_main(&window)?;
    if !matches!(request.mode.as_str(), "current" | "saveAs") {
        return Err("Unknown project save mode.".into());
    }
    let direct = request.mode == "current" && request.path.is_some();
    let path = if let Some(path) = request.path.filter(|_| direct) {
        path
    } else {
        let safe = request.default_name.chars().map(|c| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { '_' } else { c }).take(128).collect::<String>();
        #[cfg(feature = "top-ci")]
        let fixture_path = project_compat_fixture::enabled().then(project_compat_fixture::CompatPicker::save).transpose()?;
        #[cfg(not(feature = "top-ci"))]
        let fixture_path: Option<PathBuf> = None;
        #[cfg(feature = "dkts-shadow-ci")]
        let fixture_path = match fixture_path {
            Some(path) => Some(path),
            None => dkts_shadow_project_path(&app, &window)?,
        };
        if let Some(path) = fixture_path { path } else {
            let Some(picked) = app.dialog().file().set_parent(&window).set_file_name(safe).add_filter("DK Data Studio project", &["json"]).blocking_save_file() else { return Ok(None); };
            picked.into_path().map_err(|e| e.to_string())?
        }
    };
    let recovery = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("project-recovery");
    let saved = files.save(&path, direct, request.content.as_bytes(), &recovery)?;
    Ok(Some(saved.to_string_lossy().into()))
}

// This command is inert in any distributable build.
#[tauri::command]
async fn paired_run_renderer_fixture(app:AppHandle,window:WebviewWindow,request:serde_json::Value)->Result<serde_json::Value,String>{
    #[cfg(all(windows,feature="top-ci",feature="paired-run-renderer-candidate"))]
    {let request=serde_json::from_value(request).map_err(|_|"Invalid synthetic renderer request")?;
     return mcp_peer_run_renderer_fixture::command(app,window,request).await;}
    #[cfg(not(all(windows,feature="top-ci",feature="paired-run-renderer-candidate")))]
    {let _=(app,window,request);Err("Synthetic renderer fixture unavailable".into())}
}

// Main-only fixed private mailbox; ordinary distributable feature-off inert.
#[tauri::command]
async fn paired_routine_mailbox(app:AppHandle,window:WebviewWindow,request:serde_json::Value)->Result<serde_json::Value,String>{
    #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
    {let request=serde_json::from_value(request).map_err(|_|"Invalid selected routine request")?;
     return mcp_peer_run_product::command(app,window,request).await;}
    #[cfg(not(all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))]
    {let _=(app,window,request);Err("Selected routine unavailable".into())}
}

// Dedicated one-shot local archive verifier; no general native operation.
#[tauri::command]
async fn paired_archive_recovery_mailbox(app:AppHandle,window:WebviewWindow,request:serde_json::Value)->Result<serde_json::Value,String>{
    #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
    {let request=serde_json::from_value(request).map_err(|_|"Invalid local archive recovery request")?;
     return mcp_peer_run_product::archive_recovery_command(app,window,request).await;}
    #[cfg(not(all(windows,target_arch="x86_64",feature="paired-run-product-candidate")))]
    {let _=(app,window,request);Err("Local archive recovery unavailable".into())}
}

#[tauri::command]
async fn top_fixture_report(app: AppHandle, window: WebviewWindow, passed: bool, message: String, focus_role: Option<String>) -> Result<serde_json::Value, String> {
    local_main(&window)?;
    if !cfg!(feature = "top-ci")
        && !(cfg!(feature = "dkts-shadow-ci") && app.config().identifier == "studio.dk.test.tauripreview"
            && window.title().is_ok_and(|title|title=="DK Test Studio (Tauri preview)")) {
        return Err("Native test fixture disabled".into());
    }
    if let Some(role)=focus_role {
        #[cfg(all(windows,feature="top-ci"))]
        if role=="data-center-top-trace" && !passed
            && std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("data-center-top")
            && std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
            && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted") {
            let valid = matches!(message.as_str(),"main-entry"|"child-entry"|"final-report")
                || message.rsplit_once(':').is_some_and(|(stage,edge)| matches!(edge,"before"|"after")
                    && matches!(stage,"open-data-center"|"close-data-center"|"close-pulse"|"child-acl"|"child-activity-ready"|"child-append-visible"|"child-close-request"|"child-derive"|"child-hydration"|"child-later-preview"|"child-owner-append"|"child-result-ready"|"data-center-hydrated"|"data-close-ack"|"derive-request"|"get-later"|"get-primary"|"list-owner"|"new-sibling"|"open-reuse-pulse"|"owner-acl"|"owner-append"|"owner-get-result"|"owner-ready"|"owner-sync-ready"|"owner-tab-ready"|"pulse-baseline-ready"|"pulse-close-ack"|"pulse-close-request"|"pulse-draft-ready"|"pulse-edit-done"|"pulse-editor"|"reopen-ack"|"seed-owner"|"seed-sibling"|"seed-table"|"source-preview"|"source-row"|"switch-owner"|"switch-sibling"|"zoom-in"|"zoom-reject"|"zoom-restore"|"zoom-close"|"zoom-close-retry"));
            if !valid { return Err("Invalid Data Center fixture trace label.".into()); }
            eprintln!("DKDS_DC_TOP_TRACE {message}");
            return Ok(serde_json::Value::Null);
        }
        #[cfg(all(windows,feature="top-ci",feature="native-window-recording-internal"))]
        if role=="native-recording-ui-click" && !passed
            && std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("native-recording-ui-proof")
            && std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
            && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted") {
            let row:serde_json::Value=serde_json::from_str(&message).map_err(|_|"invalid capture fixture geometry")?;
            let finite=|key:&str|row[key].as_f64().filter(|v|v.is_finite());
            if row.as_object().is_none_or(|obj|obj.len()!=6)
                || !matches!(row["stage"].as_str(),Some("native-start"|"native-stop"|"fallback-start"|"fallback-stop"))
                || finite("x").is_none()||finite("y").is_none()||finite("width").is_none()||finite("height").is_none()||finite("scale").is_none(){
                return Err("invalid capture fixture geometry".into());
            }
            println!("DKDS_RECORDING_UI_READY {}",row);
            return Ok(serde_json::Value::Null);
        }
        #[cfg(all(windows,feature="top-ci"))]
        if role=="signed-pulse-product-trace" && !passed
            && std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("signed-bundled-pulse-proof")
            && std::env::var("DKDS_SIGNED_PULSE_PRODUCT").as_deref()==Ok("1")
            && std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
            && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted") {
            if !matches!(message.as_str(),"bad:trusted-click"|"bad:other-click"|"good:trusted-click"|"good:other-click"|"bad:ui-failed"|"bad:ui-current"|"good:ui-failed"|"good:ui-current"){
                return Err("Invalid Pulse product click trace".into());
            }
            println!("DKDS_PULSE_DOM {message}");
            return Ok(serde_json::Value::Null);
        }
        #[cfg(all(windows,feature="top-ci"))]
        if role=="route-install-click" && !passed
            && std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("native-cooperative-route-proof")
            && std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
            && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted") {
            if !matches!(message.as_str(),"old:trusted-click"|"bad:trusted-click"|"good:trusted-click"|"old:other-click"|"bad:other-click"|"good:other-click"){
                return Err("Invalid ordinary install click trace".into());
            }
            println!("DKDS_ROUTE_INSTALL_CLICK {message}");
            return Ok(serde_json::Value::Null);
        }
        #[cfg(all(windows,feature="top-ci"))]
        if role=="hot-update-click" && !passed
            && (matches!(std::env::var("DKDS_TOP_QA_PHASE").as_deref(),Ok("native-extension-hot-proof"|"native-cooperative-route-proof")) || (std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("signed-bundled-pulse-proof") && std::env::var("DKDS_SIGNED_PULSE_PRODUCT").as_deref()==Ok("1")))
            && std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
            && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted") {
            let row:serde_json::Value=serde_json::from_str(&message).map_err(|_|"invalid fixture geometry")?;
            let finite=|key:&str|row[key].as_f64().filter(|v|v.is_finite());
            if row.as_object().is_none_or(|obj|obj.len()!=6)
                || !matches!(row["stage"].as_str(),Some("old"|"bad"|"good"))
                || finite("x").is_none()||finite("y").is_none()||finite("width").is_none()
                || finite("height").is_none()||finite("scale").is_none() {return Err("invalid fixture geometry".into());}
            println!("DKDS_HOT_READY {}",row);
            return Ok(serde_json::Value::Null);
        }
        #[cfg(all(windows,feature="top-ci"))]
        if !passed && message.is_empty() {
            return top_observation_focus_proof::run(&app,&role).await;
        }
        let _=role;
        return Err("Native focus fixture disabled".into());
    }
    if passed { println!("{message}"); } else { eprintln!("{message}"); }
    app.exit(if passed { 0 } else { 1 });
    Ok(serde_json::Value::Null)
}

fn main() {
    let launched = std::time::Instant::now();
    startup_trace::start(launched);
    let windows = window_catalog::WindowCatalog::bundled().expect("validate the bundled TOP catalog");
    let builder = tauri::Builder::default();
    #[cfg(all(windows,target_arch="x86_64",feature="paired-run-product-candidate"))]
    let builder=builder.manage(mcp_peer_run_product::ProductRunHost::default());
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater",not(feature="top-ci")))]
    let builder=builder.manage(signed_bundled_tool::Authority::default());
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater",feature="top-ci"))]
    let builder=builder.manage(signed_bundled_tool::Authority::hosted_fixture().expect("initialize disposable signed bundled proof"));
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="preview-updater"))))]
    let builder = builder.manage(connectivity_hot_idle::Gate::default());
    #[cfg(all(windows,target_arch="x86_64",feature="official-hot-main"))]
    let builder=builder.manage(main_hot_official_host::Host::default());
    #[cfg(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater"))]
    let builder = builder.manage(main_hot_product_fixture::Host::default());
    #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
    let builder = builder.manage(preview_update::DownloadStage::default()).manage(ui_hot_ipc::UiHotState::default());
    #[cfg(windows)]
    let builder = builder.manage(lan_project_native::NativeProjectOwner::default());
    #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
    let builder = builder.manage(official_dkts_plugin::State::default());
    #[cfg(windows)]
    let builder=builder.manage(activity_standard_owner::Owner::default());
    let builder = builder.setup(|app| {
            #[cfg(all(windows,target_arch="x86_64",feature="preview-updater",not(feature="top-ci")))]
            if let Err(_error)=app.state::<signed_bundled_tool::Authority>().configure_product(app.handle()){eprintln!("Signed Pulse update channel unavailable");}
            #[cfg(all(windows,feature="top-ci"))]
            if main_hot_fixture::selected()&&app.config().identifier=="com.dk.datastudio.tauripreview" {
                // The hosted-only main fixture has its own dynamic ACL;
                // normal product main/dedicated windows never receive it.
                app.add_capability(tauri::ipc::CapabilityBuilder::new("hosted-main-hot-fixture")
                    .windows(["main","dkds-main-hot-preview-*"])
                    .permission("allow-main-hot-fixture-rpc")
                    .permission("allow-tcp-open"))?;
                println!("MAIN_HOT_SETUP exact hosted fixture capability registered");
            }
            #[cfg(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater"))]
            if main_hot_product_fixture::selected()&&app.config().identifier=="studio.dk.test.tauripreview"{
                app.add_capability(tauri::ipc::CapabilityBuilder::new("hosted-main-hot-signed-fixture")
                    .windows(["main","dkds-main-hot-preview-*"])
                    .permission("allow-main-hot-product-rpc")
                    .permission("allow-tcp-open"))?;
                println!("MAIN_SIGNED_NATIVE hosted proof capability registered");
            }
            #[cfg(all(windows,target_arch="x86_64",feature="official-hot-main-proof"))]
            if main_hot_product_e2e::selected(app.handle()){
                main_hot_product_e2e::root(app.handle())?;
                app.add_capability(tauri::ipc::CapabilityBuilder::new("hosted-full-product-proof-report")
                    .windows(["main"]).permission("allow-main-hot-product-rpc"))?;
            }
            #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
            preview_update::register_if_configured(app.handle())?;
            #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="preview-updater"))))]
            {
                let gate=app.state::<connectivity_hot_idle::Gate>().inner().clone();
                app.state::<mcp_host::McpHost>().admit_requests_with(std::sync::Arc::new(move||
                    gate.admit(connectivity_hot_idle::Operation::McpRequest).map(|guard|Box::new(guard) as Box<dyn Send+Sync>)));
            }
            startup_trace::mark("host-setup");
            appearance_ipc::initialize(app.handle());
            plugin_resource::start(app.handle().clone());
            agent_ipc::start_expiry(app.handle().clone());
            main_window_chrome::watch_startup(app.handle().clone());
            #[cfg(windows)]
            if lan_project_native::selected() { lan_project_native::start(app.handle())?; }
            else if activity_standard_owner::selected() { activity_standard_owner::start(app.handle())?; }
            #[cfg(feature = "top-ci")]
            {
                plugin_stage_ipc::seed_ci_zip(app.handle())?;
                if main_hot_fixture::selected(){println!("MAIN_HOT_SETUP native package seeded");}
                #[cfg(windows)]
                if lan_main_mount_proof::selected() {
                    lan_main_mount_proof::start(app.handle())?;
                }

                #[cfg(windows)]
                if matches!(std::env::var("DKDS_TOP_QA_PHASE").as_deref(),Ok("native-extension-hot-proof"|"native-cooperative-route-proof"|"signed-bundled-pulse-proof")) {
                    let main=app.get_webview_window("main").ok_or("Missing disposable hot update window")?;
                    main.set_title("DKDS Disposable Hot Update Witness")?;
                }
                #[cfg(all(windows,feature="native-window-recording-internal"))]
                if std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("native-recording-ui-proof"){
                    if !(std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
            && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")){return Err("Hosted recording UI proof only.".into());}
                    let main=app.get_webview_window("main").ok_or("Missing disposable recording UI window")?;
                    main.set_title("DKDS Disposable Recording UI Witness")?;
                    main.set_min_size(Some(tauri::PhysicalSize::new(640u32,360u32)))?;
                    main.set_size(tauri::PhysicalSize::new(960u32,600u32))?;
                    main.center()?;
                }
                if std::env::var("DKDS_TOP_QA_PHASE").as_deref() == Ok("shell-parity") {
                    let main = app.get_webview_window("main").ok_or("Missing main comparison window")?;
                    let initial = main.inner_size()?;
                    println!("DKDS_SHELL_INITIAL {}x{} @ {}", initial.width, initial.height, main.scale_factor()?);
                    main.set_size(tauri::LogicalSize::new(1200.0, 760.0))?;
                }
                app.manage(project_compat_fixture::CompatPicker::default());
            }
            #[cfg(all(windows,feature="top-ci",feature="paired-run-renderer-candidate"))]
            if lan_project_native::paired_run_renderer_fixture_selected(){app.manage(mcp_peer_run_renderer_fixture::RendererRunHost::default());}
            #[cfg(any(feature="top-ci",feature="dkts-shadow-ci"))]
            {
                #[cfg(all(windows,feature="paired-run-product-branded-proof"))]
                let branded=app.config().identifier=="studio.dk.test.tauripreview"&&lan_project_native::paired_run_branded_fixture_root(app.handle()).is_some();
                #[cfg(not(all(windows,feature="paired-run-product-branded-proof")))]
                let branded=false;
                app.manage(device_fixture::Fixture::start(cfg!(feature="dkts-shadow-ci"),branded)?);
            }
            Ok(())
        })
        .manage(agent_transport::AgentTransport::new().expect("initialize AI network transport"))
        .manage(mcp_host::McpHost::default())
        .manage(mcp_peer_ipc::PeerHost::default())
        .manage(lan_web_ipc::LanWeb::default())
        .manage(main_window_chrome::StartupChrome::new(launched))
        .manage(appearance_ipc::NativeAppearance::default())
        .manage(interface_layout_ipc::InterfaceLayout::default())
        .manage(screenshot_ipc::CaptureState::default())
        .manage(smb_files_ipc::SmbFiles::default())
        .manage(windows)
        .manage(plugin_install::InstalledPlugins::default())
        .manage(signed_bundled_main_factory::Host::default())
        .manage(plugin_resource::ResourceRuntime::default())
        .manage(plugin_authoring_ipc::AuthoringHost::default())
        .register_uri_scheme_protocol("dkds-plugin", |context,request| {
            use tauri::http::{header,Method,Response,StatusCode};
            let script = if request.method() == Method::GET && request.uri().query().is_none()
                && request.headers().get(header::ORIGIN).and_then(|value| value.to_str().ok()) == Some("http://tauri.localhost") {
                let label=context.webview_label();
                if label=="main" {
                    official_dkts_plugin::script(context.app_handle(),label,request.uri().path()).or_else(||
                        context.app_handle().state::<plugin_install::InstalledPlugins>().script(label,request.uri().path())).or_else(||
                        context.app_handle().state::<signed_bundled_main_factory::Host>().script(label,request.uri().path())).or_else(||{
                        #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
                        {return context.app_handle().state::<signed_bundled_tool::Authority>().startup_script(label,request.uri().path());}
                        #[cfg(not(all(windows,target_arch="x86_64",feature="preview-updater")))]
                        {None}
                    })
                } else {
                    context.app_handle().state::<activity_windows::ActivityWindows>().script(label,request.uri().path())
                }
            } else { None };
            let (status,mime,bytes) = match script {
                Some(script) => (StatusCode::OK,"application/javascript; charset=utf-8",script.into_bytes()),
                None => (StatusCode::NOT_FOUND,"text/plain; charset=utf-8",Vec::new()),
            };
            Response::builder().status(status)
                .header(header::CONTENT_TYPE,mime).header("X-Content-Type-Options","nosniff")
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN,"http://tauri.localhost")
                .header(header::CACHE_CONTROL,"no-store").body(bytes).expect("build plugin response")
        })
        .manage(plugin_stage_ipc::PackagePickerBusy::default())
        .manage(activity_windows::ActivityWindows::default())
        .manage(main_hot_fixture::Host::default())
        .manage(activity_observation::Broker::default())
        .manage(activity_presentation_action::Broker::default())
        .manage(Projects::default())
        .manage(confirm::Confirmations::default())
        .manage(DataReads::default())
        .manage(DataPickerBusy::default())
        .manage(tcp_runtime::TcpRuntime::default())
        .manage(close_ipc::PendingWindowClose::default())
        .on_page_load(|webview, payload| {
            #[cfg(all(windows,target_arch="x86_64",feature="official-hot-main"))]
            let keep_product_socket=if matches!(payload.event(),tauri::webview::PageLoadEvent::Started){main_hot_official_host::page_started(webview.app_handle(),webview.label(),payload.url())}else{main_hot_official_host::preview_finished(webview.app_handle(),webview.label(),payload.url());false};
            #[cfg(not(all(windows,target_arch="x86_64",feature="official-hot-main")))]
            let keep_product_socket=false;
            #[cfg(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater"))]
            if matches!(payload.event(),tauri::webview::PageLoadEvent::Started){
                main_hot_product_fixture::page_started(webview.app_handle(),webview.label(),payload.url());
            }
            #[cfg(all(windows,feature="top-ci"))]
            if main_hot_fixture::selected(){println!("MAIN_HOT_LOAD {} {:?} {}",if webview.label()=="main"{"main"}else{"preview"},payload.event(),payload.url().path());}
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started)
                && (webview.label()=="main" || webview.label().starts_with(activity_session::LABEL_PREFIX)) {
                webview.state::<activity_observation::Broker>().invalidate();
                webview.state::<activity_presentation_action::Broker>().invalidate();
            }
            if webview.label() == "main" && matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                #[cfg(all(windows,feature="top-ci"))]
                main_hot_fixture::page_started(webview.app_handle(),webview.label(),payload.url());
                if payload.url().path() == "/src/index.html" {
                    webview.state::<main_window_chrome::StartupChrome>().mark_document_start();
                }
                webview.state::<plugin_install::InstalledPlugins>().invalidate_hot();
                #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
                webview.state::<signed_bundled_tool::Authority>().invalidate_startup();
                webview.state::<signed_bundled_main_factory::Host>().invalidate();
                let retired_candidates=webview.state::<activity_windows::ActivityWindows>().invalidate_hot_main();
                if !retired_candidates.is_empty(){let app=webview.app_handle().clone();tauri::async_runtime::spawn(async move{
                    for label in retired_candidates{if let Some(candidate)=app.get_webview_window(&label){let _=candidate.destroy();}}
                });}
                webview.state::<lan_web_ipc::LanWeb>().project_navigation_started();
                webview.state::<close_ipc::PendingWindowClose>().invalidate();
                #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
                if let Some(stage) = webview.try_state::<preview_update::DownloadStage>() { stage.invalidate(); }
                webview.state::<plugin_authoring_ipc::AuthoringHost>().invalidate();
                #[cfg(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater"))]
                let keep_signed_socket=main_hot_product_fixture::preserve_tcp_on_page_start(webview.app_handle(),webview.label(),payload.url());
                #[cfg(not(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater")))]
                let keep_signed_socket=false;
                if !keep_signed_socket&&!keep_product_socket{webview.state::<tcp_runtime::TcpRuntime>().close_all();}
                webview.state::<agent_transport::AgentTransport>().close_all();
                webview.state::<mcp_host::McpHost>().invalidate();
                webview.state::<mcp_peer_ipc::PeerHost>().invalidate();
                webview.state::<screenshot_ipc::CaptureState>().reset();
                webview.state::<smb_files_ipc::SmbFiles>().reset();
            }
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
                && webview.label() == "main" && payload.url().path() == "/src/index.html"
                && matches!((payload.url().scheme(), payload.url().host_str()),
                    ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost")))
            {
                webview.state::<lan_web_ipc::LanWeb>().project_navigation_finished();
                #[cfg(all(windows, target_arch = "x86_64", feature = "preview-updater"))]
                if let Some(stage) = webview.try_state::<preview_update::DownloadStage>() { stage.document_finished(); }
                #[cfg(all(windows,target_arch="x86_64",feature="official-hot-main"))]
                main_hot_official_host::navigation_finished(webview.app_handle());
            }
            #[cfg(all(windows, feature = "top-ci"))]
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
                && webview.label() == "main" && payload.url().path() == "/src/index.html"
                && matches!((payload.url().scheme(), payload.url().host_str()),
                    ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost")))
            {
                #[cfg(feature = "preview-updater")]
                if std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
                    && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted")
                    && std::env::var("DKDS_TOP_QA_PHASE").as_deref()==Ok("native-ui-css-proof")
                    && webview.app_handle().config().identifier=="com.dk.datastudio.tauripreview" {
                    let mode=std::env::args().find_map(|arg|match arg.as_str(){
                        "--native-ui-css-valid"=>Some("valid"),"--native-ui-css-tamper"=>Some("tamper"),_=>None
                    });
                    if let Some(mode)=mode {
                        let prefix=format!("window.__dkdsNativeCssProofCase={mode:?};");
                        webview.eval(prefix+include_str!("../../scripts/smoke-tauri-native-css.js"))
                            .expect("launch isolated signed UI CSS proof");
                        return;
                    }
                }
                // Hosted proof only: use the original UI and actual native input.
                if std::env::var("DKDS_TOP_QA_PHASE").as_deref() == Ok("authoring-js-native")
                    && std::env::var("GITHUB_ACTIONS").as_deref() == Ok("true")
                    && std::env::var("RUNNER_ENVIRONMENT").as_deref() == Ok("github-hosted")
                    && webview.app_handle().config().identifier == "com.dk.datastudio.tauripreview"
                {
                    webview.eval(include_str!("../../scripts/smoke-tauri-js-authoring-native.js"))
                        .expect("launch isolated native JS authoring fixture");
                    return;
                }
                let proof = std::env::args().find_map(|arg| match arg.as_str() {
                    "--authoring-resource-proof-present" | "--authoring-resource-proof-picker" => Some(true),
                    "--authoring-resource-proof-absent" => Some(false),
                    _ => None,
                });
                if let Some(expected) = proof {
                    let picker = std::env::args().any(|arg| arg == "--authoring-resource-proof-picker");
                    let prefix = format!("window.__DKDS_EXPECT_AUTHORING_FIXTURE_RESOURCE__={expected};window.__DKDS_AUTHORING_FIXTURE_OPEN_PICKER__={picker};");
                    webview.eval(prefix + include_str!("../../scripts/smoke-tauri-authoring-resource.js"))
                        .expect("launch isolated authoring resource fixture");
                    return;
                }
            }
            #[cfg(all(windows,target_arch="x86_64",feature="official-hot-main-proof"))]
            if main_hot_product_e2e::selected(webview.app_handle())&&matches!(payload.event(),tauri::webview::PageLoadEvent::Finished)&&webview.label()=="main"&&payload.url().path()=="/src/index.html"{
                let proof=serde_json::json!({"pendingVersion":"0.8.265","packageDigest":"4dd782a8975724bd7d70477658f236bdfa94a18eff87424c0c62b15f1e2d3870"});
                webview.eval(format!("window.__DKDS_SIGNED_MAIN_PROOF={proof};")+include_str!("../../scripts/smoke-tauri-main-hot-product-e2e.js")).expect("launch actual full product signed hot proof");
                return;
            }
            #[cfg(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater"))]
            if main_hot_product_fixture::selected()&&webview.app_handle().config().identifier=="studio.dk.test.tauripreview"
                && matches!(payload.event(),tauri::webview::PageLoadEvent::Finished)&&webview.label()=="main"
                && payload.url().path()=="/src/index.html" {
                let digest=std::env::var("DKDS_SIGNED_MAIN_CANDIDATE_DIGEST").ok().filter(|x|x.len()==64&&x.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)))
                    .expect("Exact disposable signed successor digest required");
                let proof=serde_json::json!({"pendingVersion":"0.8.265","packageDigest":digest,
                    "recovering":std::env::var("DKDS_SIGNED_MAIN_CRASH_PHASE").as_deref()==Ok("recover"),
                    "connected":std::env::var("DKDS_SIGNED_MAIN_CONNECTED_PROOF").as_deref()==Ok("1"),
                    "repeat":std::env::var("DKDS_SIGNED_MAIN_REPEAT_DIGEST").is_ok()});
                webview.eval(format!("window.__DKDS_SIGNED_MAIN_PROOF={proof};")+include_str!("../../scripts/smoke-tauri-main-hot-signed.js"))
                    .expect("launch actual hosted signed DKTS main proof");
                return;
            }
            #[cfg(all(windows,feature = "dkts-shadow-ci"))]
            if matches!(payload.event(),tauri::webview::PageLoadEvent::Finished)
                && !main_hot_product_fixture::selected() && webview.label()=="main" && webview.app_handle().config().identifier=="studio.dk.test.tauripreview"
                && payload.url().path()=="/src/index.html"
                && matches!((payload.url().scheme(),payload.url().host_str()),
                    ("tauri",Some("localhost")) | ("http" | "https", Some("tauri.localhost"))) {
                webview.eval(include_str!("../../scripts/smoke-dkts-tauri-native.js"))
                    .expect("launch isolated DKTS native shadow fixture");
            }
            #[cfg(feature = "top-ci")]
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
                && ((webview.label() == "main" && payload.url().path() == "/src/index.html")
                    || (webview.label().starts_with(activity_session::LABEL_PREFIX)
                        && payload.url().path().strip_prefix('/') == Some(activity_session::PAGE))) {
                let phase=std::env::var("DKDS_TOP_QA_PHASE").expect("native ZIP QA phase");
                #[cfg(windows)]
                if phase=="native-main-mount-proof" && lan_main_mount_proof::selected() { return; }

                if cfg!(windows) && matches!(phase.as_str(), "authoring-worker-seed" | "authoring-worker-reopen") {
                    if webview.label() == "main" {
                        let reopened = phase == "authoring-worker-reopen";
                        webview.eval(format!("window.__DKDS_AUTHORING_WORKER_REOPEN__={reopened};\n{}",
                            include_str!("../../scripts/smoke-tauri-authoring-worker.js")))
                            .expect("launch isolated authored Worker fixture");
                    }
                    return;
                }
                if phase=="native-main-hot-proof" {
                    if webview.label()=="main" {
                        println!("MAIN_HOT_LOAD evaluate main smoke");
                        webview.eval(include_str!("../../scripts/smoke-tauri-main-hot.js")).expect("launch main hot fixture");
                        println!("MAIN_HOT_LOAD main smoke queued");
                    }
                    return;
                }
                #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
                if phase=="signed-bundled-pulse-proof" {
                    if webview.label()=="main" {
                        let identity=webview.state::<signed_bundled_tool::Authority>().fixture_identity().expect("verified disposable Pulse identity");
                        webview.eval(format!("globalThis.__DKDS_SIGNED_PULSE_PROOF={identity};\n{}",include_str!("../../scripts/smoke-tauri-signed-bundled-pulse.js"))).expect("launch isolated signed Pulse fixture");
                    }
                    return;
                }
                if phase=="native-cooperative-route-proof" {
                    let automatic=std::env::var("DKDS_COOPERATIVE_ROUTE_AUTO").as_deref()==Ok("1");
                    let reopen=automatic&&std::env::var("DKDS_COOPERATIVE_ROUTE_REOPEN").as_deref()==Ok("1");
                    webview.eval(format!("globalThis.__DKDS_ROUTE_AUTO={automatic};globalThis.__DKDS_ROUTE_REOPEN={reopen};\n{}",include_str!("../../scripts/smoke-tauri-cooperative-route.js"))).expect("launch isolated cooperative route fixture");
                    return;
                }
                if phase=="native-top-hot-registry-proof" {
                    webview.eval(include_str!("../../scripts/smoke-tauri-top-hot-registry.js"))
                        .expect("launch isolated authoritative TOP registry fixture");
                    return;
                }
                if phase=="native-top-hot-candidate-proof" {
                    webview.eval(include_str!("../../scripts/smoke-tauri-top-hot-candidate.js"))
                        .expect("launch isolated TOP candidate fixture");
                    return;
                }
                if phase=="native-top-hot-owner-proof" {
                    webview.eval(include_str!("../../scripts/smoke-tauri-top-hot-owner.js"))
                        .expect("launch isolated TOP hot owner fixture");
                    return;
                }
                #[cfg(all(windows,feature="native-window-recording-internal"))]
                if phase=="native-recording-ui-proof" {
                    if webview.label()=="main" && std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true")
            && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted") {
                        webview.eval(include_str!("../../scripts/smoke-tauri-native-recording-ui.js"))
                            .expect("launch isolated native recording UI smoke");
                    }
                    return;
                }
                if phase=="native-extension-hot-proof" {
                    if webview.label()=="main" {
                        webview.eval(include_str!("../../scripts/smoke-tauri-plugin-hot-fixture.js"))
                            .expect("launch isolated native extension hot update fixture");
                    }
                    return;
                }
                if phase == "shell-parity" {
                    if webview.label()=="main" {
                        webview.eval(format!("globalThis.__dkdsNativeShellProbe={};\n{}",
                            include_str!("../../scripts/desktop-shell-parity-probe.js"),
                            include_str!("../../scripts/smoke-tauri-shell-parity.js")))
                            .expect("launch isolated shell parity fixture");
                    }
                    return;
                }
                if phase=="data-center-top" && std::env::var("GITHUB_ACTIONS").as_deref()==Ok("true") && std::env::var("RUNNER_ENVIRONMENT").as_deref()==Ok("github-hosted") {
                    eprintln!("DKDS_DC_TOP_TRACE native-page-load-{}",if webview.label()=="main"{"main"}else{"child"});
                }
                #[cfg(all(windows,feature="paired-run-product-branded-proof"))]
                if crate::lan_project_native::paired_run_branded_fixture_root(webview.app_handle()).is_some() {
                    if webview.label()=="main" {
                        webview.eval(format!("globalThis.__dkdsNativeZipQaPhase={};\n{}",serde_json::to_string(&phase).expect("encode branded QA phase"),
                            include_str!("../../scripts/smoke-tauri-paired-run-product-branded.js")))
                            .expect("launch exact branded hosted paired product proof");
                    }
                    return;
                }
                let agent_fixture = webview.state::<agent_transport::AgentTransport>().fixture.base.clone();
                let standard_presentation = phase=="top-presentation" &&
                    std::env::var("DKDS_PRESENTATION_STANDARD").as_deref()==Ok("1");
                webview.eval(format!("globalThis.__dkdsNativeZipQaPhase={};globalThis.__dkdsNativeAiFixture={};globalThis.__dkdsStandardPresentationFixture={standard_presentation};\n{}",
                    serde_json::to_string(&phase).expect("encode QA phase"),
                    serde_json::to_string(&agent_fixture).expect("encode local AI fixture"),
                    include_str!("../../scripts/smoke-tauri-top-fixture.js")))
                    .expect("launch local native QA fixture");
            }
        })
        .on_window_event(|window, event| match event {
            #[cfg(windows)]
            tauri::WindowEvent::Resized(_) if window.label()=="main" => {
                window.state::<screenshot_ipc::CaptureState>().native_main_visibility_changed(window);
                if let Ok(hwnd)=window.hwnd(){crate::initial_geometry::refresh_main_minimum(hwnd,|w,h|window.set_min_size(Some(tauri::PhysicalSize::new(w,h))).is_ok());}
            }
            #[cfg(windows)]
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::ScaleFactorChanged { .. } if window.label()=="main" =>{
                if let Ok(hwnd)=window.hwnd(){crate::initial_geometry::refresh_main_minimum(hwnd,|w,h|window.set_min_size(Some(tauri::PhysicalSize::new(w,h))).is_ok());}
            }
            tauri::WindowEvent::Focused(_) if window.label()=="main" || window.label().starts_with(activity_session::LABEL_PREFIX) => {
                #[cfg(windows)]
                if window.label()=="main"{if let Ok(hwnd)=window.hwnd(){crate::initial_geometry::refresh_main_minimum(hwnd,|w,h|window.set_min_size(Some(tauri::PhysicalSize::new(w,h))).is_ok());}}
                window.state::<activity_observation::Broker>().invalidate();
                window.state::<activity_presentation_action::Broker>().invalidate();
            }
            tauri::WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                api.prevent_close();
                close_ipc::request(window);
            }
            tauri::WindowEvent::CloseRequested { api, .. } if window.label().starts_with(activity_session::LABEL_PREFIX) => {
                api.prevent_close();
                window.state::<activity_observation::Broker>().invalidate();
                window.state::<activity_presentation_action::Broker>().invalidate();
                activity_windows::on_native_close(window);
            }
            tauri::WindowEvent::Destroyed => {
                if window.label()=="main" {startup_trace::mark("close-destroyed-event-enter");}
                if window.label()=="main" || window.label().starts_with(activity_session::LABEL_PREFIX) {
                    window.state::<activity_observation::Broker>().invalidate();
                window.state::<activity_presentation_action::Broker>().invalidate();
                }
                if let Some((ticket,owner))=window.state::<activity_windows::ActivityWindows>().forget(window.label()){
                    if owner.plugin_id=="com.dkds.tools.pulse-sampler"{
                        // Keep exact persisted pending revision available for
                        // retry; a destroyed trial grants no main script access.
                        window.state::<signed_bundled_main_factory::Host>().abandon(&ticket);
                    }else{window.state::<plugin_install::InstalledPlugins>().abandon_product_top_trial(&ticket,&owner);}
                }
                window.state::<DataReads>().release_owner(window.label());
                if window.label() == "main" {
                    startup_trace::mark("close-destroyed-precleanup-complete");
                    close_ipc::retire_main_resources(window.app_handle());
                    startup_trace::mark("close-destroyed-cleanup-complete");
                    close_ipc::complete_approved_destroy(window.app_handle());
                }
            }
            _ => {}
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .invoke_handler(tauri::generate_handler![
            confirm::confirm_dialog, appearance_ipc::appearance_get, appearance_ipc::appearance_set,
            runtime_native_memory::runtime_native_memory, interface_layout_ipc::interface_layout_request, interface_layout_ipc::interface_layout_next, interface_layout_ipc::interface_layout_ack,
            lan_web_ipc::lan_web_service, preview_update::preview_update_status, preview_update::preview_update_download, preview_update::preview_update_request_install,
            ui_hot_ipc::ui_hot_status, ui_hot_ipc::ui_hot_check, ui_hot_ipc::ui_hot_css,
            diagnostics::diagnostics_save_report, diagnostics::diagnostics_open_folder,
            mcp_ipc::mcp_bind, mcp_ipc::mcp_next, mcp_ipc::mcp_status, mcp_ipc::mcp_start, mcp_ipc::mcp_stop, mcp_ipc::mcp_claim, mcp_ipc::mcp_respond, mcp_ipc::mcp_fixture_probe, mcp_peer_ipc::paired_peer, mcp_peer_ipc::paired_project, paired_run_renderer_fixture, paired_routine_mailbox, paired_archive_recovery_mailbox,
            agent_ipc::agent_secret_status, agent_ipc::agent_secret_save, agent_ipc::agent_request, agent_ipc::agent_cancel,
            smb_files_ipc::smb_pick_folder, smb_files_ipc::smb_list_folder, smb_files_ipc::smb_read_files,
            screenshot_ipc::capture_pick_directory, screenshot_ipc::capture_screenshot,
            screenshot_ipc::capture_recording_frame, screenshot_ipc::capture_recording_session,
            screenshot_ipc::capture_native_recording_support, screenshot_ipc::capture_native_recording_choose,
            screenshot_ipc::capture_native_recording_control,
            project_open, project_save, close_ipc::project_close_response, main_window_chrome::main_window_chrome, export::export_save, sdk_export::sdk_export, clipboard::clipboard_write_text,
            data_read_ipc::data_pick_files, data_read_ipc::data_pick_folder, data_read_ipc::data_folder_page, data_read_ipc::data_folder_read_open, data_read_ipc::data_release_folder, data_read_ipc::data_pick_pdf_reference, data_read_ipc::data_read_open, data_read_ipc::data_read_chunk,
            data_read_ipc::data_read_close, data_read_ipc::data_release_pick,
            plugin_authoring_ipc::plugin_authoring_preflight, plugin_authoring_ipc::plugin_authoring_select_source, plugin_authoring_ipc::plugin_authoring_select_roots,
            plugin_authoring_ipc::plugin_js_draft_stage, plugin_authoring_ipc::plugin_js_draft_export,
            plugin_authoring_ipc::plugin_authoring_build, plugin_authoring_ipc::plugin_authoring_export, plugin_authoring_ipc::plugin_authoring_install,
            window_catalog::activity_window_catalog, top_fixture_report, main_hot_fixture::main_hot_fixture_rpc, main_hot_product_fixture::main_hot_product_rpc, plugin_stage_ipc::plugin_zip_stage,
            official_dkts_plugin::official_dkts_plugin, official_main_hot_rpc,
            plugin_stage_ipc::plugin_zip_install, plugin_stage_ipc::plugin_zip_list, plugin_hot_ipc::plugin_hot_scope, plugin_hot_ipc::plugin_hot_begin, plugin_hot_ipc::plugin_hot_finish, plugin_resource::plugin_resource_status, plugin_resource::plugin_resource_retry, plugin_stage_ipc::plugin_zip_uninstall, plugin_stage_ipc::plugin_zip_open_folder, plugin_export::plugin_zip_export, algorithm_catalog::plugin_algorithm_manifest_catalog,
            activity_windows::activity_window_open, activity_windows::activity_window_bootstrap,
            activity_windows::activity_hot_main_scope, activity_windows::activity_hot_current, activity_windows::activity_hot_request,
            activity_windows::activity_hot_result, activity_windows::activity_hot_take, activity_windows::activity_hot_reply,
            activity_windows::activity_hot_candidate_stage, activity_windows::activity_hot_candidate_ready, activity_windows::activity_hot_candidate_probe,
            activity_windows::activity_hot_candidate_take, activity_windows::activity_hot_candidate_status, activity_windows::activity_signed_bundled_main_package, activity_windows::activity_signed_bundled_main_ack, activity_windows::activity_signed_bundled_startup, activity_windows::activity_hot_candidate_commit,
            activity_windows::activity_hot_candidate_reply, activity_windows::activity_hot_candidate_discard, activity_windows::activity_hot_candidate_publish, activity_windows::activity_hot_retire_original, activity_windows::activity_hot_close_transient, activity_windows::activity_hot_registry_event,
            activity_windows::activity_controls_inspect, activity_windows::activity_controls_take,
            activity_windows::activity_controls_reply,
            activity_windows::activity_presentation_enable, activity_windows::activity_presentation_disable, activity_windows::activity_presentation_take,
            activity_windows::activity_presentation_reply,
            activity_windows::activity_window_ready, activity_windows::activity_window_failed,
            activity_windows::activity_window_control, activity_windows::activity_window_submit_snapshot,
            activity_windows::activity_window_submit_checkpoint, activity_windows::activity_window_checkpoint_result, activity_windows::activity_window_ack_checkpoint,
            activity_windows::activity_window_request_owner_import, activity_windows::activity_window_owner_import_result, activity_windows::activity_window_ack_owner_import,
            activity_windows::activity_window_push_owner_artifact, activity_windows::activity_window_pull_owner_artifact,
            activity_windows::activity_window_take_snapshot, activity_windows::activity_window_ack_snapshot, device_fixture::device_fixture, tcp_ipc::tcp_open, tcp_ipc::tcp_exchange, tcp_ipc::tcp_close,
        ]);
    let context = tauri::generate_context!();
    #[cfg(windows)]
    let context = if lan_project_native::selected() || activity_standard_owner::selected() {
        let mut context = context;
        let main = context.config_mut().app.windows.iter_mut()
            .find(|row|row.label=="main").expect("main window config");
        main.url = tauri::WebviewUrl::CustomProtocol("about:blank".parse().expect("inert URL"));
        context
    } else { context };
    startup_trace::mark("before-tauri-run");
    let app = builder.build(context).expect("build native DKDS Tauri preview");
    startup_trace::mark("tauri-builder-returned");
    app.run(|app,event|match event{
        tauri::RunEvent::ExitRequested {..}=>{
            startup_trace::mark("close-runtime-exit-requested");
            app.state::<close_ipc::PendingWindowClose>().mark_exit_requested();
        },
        tauri::RunEvent::Exit=>{
            startup_trace::mark("close-runtime-exit");
            let close=app.state::<close_ipc::PendingWindowClose>();
            #[cfg(all(windows,target_arch="x86_64",feature="preview-updater"))]
            if let Some((version,digest))=close.take_pulse_restart(){
                if app.state::<signed_bundled_tool::Authority>().promote_approved_restart(&version,&digest).is_err(){
                    eprintln!("Approved Pulse update remains pending after restart selection failure");return;
                }
            }
            if close.restart_approved(){tauri::process::restart(&app.env());}
        },
        _=>(),
    });
    startup_trace::mark("close-runtime-returned");
}
