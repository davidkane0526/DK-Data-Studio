use crate::{
    lan_web::{self, Assets, Service},
    local_main,
};
use network_interface::{NetworkInterface, NetworkInterfaceConfig};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    net::{IpAddr, Ipv4Addr},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
use tauri::{AppHandle, Manager, State, WebviewWindow};

#[derive(Default)]
pub struct LanWeb {
    service: Arc<tokio::sync::Mutex<Option<Service>>>,
    retired: AtomicBool,
}
impl LanWeb {
    pub fn retire(&self) {
        self.retired.store(true, Ordering::Release);
        if let Ok(mut active) = self.service.try_lock() {
            active.take();
        } else {
            let service = Arc::clone(&self.service);
            tauri::async_runtime::spawn(async move {
                if let Some(active) = service.lock().await.take() {
                    active.shutdown().await;
                }
            });
        }
    }
}
#[derive(Deserialize)]
#[serde(
    tag = "operation",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Request {
    Status,
    Apply {
        enabled: bool,
        no_key: bool,
        port: u16,
        address: String,
    },
    Stop,
    Rotate,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    running: bool,
    enabled: bool,
    no_key: bool,
    port: u16,
    key: String,
    urls: Vec<String>,
    interfaces: Vec<String>,
    bind_address: String,
    paired_clients: usize,
    error: String,
}
fn interfaces() -> Vec<String> {
    let mut rows: Vec<_> = NetworkInterface::show()
        .unwrap_or_default()
        .into_iter()
        .flat_map(|adapter| adapter.addr.into_iter())
        .filter_map(|row| match row.ip() {
            IpAddr::V4(ip) if lan_web::allows_address(ip) && !ip.is_loopback() => Some(ip),
            _ => None,
        })
        .collect();
    rows.sort_unstable();
    rows.dedup();
    rows.push(Ipv4Addr::LOCALHOST);
    rows.into_iter().map(|ip| ip.to_string()).collect()
}
fn assets(app: &AppHandle) -> Assets {
    let resolver = app.asset_resolver();
    let known: HashSet<_> = resolver
        .iter()
        .map(|(key, _)| key.trim_start_matches('/').to_owned())
        .collect();
    Arc::new(move |key| {
        if !known.contains(key) {
            return None;
        }
        let asset = resolver.get(key.to_owned())?;
        let mut bytes = asset.bytes().to_vec();
        if key == "src/index.html" {
            let index = std::str::from_utf8(&bytes).ok()?;
            bytes = index
                .lines()
                .filter(|line| !line.contains("src=\"core/host/tauri-"))
                .collect::<Vec<_>>()
                .join("\n")
                .into_bytes();
        }
        Some((bytes, asset.mime_type().to_owned()))
    })
}
#[tauri::command]
pub async fn lan_web_service(
    app: AppHandle,
    window: WebviewWindow,
    lan: State<'_, LanWeb>,
    request: Request,
) -> Result<Status, String> {
    local_main(&window)?;
    let mut active = lan.service.lock().await;
    local_main(&window)?;
    if lan.retired.load(Ordering::Acquire) {
        return Err("主窗口已关闭。".into());
    }
    let addresses = interfaces();
    let mut error = String::new();
    match request {
        Request::Status => (),
        Request::Stop => {
            if let Some(old) = active.take() {
                old.shutdown().await;
            }
        }
        Request::Rotate => {
            if let Some(s) = active.as_ref() {
                s.rotate()?;
            }
        }
        Request::Apply {
            enabled,
            no_key,
            port,
            address,
        } => {
            if !(1024..=65535).contains(&port) || !addresses.contains(&address) {
                return Err("请选择当前电脑的局域网地址和有效端口。".into());
            }
            if let Some(old) = active.take() {
                old.shutdown().await;
            }
            if enabled {
                let ip = address
                    .parse::<Ipv4Addr>()
                    .map_err(|_| "无效的 IPv4 地址。")?;
                match Service::start(ip, port, no_key, assets(&app)).await {
                    Ok(s)
                        if !lan.retired.load(Ordering::Acquire) && local_main(&window).is_ok() =>
                    {
                        *active = Some(s)
                    }
                    Ok(s) => {
                        s.shutdown().await;
                        return Err("主窗口已关闭。".into());
                    }
                    Err(e) => error = e,
                }
            }
        }
    }
    let (key, paired_clients) = active.as_ref().map(Service::status).unwrap_or_default();
    Ok(Status {
        running: active.is_some(),
        enabled: active.is_some(),
        no_key: active.as_ref().is_some_and(|s| s.open_access),
        port: active.as_ref().map(|s| s.port).unwrap_or(45910),
        key,
        paired_clients,
        urls: active
            .as_ref()
            .map(|s| vec![format!("http://{}:{}/", s.address, s.port)])
            .unwrap_or_default(),
        bind_address: active
            .as_ref()
            .map(|s| s.address.to_string())
            .unwrap_or_default(),
        interfaces: addresses,
        error,
    })
}
