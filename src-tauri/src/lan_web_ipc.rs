use crate::{
    lan_web::{self, Assets, Service},
    lan_project_owner::ProjectOwner,
    local_main,
};
use network_interface::{NetworkInterface, NetworkInterfaceConfig};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    net::{IpAddr, Ipv4Addr},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tauri::{AppHandle, Manager, State, WebviewWindow};

#[derive(Default)]
pub struct LanWeb {
    service: Arc<tokio::sync::Mutex<Option<Service>>>,
    retired: AtomicBool,
    project_pair_epoch: AtomicU64,
    project_owner: Mutex<ProjectOwner>,
}
impl LanWeb {
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="preview-updater"))))]
    pub(crate) fn hot_zero_other(&self)->Result<u32,String>{
        let service=self.service.try_lock().map_err(|_|"Native LAN service transition not idle")?;
        Ok(service.is_some() as u32)
    }
    #[cfg(all(windows, target_arch="x86_64", feature="preview-updater"))]
    pub fn with_update_idle<T>(&self, f: impl FnOnce()->Result<T,String>) -> Result<T,String> {
        let _service = self.service.try_lock().map_err(|_|"局域网服务正在变更。".to_owned())?;
        f()
    }

    fn project_owner_enabled() -> bool {
        std::env::var_os("DKDS_EXPERIMENTAL_LAN_CURRENT_PROJECT").as_deref()
            == Some(std::ffi::OsStr::new("1"))
    }
    pub fn project_navigation_started(&self) {
        if !Self::project_owner_enabled() {
            return;
        }
        if let Ok(mut owner) = self.project_owner.lock() {
            if !self.retired.load(Ordering::Acquire) {
                owner.navigation_started();
            }
        }
    }
    pub fn project_navigation_finished(&self) {
        // No challenge is handed to JS in this slice and there is no project
        // route. Before delivering any challenge, the next opt-in bridge
        // must bind it to the live document instance (including reloads).
        if Self::project_owner_enabled() {
            if let Ok(mut owner) = self.project_owner.lock() {
                if !self.retired.load(Ordering::Acquire) {
                    let _ = owner.navigation_finished();
                }
            }
        }
    }
    fn revoke_project_transport(&self) {
        self.project_pair_epoch.fetch_add(1, Ordering::AcqRel);
        if let Ok(mut owner) = self.project_owner.lock() {
            owner.revoke_transport();
        }
    }
    pub fn retire(&self) {
        self.retired.store(true, Ordering::Release);
        if let Ok(mut owner) = self.project_owner.lock() {
            owner.destroyed();
        }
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
    StartPrivateProjectTransport { port:u16, login:String },
    Stop,
    Rotate,
    Open,
    PrepareCurrentProject,
    ShareCurrentProject,
    SharePublicProjectTables,
    StopCurrentProject,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    running: bool,
    enabled: bool,
    can_open_browser: bool,
    supports_current_project: bool,
    can_share_current_project: bool,
    can_share_public_project_tables: bool,
    sharing_current_project: bool,
    private_project_transport: bool,
    can_start_private_project_transport: bool,
    private_project_link_copied: bool,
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
#[cfg(windows)]
fn open_browser(url: &str) -> Result<(), String> {
    use windows::{
        core::{w, PCWSTR},
        Win32::{
            System::Com::{
                CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
            },
            UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        },
    };
    // A single internally derived HTTP URL, not a shell command or an IPC argument.
    let url: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)
            .ok()
            .map_err(|_| "无法初始化 Windows 浏览器打开操作。".to_owned())?;
        let result = ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(url.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        );
        CoUninitialize();
        if result.0 as isize <= 32 {
            return Err("Windows 未能打开默认浏览器。".into());
        }
    }
    Ok(())
}
#[cfg(not(windows))]
fn open_browser(_url: &str) -> Result<(), String> {
    Err("当前桌面平台尚不支持打开默认浏览器。".into())
}
#[cfg(windows)]
fn reviewed_tailscale_build()->Option<&'static str>{
    // Provided only by a reviewed package build after the exact Windows
    // Tailscale binary passes daemon reads and HTTPS spoofing acceptance.
    option_env!("DKDS_VERIFIED_TAILSCALE_WINDOWS_BUILD")
      .filter(|v|!v.is_empty()&&v.len()<=128)
}
#[cfg(windows)]
async fn approve_private_transport(app:&AppHandle, window:&WebviewWindow,login:&str)->bool{
    use tauri_plugin_dialog::{DialogExt,MessageDialogButtons,MessageDialogKind};
    let (tx,rx)=tokio::sync::oneshot::channel();
    app.dialog().message(format!("允许 Tailnet 账号 {login} 通过已配置的 Tailscale 私有 HTTPS 配对，配对有效期最多 8 小时。配对后仍需在桌面端确认共享项目；单次项目共享有效期最多 2 小时。确认共享时，私有项目链接会复制到系统剪贴板；剪贴板历史或同步可能保留该链接。"))
        .parent(window).title("开启私有项目分享").kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::YesNo).show(move |answer|{let _=tx.send(answer);});
    rx.await.unwrap_or(false)
}

#[tauri::command]
pub async fn lan_web_service(
    app: AppHandle,
    window: WebviewWindow,
    lan: State<'_, LanWeb>,
    request: Request,
) -> Result<Status, String> {
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::Other)?;
    local_main(&window)?;
    let mut private_project_link_copied=false;
    if let Request::StartPrivateProjectTransport{port,login}=&request {
        #[cfg(not(windows))]
        {let _=(port,login);return Err("只支持已核验的 Windows Tailscale 私有分享。".into());}
        #[cfg(windows)]
        {
            let version=reviewed_tailscale_build().ok_or("此版本未启用经过核验的 Windows Tailscale 私有分享。")?;
            if !crate::lan_project_native::mirror_selected()||*port<1024||login.is_empty()||login.len()>256||
                !login.bytes().all(|b|b.is_ascii_graphic()&&b!=b','){
                return Err("请启用项目镜像并填写有效的 Tailnet 账号和端口。".into());
            }
            let epoch=lan.project_pair_epoch.load(Ordering::Acquire);
            if lan.service.lock().await.is_some(){return Err("请先停止当前网页服务。".into());}
            if !approve_private_transport(&app,&window,login).await{return Err("未开启私有分享。".into());}
            local_main(&window)?;
            let service=Service::start_private(*port,login.clone(),version).await?;
            let mut locked=lan.service.lock().await;
            if locked.is_some()||lan.retired.load(Ordering::Acquire)||local_main(&window).is_err()||
                  lan.project_pair_epoch.load(Ordering::Acquire)!=epoch {
                service.shutdown().await;
                return Err("本机分享状态已变更，请重试。".into());
            }
            *locked=Some(service);
        }
    }
    if matches!(&request, Request::PrepareCurrentProject) {
        #[cfg(windows)]
        {
            let epoch = {
                let active=lan.service.lock().await;
                if !active.as_ref().is_some_and(|s| !s.open_access) {
                    return Err("请先开启需要配对的局域网服务。".into());
                }
                lan.project_pair_epoch.load(Ordering::Acquire)
            };
            crate::lan_project_native::prepare(&app,&window,|| {
                !lan.retired.load(Ordering::Acquire) && epoch==lan.project_pair_epoch.load(Ordering::Acquire)
            }).await?;
        }
        #[cfg(not(windows))]
        return Err("当前平台未支持准备当前项目共享。".into());
    }
    if matches!(&request, Request::ShareCurrentProject|Request::SharePublicProjectTables) {
        #[cfg(windows)]
        let whole_project=matches!(&request, Request::SharePublicProjectTables);
        #[cfg(windows)]
        {
            let (session, epoch)={
                let active=lan.service.lock().await;
                let session=active.as_ref().and_then(Service::project_session)
                    .ok_or("请先用默认浏览器配对本机 127.0.0.1 服务（仅一个已配对浏览器）。")?;
                (session,lan.project_pair_epoch.load(Ordering::Acquire))
            };
            let pairing_current=||!lan.retired.load(Ordering::Acquire)&&epoch==lan.project_pair_epoch.load(Ordering::Acquire);
            if let Some(read)=crate::lan_project_native::open_view(&app,&window,pairing_current,whole_project).await? {
                let locked=lan.service.lock().await;
                local_main(&window)?;
                let Some(service)=locked.as_ref().filter(|s|pairing_current()&&s.project_session().as_deref()==Some(&session))
                else {return Err("当前浏览器配对已变更。".into());};
                let mut url=service.approve_project(&session,read)?;
                if whole_project {url.push_str("&mode=project");}
                if service.is_private_https(){
                    // Copy for the already-paired device; do not start a second
                    // session in the desktop host's browser.
                    use tauri_plugin_clipboard_manager::ClipboardExt;
                    if app.clipboard().write_text(url).is_err(){
                        service.revoke_project();
                        return Err("无法将私有项目链接复制到本机剪贴板。".into());
                    }
                    private_project_link_copied=true;
                }else if let Err(error)=open_browser(&url) {
                    service.revoke_project();
                    return Err(error);
                }
            }
        }
        #[cfg(not(windows))]
        return Err("当前平台不支持本机工程共享。".into());
    }
    let mut active = lan.service.lock().await;
    local_main(&window)?;
    if lan.retired.load(Ordering::Acquire) {
        return Err("主窗口已关闭。".into());
    }
    let addresses = interfaces();
    let mut error = String::new();
    match request {
        Request::Status | Request::PrepareCurrentProject | Request::ShareCurrentProject | Request::SharePublicProjectTables | Request::StartPrivateProjectTransport{..} => (),
        Request::StopCurrentProject => {
            lan.revoke_project_transport();
            #[cfg(windows)]
            crate::lan_project_native::revoke(&app);
            if let Some(service)=active.as_ref(){service.revoke_project();}
        }
        Request::Open => {
            let service=active.as_ref().ok_or("局域网网页服务未启动。")?;
            if service.is_private_https(){return Err("请在另一台已连接 Tailnet 的设备上配对。".into());}
            let url=service.browser_url()?;
            open_browser(&url)?;
        }
        Request::Stop => {
            lan.revoke_project_transport();
            #[cfg(windows)]
            crate::lan_project_native::revoke(&app);
            if let Some(old) = active.take() {
                old.shutdown().await;
            }
        }
        Request::Rotate => {
            lan.revoke_project_transport();
            #[cfg(windows)]
            crate::lan_project_native::revoke(&app);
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
            lan.revoke_project_transport();
            #[cfg(windows)]
            crate::lan_project_native::revoke(&app);
            if let Some(old) = active.take() {
                old.shutdown().await;
            }
            if enabled {
                let ip = address
                    .parse::<Ipv4Addr>()
                    .map_err(|_| "无效的 IPv4 地址。")?;
                #[cfg(windows)]
                let scoped=crate::lan_project_native::mirror_selected();
                #[cfg(not(windows))]
                let scoped=false;
                let started=if scoped {
                    Service::start_for_scope(ip,port,no_key,assets(&app)).await
                } else {
                    Service::start(ip,port,no_key,assets(&app)).await
                };
                match started {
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
        running: active.as_ref().is_some_and(|s|s.browser_url().is_ok()),
        enabled: active.as_ref().is_some_and(|s|s.browser_url().is_ok()),
        can_open_browser: cfg!(windows)&&!active.as_ref().is_some_and(Service::is_private_https),
        #[cfg(windows)]
        supports_current_project: crate::lan_project_native::mirror_selected(),
        #[cfg(not(windows))]
        supports_current_project: false,
        can_share_current_project: active.as_ref().is_some_and(Service::project_transport_available),
        #[cfg(windows)]
        can_share_public_project_tables: crate::lan_project_native::project_wide_selected()&&active.as_ref().is_some_and(Service::project_transport_available),
        #[cfg(not(windows))]
        can_share_public_project_tables: false,
        private_project_link_copied,
        private_project_transport:active.as_ref().is_some_and(Service::is_private_https),
        #[cfg(windows)]
        can_start_private_project_transport:reviewed_tailscale_build().is_some()&&crate::lan_project_native::mirror_selected(),
        #[cfg(not(windows))]
        can_start_private_project_transport:false,
        sharing_current_project: active.as_ref().is_some_and(Service::project_active),
        no_key: active.as_ref().is_some_and(|s| s.open_access),
        port: active.as_ref().map(|s| s.port).unwrap_or(45910),
        key,
        paired_clients,
        urls: active
            .as_ref()
            .and_then(|s|s.browser_url().ok()).map(|url|vec![url])
            .unwrap_or_default(),
        bind_address: active
            .as_ref()
            .map(|s| s.address.to_string())
            .unwrap_or_default(),
        interfaces: addresses,
        error,
    })
}

#[cfg(all(test, windows))]
mod native_browser_open_proof {
    use super::*;
    use std::{sync::Mutex, time::Duration};

    #[tokio::test(flavor = "current_thread")]
    #[ignore = "opens the default browser only on a disposable GitHub-hosted Windows runner"]
    async fn receives_browser_navigation() {
        assert_eq!(std::env::var("GITHUB_ACTIONS").as_deref(), Ok("true"));
        assert_eq!(
            std::env::var("RUNNER_ENVIRONMENT").as_deref(),
            Ok("github-hosted")
        );
        assert_eq!(
            std::env::var("DKDS_TAURI_LAN_NATIVE_OPEN_PROOF").as_deref(),
            Ok("1")
        );

        let mut random = [0u8; 16];
        getrandom::fill(&mut random).expect("fixture nonce");
        let token: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
        let witness = format!("native-open-{token}.svg");
        let witness_asset = format!("src/{witness}");
        let landing = format!(
            "<!doctype html><meta charset=utf-8><title>DKDS LAN Open proof</title><img src=\"{witness}\">"
        );
        let (tx, rx) = tokio::sync::oneshot::channel();
        let pending = Mutex::new(Some(tx));
        let assets: Assets = Arc::new(move |key| match key {
            "src/index.html" => Some((landing.as_bytes().to_vec(), "text/html".into())),
            _ if key == witness_asset => {
                if let Some(tx) = pending.lock().expect("fixture witness mutex").take() {
                    let _ = tx.send(());
                }
                Some((
                    b"<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>".to_vec(),
                    "image/svg+xml".into(),
                ))
            }
            _ => None,
        });
        // A random-port loopback server with only two inert fixture assets.
        // Root redirects to /app/, and the nonce is published only within its HTML.
        let service = Service::start(Ipv4Addr::LOCALHOST, 0, true, assets)
            .await
            .expect("start isolated LAN fixture");
        let url = service.browser_url().expect("active owned loopback URL");
        assert_eq!(url, format!("http://127.0.0.1:{}/", service.port));
        let opened = tokio::task::spawn_blocking(move || open_browser(&url));
        let observed = tokio::time::timeout(Duration::from_secs(35), async {
            opened.await.expect("native opener task")?;
            rx.await
                .map_err(|_| "browser did not fetch the navigation witness".to_owned())
        })
        .await;
        service.shutdown().await;
        observed
            .expect("default browser did not request the exact fixture GET within 35 seconds")
            .expect("default browser open or witness failed");
        println!("PASS Windows native LAN browser opener: exact fixture asset GET observed");
    }
}
