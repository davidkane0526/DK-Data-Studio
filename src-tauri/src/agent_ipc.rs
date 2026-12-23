use crate::{
    agent_secret,
    agent_transport::{AgentTransport, Request},
};
use serde_json::Value;
use std::path::PathBuf;
use tauri::{
    ipc::{Channel, JavaScriptChannelId},
    AppHandle, Manager, State, WebviewWindow,
};

fn root(app: &AppHandle, window: &WebviewWindow) -> Result<PathBuf, String> {
    crate::local_main(window)?;
    #[cfg(feature = "top-ci")]
    {
        let _ = app;
        std::env::var_os("DKDS_TOP_QA_DIR")
            .map(PathBuf::from)
            .map(|p| p.join("agent-credentials"))
            .ok_or_else(|| "Missing native AI fixture profile.".into())
    }
    #[cfg(not(feature = "top-ci"))]
    app.path()
        .app_local_data_dir()
        .map(|p| p.join("agent-credentials"))
        .map_err(|_| "系统凭证目录不可用。".into())
}

#[tauri::command]
pub async fn agent_secret_status(
    app: AppHandle,
    window: WebviewWindow,
    preset: String,
    endpoint: String,
) -> Result<bool, String> {
    let root = root(&app, &window)?;
    let Ok(url) = agent_secret::endpoint(&endpoint) else {
        return Ok(false);
    };
    Ok(agent_secret::load(&root, &preset)?.is_some_and(|row| row.endpoint == url.as_str()))
}

#[tauri::command]
pub async fn agent_secret_save(
    app: AppHandle,
    window: WebviewWindow,
    preset: String,
    endpoint: String,
    key: String,
) -> Result<(), String> {
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::Other)?;
    agent_secret::save(&root(&app, &window)?, &preset, &endpoint, key.trim())
}

#[tauri::command]
pub async fn agent_request(
    app: AppHandle,
    window: WebviewWindow,
    transport: State<'_, AgentTransport>,
    request: Request,
    events: Option<JavaScriptChannelId>,
) -> Result<Value, String> {
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::Ai)?;
    let root = root(&app, &window)?;
    let events: Option<Channel<Value>> =
        events.map(|id| id.channel_on(AsRef::<tauri::Webview>::as_ref(&window).clone()));
    let result = transport
        .request(&root, request, |value| {
            events
                .as_ref()
                .ok_or("缺少 AI 流式通道。")?
                .send(value)
                .map_err(|_| "AI 界面已关闭。".into())
        })
        .await?;
    if let Some(events) = events {
        events
            .send(serde_json::json!({"transportEnd":true}))
            .map_err(|_| "AI 界面已关闭。")?;
    }
    Ok(result)
}

#[tauri::command]
pub async fn agent_cancel(
    window: WebviewWindow,
    transport: State<'_, AgentTransport>,
    request_id: String,
) -> Result<bool, String> {
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::Ai)?;
    crate::local_main(&window)?;
    Ok(transport.cancel(&request_id))
}

pub fn start_expiry(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
            app.state::<AgentTransport>().clean();
        }
    });
}
