use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use std::{fs, io::Write, path::Path};
use tauri::{AppHandle, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tempfile::NamedTempFile;

const MAX_BYTES: usize = 64 * 1024 * 1024;
const TEXT: &[&str] = &["csv", "tsv", "txt", "json", "svg", "md"];
const BINARY: &[&str] = &["png", "jpg", "jpeg", "webp", "pdf", "zip"];
type Result<T> = std::result::Result<T, String>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExportRequest {
    default_name: String,
    format: String,
    content: String,
}

fn extension(name: &str) -> Option<String> {
    Path::new(name).extension()?.to_str().map(str::to_ascii_lowercase)
}

fn export_body(request: &ExportRequest) -> Result<(String, Vec<u8>)> {
    let ext = extension(&request.default_name).ok_or("A supported export extension is required.")?;
    let payload = match request.format.as_str() {
        "text" if TEXT.contains(&ext.as_str()) && request.content.len() <= MAX_BYTES => request.content.as_bytes().to_vec(),
        "base64" if BINARY.contains(&ext.as_str()) && request.content.len() <= (MAX_BYTES + 2) / 3 * 4 =>
            STANDARD.decode(&request.content).map_err(|_| "Invalid export payload.")?,
        _ => return Err("Unsupported export type or file above the 64 MiB preview limit.".into()),
    };
    if payload.len() > MAX_BYTES {
        return Err("File above the 64 MiB preview limit.".into());
    }
    Ok((ext, payload))
}

pub(crate) fn persist_new(path: &Path, ext: &str, payload: &[u8]) -> Result<String> {
    if path.extension().and_then(|s| s.to_str()).is_none_or(|s| !s.eq_ignore_ascii_case(ext)) {
        return Err("The selected export must keep the requested file extension.".into());
    }
    let directory = fs::canonicalize(path.parent().ok_or("Export directory is missing.")?)
        .map_err(|e| e.to_string())?;
    let final_path = directory.join(path.file_name().ok_or("Export filename is missing.")?);
    let mut tmp = NamedTempFile::new_in(directory).map_err(|e| e.to_string())?;
    tmp.write_all(payload).and_then(|_| tmp.as_file().sync_all()).map_err(|e| e.to_string())?;
    tmp.persist_noclobber(&final_path).map_err(|e| {
        if e.error.kind() == std::io::ErrorKind::AlreadyExists {
            "An export with this name already exists. Choose a new filename.".into()
        } else {
            e.error.to_string()
        }
    })?;
    let display = final_path.to_string_lossy();
    #[cfg(windows)]
    {
        if let Some(tail) = display.strip_prefix(r"\\?\UNC\") {
            return Ok(format!(r"\\{tail}"));
        }
        if let Some(tail) = display.strip_prefix(r"\\?\") {
            return Ok(tail.into());
        }
    }
    Ok(display.into())
}

#[tauri::command]
pub async fn export_save(app: AppHandle, window: WebviewWindow, request: ExportRequest) -> Result<Option<String>> {
    let child=window.label()!="main";
    if child {crate::activity_windows::validate_manual_io_child(&window,true,false)?;}
    else {crate::local_main(&window)?;}
    let (ext, payload) = export_body(&request)?;
    let safe = request.default_name.chars().map(|c|
        if c.is_control() || r#"\/:*?"<>|"#.contains(c) { '_' } else { c }
    ).take(128).collect::<String>();
    let Some(picked) = app.dialog().file().set_parent(&window).set_title("导出 DKDS 文件")
        .set_file_name(safe).add_filter("DKDS export", &[ext.as_str()]).blocking_save_file()
    else { return Ok(None); };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    if child {crate::activity_windows::validate_manual_io_child(&window,false,false)?;}
    persist_new(&path, &ext, &payload).map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validate_export_types_and_bytes() {
        let req = |name: &str, format: &str, content: &str| ExportRequest {
            default_name: name.into(), format: format.into(), content: content.into(),
        };
        assert_eq!(export_body(&req("电压.csv", "text", "电压,电流")).unwrap().1, "电压,电流".as_bytes());
        assert_eq!(export_body(&req("plot.png", "base64", "AQI=")).unwrap().1, [1, 2]);
        assert!(export_body(&req("plot.png", "base64", "???")).is_err());
        assert!(export_body(&req("run.ps1", "text", "not allowed")).is_err());
    }

    #[test]
    fn persist_export_without_overwriting_existing_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("图.csv");
        persist_new(&path, "csv", b"existing").unwrap();
        assert!(persist_new(&path, "csv", b"replacement").is_err());
        assert!(persist_new(&dir.path().join("other.exe"), "csv", b"bad").is_err());
        assert_eq!(fs::read(path).unwrap(), b"existing");
    }
}
