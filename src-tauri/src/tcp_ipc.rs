use crate::{tcp_routes::Open,tcp_runtime::{Exchange,TcpRuntime},local_main};
use serde::Deserialize;
use serde_json::Value;
use tauri::{Manager,WebviewWindow};

fn scope(window:&WebviewWindow)->Result<String,String>{
    #[cfg(all(windows,feature="top-ci"))]
    if crate::main_hot_fixture::rights_denied(window.app_handle(),window){return Err("Main hot staged or preview owner has no native data/device rights".into());}
    #[cfg(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater"))]
    if crate::main_hot_product_fixture::rights_denied(window.app_handle(),window){return Err("Main hot staged or preview owner has no native data/device rights".into());}
    if !cfg!(windows){return Err("Native TCP is currently available on Windows.".into());}
    if window.label()=="main"{local_main(window)?;}else{crate::activity_windows::validate_tcp_child(window)?;}
    // Capability IDs are random and issued by this one host process. Main and
    // its live dedicated workspace use the same existing TCP broker.
    Ok("desktop".into())
}

#[tauri::command]
pub async fn tcp_open(window:WebviewWindow,request:Open)->Result<Value,String>{
    let scope=scope(&window)?;
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::Tcp)?;
    #[cfg(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater"))]
    crate::main_hot_product_fixture::record_device_operation(window.app_handle());
    let app=window.app_handle().clone();
    #[cfg(any(feature="top-ci",feature="dkts-shadow-ci"))]
    let fixture=Some(app.state::<crate::device_fixture::Fixture>().peer());
    #[cfg(not(any(feature="top-ci",feature="dkts-shadow-ci")))]
    let fixture=None;
    tauri::async_runtime::spawn_blocking(move||app.state::<TcpRuntime>().open(scope,request,fixture))
        .await.map_err(|_|"TCP connection worker failed.".to_owned())?
}

#[tauri::command]
pub async fn tcp_exchange(window:WebviewWindow,request:Exchange)->Result<Value,String>{
    let scope=scope(&window)?;
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::Tcp)?;
    #[cfg(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater"))]
    crate::main_hot_product_fixture::record_device_operation(window.app_handle());
    let app=window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move||app.state::<TcpRuntime>().exchange(&scope,request))
        .await.map_err(|_|"TCP exchange worker failed.".to_owned())?
}

#[derive(Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Close{session_id:String}

#[tauri::command]
pub async fn tcp_close(window:WebviewWindow,request:Close)->Result<bool,String>{
    let scope=scope(&window)?;
    #[cfg(all(windows,any(feature="top-ci",all(target_arch="x86_64",feature="official-hot-main"))))]
    let _connectivity_admission=crate::connectivity_hot_idle::hosted_admit(&window,crate::connectivity_hot_idle::Operation::Tcp)?;
    #[cfg(all(windows,target_arch="x86_64",feature="top-ci",feature="preview-updater"))]
    crate::main_hot_product_fixture::record_device_operation(window.app_handle());
    window.state::<TcpRuntime>().close(&scope,&request.session_id)
}
