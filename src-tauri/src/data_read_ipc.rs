use crate::{data_read::{DataReads, PickerFile, CHUNK_BYTES, EXTENSIONS}, local_main};
use base64::{engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD}, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{path::Path, sync::atomic::{AtomicBool, Ordering}};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

type Result<T> = std::result::Result<T, String>;

#[derive(Default)]
pub struct DataPickerBusy(AtomicBool);
struct PickerGuard<'a>(&'a AtomicBool);
impl Drop for PickerGuard<'_> {
    fn drop(&mut self) { self.0.store(false, Ordering::Release); }
}

fn local_data(window: &WebviewWindow) -> Result<()> {
    local_main(window).map_err(|_| "数据文件只能由 DKDS 主窗口读取。".to_string())?;
    if !cfg!(windows) {
        return Err("原生数据导入目前仅在 Windows Tauri 预览版开放。".into());
    }
    Ok(())
}

fn token() -> Result<String> {
    let mut nonce = [0u8; 24];
    getrandom::fill(&mut nonce).map_err(|_| "无法建立随机数据读取许可。".to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(nonce))
}

fn source_key(path: &Path) -> String {
    // Stable display/provenance identity, deliberately not a read capability.
    let stable = path.to_string_lossy();
    let stable = if cfg!(windows) { stable.to_lowercase() } else { stable.into_owned() };
    format!("{:x}", Sha256::digest(stable.as_bytes()))
}

// Folder imports must preserve the same stable provenance on both desktop
// hosts. Electron canonicalizes a drive path without Windows' verbatim prefix;
// keep historical single-file keys unchanged.
fn folder_source_key(path:&Path)->String{
    let raw=path.to_string_lossy();
    let stable=if cfg!(windows){raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_lowercase()}else{raw.into_owned()};
    format!("{:x}",Sha256::digest(stable.as_bytes()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickerItem {
    grant: String,
    source_key: String,
    name: String,
    size: u64,
}
impl From<PickerFile> for PickerItem {
    fn from(item: PickerFile) -> Self {
        Self { grant: item.grant, source_key: item.source_key, name: item.name, size: item.size }
    }
}

#[tauri::command]
pub async fn data_pick_files(
    app: AppHandle,
    window: WebviewWindow,
    data: State<'_, DataReads>,
    busy: State<'_, DataPickerBusy>,
) -> Result<Vec<PickerItem>> {
    local_data(&window)?;
    let flag = &busy.inner().0;
    if flag.swap(true, Ordering::AcqRel) {
        return Err("数据文件选择窗口已经打开。".into());
    }
    let _guard = PickerGuard(flag);
    let picked = app.dialog().file()
        .set_parent(&window)
        .set_title("选择本地数据文件")
        .add_filter("数据 / 文本", EXTENSIONS)
        .blocking_pick_files();
    let Some(picked) = picked else { return Ok(Vec::new()); };
    local_data(&window)?;
    let paths = picked.into_iter().map(|file| file.into_path()
        .map_err(|_| "无法使用此位置。请选择本地普通数据文件。".to_string()))
        .collect::<Result<Vec<_>>>()?;
    let data = data.inner().clone();
    let owner = window.label().to_string();
    let selected = {
        let data = data.clone();
        let owner = owner.clone();
        tauri::async_runtime::spawn_blocking(move || data.accept_picks(&owner, paths, token, source_key))
            .await.map_err(|_| "无法登记所选数据文件。".to_string())??
    };
    if let Err(error) = local_data(&window) {
        for item in &selected { let _ = data.release_pick(&owner, &item.grant); }
        return Err(error);
    }
    Ok(selected.into_iter().map(Into::into).collect())
}

#[derive(Serialize)]
pub struct FolderSelection {grant:String,total:usize,skipped:usize}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct FolderItem {index:usize,source_key:String,name:String,size:u64}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct FolderPage {offset:usize,total:usize,next_offset:Option<usize>,rows:Vec<FolderItem>}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FolderPageRequest {grant:String,offset:usize,limit:usize}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FolderEntryRequest {grant:String,index:usize}

#[tauri::command]
pub async fn data_pick_folder(app:AppHandle,window:WebviewWindow,data:State<'_,DataReads>,busy:State<'_,DataPickerBusy>)->Result<Option<FolderSelection>>{
    local_data(&window)?;
    let flag=&busy.inner().0;
    if flag.swap(true,Ordering::AcqRel){return Err("数据文件选择窗口已经打开。".into());}
    let _guard=PickerGuard(flag);
    let Some(picked)=app.dialog().file().set_parent(&window).set_title("选择本地数据文件夹").blocking_pick_folder()else{return Ok(None);};
    local_data(&window)?;
    let path=picked.into_path().map_err(|_|"请选择本地数据文件夹。".to_string())?;
    let data=data.inner().clone();let owner=window.label().to_owned();
    let selected={let data=data.clone();let owner=owner.clone();tauri::async_runtime::spawn_blocking(move||data.accept_folder(&owner,path,token()?,folder_source_key)).await.map_err(|_|"无法登记数据文件夹。")??};
    if let Err(error)=local_data(&window){let _=data.release_folder(&owner,&selected.grant);return Err(error);}
    Ok(Some(FolderSelection{grant:selected.grant,total:selected.total,skipped:selected.skipped}))
}
#[tauri::command]
pub async fn data_folder_page(window:WebviewWindow,data:State<'_,DataReads>,request:FolderPageRequest)->Result<FolderPage>{
    local_data(&window)?;
    let page=data.folder_page(window.label(),&request.grant,request.offset,request.limit)?;
    Ok(FolderPage{offset:page.offset,total:page.total,next_offset:page.next_offset,rows:page.rows.into_iter().map(|x|FolderItem{index:x.index,source_key:x.source_key,name:x.name,size:x.size}).collect()})
}
#[tauri::command]
pub async fn data_folder_read_open(window:WebviewWindow,data:State<'_,DataReads>,request:FolderEntryRequest)->Result<DataSession>{
    local_data(&window)?;
    let owner=window.label().to_owned();let data=data.inner().clone();
    let row=tauri::async_runtime::spawn_blocking(move||data.open_folder_entry(&owner,&request.grant,request.index,token()?,token()?)).await.map_err(|_|"无法打开文件夹中的数据文件。")??;
    Ok(DataSession{token:row.token,name:row.name,size:row.size,max_chunk_bytes:CHUNK_BYTES})
}
#[tauri::command]
pub async fn data_release_folder(window:WebviewWindow,data:State<'_,DataReads>,request:GrantRequest)->Result<bool>{
    local_data(&window)?;
    data.release_folder(window.label(),&request.grant)
}

#[derive(Debug, Serialize)]
pub struct PdfReference {
    name: String,
    size: u64,
}

fn pdf_reference_metadata(path: &Path) -> Result<Option<PdfReference>> {
    if !path.extension().and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
    {
        return Ok(None);
    }
    let stat = match std::fs::metadata(path) {
        Ok(stat) if stat.is_file() => stat,
        Ok(_) => return Ok(None),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("无法读取所选 PDF 的文件元数据。".into()),
    };
    let Some(name) = path.file_name() else { return Ok(None); };
    Ok(Some(PdfReference { name: name.to_string_lossy().into_owned(), size: stat.len() }))
}

#[tauri::command]
pub async fn data_pick_pdf_reference(
    app: AppHandle,
    window: WebviewWindow,
    busy: State<'_, DataPickerBusy>,
) -> Result<Option<PdfReference>> {
    local_data(&window)?;
    let flag = &busy.inner().0;
    if flag.swap(true, Ordering::AcqRel) {
        return Err("数据文件选择窗口已经打开。".into());
    }
    let _guard = PickerGuard(flag);
    let picked = app.dialog().file()
        .set_parent(&window)
        .set_title("选择 PDF 文档引用")
        .add_filter("PDF", &["pdf"])
        .blocking_pick_file();
    let Some(picked) = picked else { return Ok(None); };
    local_data(&window)?;
    let path = picked.into_path().map_err(|_| "无法使用所选文件位置。".to_string())?;
    let selected = tauri::async_runtime::spawn_blocking(move || pdf_reference_metadata(&path))
        .await.map_err(|_| "无法读取所选 PDF 的文件元数据。".to_string())??;
    local_data(&window)?;
    Ok(selected)
}

#[cfg(test)]
mod pdf_reference_tests {
    use super::pdf_reference_metadata;
    use std::{fs, io};

    #[test]
    fn selected_pdf_returns_only_metadata_without_parsing_contents() -> io::Result<()> {
        let root = std::env::temp_dir().join(format!("dkds-pdf-reference-{}", std::process::id()));
        fs::create_dir(&root)?;
        let result = (|| {
            let path = root.join("测量.PDF");
            fs::write(&path, b"not even PDF bytes")?;
            let value = pdf_reference_metadata(&path).unwrap().unwrap();
            assert_eq!(serde_json::to_value(value).unwrap(), serde_json::json!({
                "name":"测量.PDF", "size":18
            }));
            assert!(pdf_reference_metadata(&root.join("missing.pdf")).unwrap().is_none());
            let folder = root.join("folder.pdf");
            fs::create_dir(&folder)?;
            assert!(pdf_reference_metadata(&folder).unwrap().is_none());
            let wrong_type = root.join("wrong.txt");
            fs::write(&wrong_type, b"%PDF")?;
            assert!(pdf_reference_metadata(&wrong_type).unwrap().is_none());
            Ok(())
        })();
        let _ = fs::remove_dir_all(root);
        result
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GrantRequest { grant: String }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataSession { token: String, name: String, size: u64, max_chunk_bytes: u64 }

#[tauri::command]
pub async fn data_read_open(window: WebviewWindow, data: State<'_, DataReads>, request: GrantRequest) -> Result<DataSession> {
    local_data(&window)?;
    let owner = window.label().to_string();
    let data = data.inner().clone();
    let row = tauri::async_runtime::spawn_blocking(move || data.open(&owner, &request.grant, token()?))
        .await.map_err(|_| "无法打开数据读取会话。".to_string())??;
    Ok(DataSession { token: row.token, name: row.name, size: row.size, max_chunk_bytes: CHUNK_BYTES })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChunkRequest { token: String, offset: u64, length: u64 }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataChunk {
    token: String, offset: u64, next_offset: u64, size: u64, bytes_read: u64, eof: bool, base64: String,
}

#[tauri::command]
pub async fn data_read_chunk(window: WebviewWindow, data: State<'_, DataReads>, request: ChunkRequest) -> Result<DataChunk> {
    local_data(&window)?;
    let owner = window.label().to_string();
    let data = data.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let row = data.read(&owner, &request.token, request.offset, request.length)?;
        let bytes_read = row.bytes.len() as u64;
        let next_offset = request.offset + bytes_read;
        Ok(DataChunk { token: request.token, offset: request.offset, next_offset, size: row.size,
            bytes_read, eof: next_offset >= row.size, base64: STANDARD.encode(row.bytes) })
    }).await.map_err(|_| "无法读取数据分块。".to_string())?
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TokenRequest { token: String }

#[tauri::command]
pub async fn data_read_close(window: WebviewWindow, data: State<'_, DataReads>, request: TokenRequest) -> Result<bool> {
    local_data(&window)?;
    data.close(window.label(), &request.token)
}

#[tauri::command]
pub async fn data_release_pick(window: WebviewWindow, data: State<'_, DataReads>, request: GrantRequest) -> Result<bool> {
    local_data(&window)?;
    data.release_pick(window.label(), &request.grant)
}

#[cfg(all(test,windows))]
mod folder_source_key_tests{
 use super::*;
 #[test]
 fn folder_drive_key_matches_electron_without_changing_single_file_keys(){
  let ordinary=Path::new(r"D:\data\row.csv");
  let verbatim=Path::new(r"\\?\D:\DATA\ROW.CSV");
  let expected="adfc1730966bacf877f8cd1effc1b3b7339eceaeccbe446041e571892fa3bf91";
  assert_eq!(folder_source_key(ordinary),expected);
  assert_eq!(folder_source_key(verbatim),expected);
  assert_ne!(source_key(ordinary),source_key(verbatim));
 }
}
