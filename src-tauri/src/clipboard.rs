use tauri::{AppHandle, WebviewWindow};
use tauri_plugin_clipboard_manager::ClipboardExt;

const MAX_BYTES: usize = 16 * 1024 * 1024;

fn check_text(text: &str) -> Result<(), String> {
    if text.len() > MAX_BYTES {
        return Err("复制内容超过 16 MiB，请导出为文件。".into());
    }
    if text.contains('\0') {
        return Err("复制内容包含无法写入文本剪贴板的空字符。".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn clipboard_write_text(app: AppHandle, window: WebviewWindow, text: String) -> Result<bool, String> {
    if window.label()=="main" {crate::local_main(&window)?;}
    else {crate::activity_windows::validate_manual_io_child(&window,true,true)?;}
    check_text(&text)?;
    app.clipboard().write_text(text).map_err(|_| "无法写入系统剪贴板，请重试。".to_string())?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_copy_body_without_reading_the_clipboard() {
        assert!(check_text("测试\r\nVd,Id\t0.1\t2E-9").is_ok());
        assert!(check_text("before\0after").is_err());
        assert!(check_text(&"a".repeat(MAX_BYTES + 1)).is_err());
    }
}
