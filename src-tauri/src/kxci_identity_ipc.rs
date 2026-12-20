use crate::{kxci_identity,local_main};
use serde::{Serialize,Deserialize};
use std::{net::SocketAddrV4,sync::{Mutex,atomic::{AtomicBool,Ordering}}};
use tauri::{Manager,State,WebviewWindow};
use tauri_plugin_dialog::{DialogExt,MessageDialogButtons,MessageDialogKind};

#[derive(Default)]
pub struct IdentityProbe {endpoint:Mutex<Option<SocketAddrV4>>,busy:AtomicBool}
struct Clear<'a>(&'a AtomicBool);
impl Drop for Clear<'_>{fn drop(&mut self){self.0.store(false,Ordering::Release);}}

#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct ProbeRequest {endpoint:String}

#[derive(Serialize)]
pub struct Found {endpoint:String,#[serde(flatten)] identity:kxci_identity::Identity}

#[tauri::command]
pub async fn device_identify(
    window:WebviewWindow,state:State<'_,IdentityProbe>,request:ProbeRequest,
)->Result<Option<Found>,String>{
    local_main(&window)?;
    if !cfg!(windows){return Err("只读设备识别仅在 Windows Tauri 预览开放。".into());}
    let state=state.inner();
    if state.busy.swap(true,Ordering::AcqRel){return Err("已在识别设备，请稍候。".into());}
    let _clear=Clear(&state.busy);
    let endpoint=kxci_identity::parse_target(&request.endpoint)?;
    let app=window.app_handle().clone();
    #[cfg(feature="top-ci")]
    let fixture_only={
        use std::net::SocketAddr;
        let fixture=app.state::<crate::device_fixture::Fixture>();
        if fixture.peer()!=SocketAddr::V4(endpoint){return Err("验收版本只能连接本机模拟器。".into());}
        true
    };
    #[cfg(not(feature="top-ci"))]
    let fixture_only=false;
    if !fixture_only&&!kxci_identity::allowed_target(*endpoint.ip()) {
        return Err("此预览只接受局域网、链路本地或 Tailnet IPv4 设备地址。".into());
    }
    if !fixture_only&&*state.endpoint.lock().map_err(|_|"设备状态不可用。")?!=Some(endpoint) {
        if !app.dialog().message(format!("向 {endpoint} 发一次只读身份查询？不会开启输出、修改参数或开始测量。更换地址时才需要重新确认。"))
            .title("识别 Keithley 4200A").parent(&window).kind(MessageDialogKind::Info)
            .buttons(MessageDialogButtons::OkCancel).blocking_show(){return Ok(None);}
        *state.endpoint.lock().map_err(|_|"设备状态不可用。")?=Some(endpoint);
    }
    local_main(&window)?;
    let identity=tauri::async_runtime::spawn_blocking(move||kxci_identity::query(endpoint))
        .await.map_err(|_|"设备识别任务异常。".to_owned())??;
    Ok(Some(Found{endpoint:endpoint.to_string(),identity}))
}
