// Main bundled document only; no URLs, filesystem paths or arbitrary scripts.
use crate::{local_main, activity_windows::ActivityWindows, plugin_install::{InstalledPlugins,HotBegin}};
use tauri::{AppHandle,State,WebviewWindow};

#[tauri::command]
pub fn plugin_hot_scope(window:WebviewWindow,installed:State<'_,InstalledPlugins>)->Result<String,String>{
    local_main(&window)?;
    if !cfg!(windows){return Err("此宿主暂不支持插件热更新。".into());}
    installed.hot_scope()
}

#[tauri::command]
pub fn plugin_hot_begin(app:AppHandle,window:WebviewWindow,
    installed:State<'_,InstalledPlugins>,windows:State<'_,ActivityWindows>,
    id:String,version:String,expected_script_base:String,document_token:String)->Result<HotBegin,String>{
    local_main(&window)?;
    if !cfg!(windows){return Err("此宿主暂不支持插件热更新。".into());}
    let root=crate::plugin_stage_ipc::installed_dir(&app)?;
    let builtins=include_str!(concat!(env!("OUT_DIR"),"/tauri-builtin-plugin-ids.txt"))
        .lines().map(str::to_owned).collect();
    windows.with_plugin_hot_idle(&id,||installed.hot_begin(&root,&builtins,&id,&version,&expected_script_base,&document_token))
}

#[tauri::command]
pub fn plugin_hot_finish(app:AppHandle,window:WebviewWindow,
    installed:State<'_,InstalledPlugins>,ticket:String,keep:bool,document_token:String)->Result<bool,String>{
    local_main(&window)?;
    if !cfg!(windows){return Err("此宿主暂不支持插件热更新。".into());}
    let root=crate::plugin_stage_ipc::installed_dir(&app)?;
    let builtins=include_str!(concat!(env!("OUT_DIR"),"/tauri-builtin-plugin-ids.txt"))
        .lines().map(str::to_owned).collect();
    installed.hot_finish(&root,&builtins,&ticket,keep,&document_token)
}
