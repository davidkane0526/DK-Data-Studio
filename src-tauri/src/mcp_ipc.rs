use crate::{
    mcp_host::{Delivery, McpHost, Status},
    mcp_http,
};
use serde_json::{json, Value};
use std::path::PathBuf;
#[cfg(not(feature = "top-ci"))]
use tauri::Manager;
use tauri::{AppHandle, State, WebviewWindow};

fn config_path(app: &AppHandle, window: &WebviewWindow) -> Result<PathBuf, String> {
    crate::local_main(window)?;
    #[cfg(feature = "top-ci")]
    {
        let _ = app;
        return std::env::var_os("DKDS_TOP_QA_DIR")
            .map(PathBuf::from)
            .map(|p| p.join("studio-mcp.dpapi"))
            .ok_or_else(|| "Missing native MCP fixture profile.".into());
    }
    #[cfg(not(feature = "top-ci"))]
    app.path()
        .app_local_data_dir()
        .map(|p| p.join("studio-mcp.dpapi"))
        .map_err(|_| "MCP 凭证目录不可用。".into())
}

#[tauri::command]
pub async fn mcp_bind(
    app: AppHandle,
    window: WebviewWindow,
    host: State<'_, McpHost>,
) -> Result<Status, String> {
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::McpRequest)?;
    let path = config_path(&app, &window)?;
    host.attach()?;
    host.restore(&path).await
}

#[tauri::command]
pub async fn mcp_next(
    window: WebviewWindow,
    host: State<'_, McpHost>,
) -> Result<Option<Delivery>, String> {
    crate::local_main(&window)?;
    host.next().await
}

#[tauri::command]
pub async fn mcp_status(
    app: AppHandle,
    window: WebviewWindow,
    host: State<'_, McpHost>,
) -> Result<Status, String> {
    host.status(&config_path(&app, &window)?, None)
}

#[tauri::command]
pub async fn mcp_start(
    app: AppHandle,
    window: WebviewWindow,
    host: State<'_, McpHost>,
    token: String,
    remote_url: Option<String>,
) -> Result<Status, String> {
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::McpRequest)?;
    host.start(&config_path(&app, &window)?, &token, remote_url.as_deref())
        .await
}

#[tauri::command]
pub async fn mcp_stop(
    app: AppHandle,
    window: WebviewWindow,
    host: State<'_, McpHost>,
) -> Result<Status, String> {
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::McpRequest)?;
    host.stop(&config_path(&app, &window)?).await
}

#[tauri::command]
pub async fn mcp_claim(
    window: WebviewWindow,
    host: State<'_, McpHost>,
    id: String,
) -> Result<bool, String> {
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::McpRequest)?;
    crate::local_main(&window)?;
    Ok(host.claim(&id))
}

#[tauri::command]
pub async fn mcp_respond(
    window: WebviewWindow,
    host: State<'_, McpHost>,
    id: String,
    value: Option<Value>,
) -> Result<bool, String> {
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::McpRequest)?;
    crate::local_main(&window)?;
    let reply = value
        .filter(|value| value.to_string().len() <= mcp_http::MAX_BYTES)
        .ok_or_else(|| "Studio MCP Core 响应失败或超过 16 MiB。".into());
    Ok(host.respond(&id, reply))
}

// Real HTTP roundtrip from the Windows test binary, no facility for outgoing
// generic requests. The distributable binary cannot use it.
#[tauri::command]
pub async fn mcp_fixture_probe(
    app: AppHandle,
    window: WebviewWindow,
    host: State<'_, McpHost>,
    probe: String,
) -> Result<Value, String> {
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::McpRequest)?;
    let path = config_path(&app, &window)?;
    if !cfg!(feature = "top-ci") {
        return Err("Native test fixture disabled.".into());
    }
    #[cfg(all(windows,feature="top-ci",feature="paired-peer"))]
    if matches!(probe.as_str(),"peer-product-card"|"peer-product-read"|"peer-product-closed"|"peer-scope-own-card"|"peer-scope-other-card"|"peer-scope-port"|"peer-scope-pair-ready"|"peer-scope-pair-finished"|"peer-scope-ready"|"peer-scope-switch"|"peer-scope-project-switch"|"peer-scope-project-switched"|"peer-scope-finish"){return crate::mcp_peer_ipc::product_fixture(&app,&window,&probe).await;}
    #[cfg(all(windows,feature="paired-run-product-branded-proof"))]
    if crate::lan_project_native::paired_run_branded_fixture_root(&app).is_some()&&matches!(probe.as_str(),"peer-scope-idle"|"peer-brand-cancel-idle-request"|"peer-brand-cancel-idle-done"|"peer-brand-standing-ready"|"peer-brand-standing-finished"|"peer-brand-original-reopened"|"peer-brand-busy-1-request"|"peer-brand-busy-1-started"|"peer-brand-busy-1-finished"|"peer-brand-busy-2-request"|"peer-brand-busy-2-started"|"peer-brand-busy-2-finished"|"peer-brand-recovery-pause-ready"|"peer-brand-recovery-witness-read"|"peer-brand-recovery-ui-ready"|"peer-brand-recovery-complete"|"peer-brand-recovery-finish"|"peer-brand-time-first-archive-ready"|"peer-brand-time-partial-request"|"peer-brand-time-partial-ready"){
        return crate::mcp_peer_ipc::product_fixture(&app,&window,&probe).await;
    }
    // Only a bounded synthetic comparison digest, never a path or raw value.
    #[cfg(all(windows,feature="paired-run-product-branded-proof"))]
    if crate::lan_project_native::paired_run_branded_fixture_root(&app).is_some()&&probe.strip_prefix("peer-brand-recovery-witness:").is_some_and(|h|h.len()==64&&h.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))){
        return crate::mcp_peer_ipc::product_fixture(&app,&window,&probe).await;
    }
    // This additional zero-activity observation belongs only to the strict
    // hosted selected-routine proof. It is not an ordinary MCP command.
    #[cfg(all(windows,feature="top-ci",feature="paired-run-control-candidate"))]
    if probe=="peer-scope-idle"&&crate::lan_project_native::paired_run_fixture_selected(){
        return crate::mcp_peer_ipc::product_fixture(&app,&window,&probe).await;
    }
    let status = host.status(&path, None)?;
    if !status.running {
        return Err("Native MCP fixture not running.".into());
    }
    if probe == "note-close" {
        println!("Native MCP active: cancel kept the service; accepting the scratch-project close prompt.");
        return Ok(Value::Null);
    }
    let url = format!("http://127.0.0.1:{}{}", status.port, mcp_http::PATH);
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .map_err(|e| e.to_string())?;
    let mut token = "dkds-local-fixture";
    let mut origin = None;
    let mut version = "2025-11-25";
    let remote = probe.starts_with("remote-");
    const REMOTE_TOKEN: &str = "native-ci-fixture-token-remote-long-01234";
    if remote || probe == "initialize-after-remote" {
        token = if probe == "remote-wrong-token" {
            "invalid"
        } else {
            REMOTE_TOKEN
        };
    }
    let body = match probe.as_str() {
        "initialize" | "initialize-after-remote" | "unauthorized" | "origin" | "bad-version" => {
            if probe == "unauthorized" {
                token = "invalid";
            }
            if probe == "origin" {
                origin = Some("http://foreign.invalid");
            }
            if probe == "bad-version" {
                version = "2000-01-01";
            }
            json!({"jsonrpc":"2.0","id":3,"method":"initialize","params":{"protocolVersion":"2025-11-25"}})
        }
        "notify" => json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
        "tools" => json!({"jsonrpc":"2.0","id":4,"method":"tools/list"}),
        "kernel" | "remote-kernel" | "remote-wrong-token" | "remote-http" | "remote-funnel"
        | "remote-no-identity" => {
            json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"kernel_call","arguments":{"tool":"kernel.describe"}}})
        }
        "resource" => {
            json!({"jsonrpc":"2.0","id":6,"method":"resources/read","params":{"uri":"dkds://project"}})
        }
        _ => return Err("Unknown native MCP fixture probe.".into()),
    };
    let mut request = client
        .post(url)
        .header(mcp_http::TOKEN, token)
        .header("mcp-protocol-version", version)
        .json(&body);
    if remote {
        request = request
            .header("host", "node.network.ts.net")
            .header("x-forwarded-host", "node.network.ts.net")
            .header(
                "x-forwarded-proto",
                if probe == "remote-http" {
                    "http"
                } else {
                    "https"
                },
            )
            .header("x-forwarded-for", "100.64.1.7");
        if probe != "remote-no-identity" {
            request = request.header("tailscale-user-login", "owner@example.invalid");
        }
        if probe == "remote-funnel" {
            request = request.header("tailscale-funnel-request", "?1");
        }
    }
    if let Some(origin) = origin {
        request = request.header("origin", origin);
    }
    let response = request.send().await.map_err(|e| e.to_string())?;
    let status = response.status().as_u16();
    let body = if status == 202 {
        Value::Null
    } else {
        response.json::<Value>().await.map_err(|e| e.to_string())?
    };
    Ok(json!({"status":status,"body":body}))
}
