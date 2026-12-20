// Keep provider credentials outside WebView storage. On Windows DPAPI binds the
// encrypted file to this OS account. The endpoint is inside the same envelope.
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::Path};

#[derive(Serialize, Deserialize)]
pub struct Credential {
    pub endpoint: String,
    pub key: String,
}

pub fn endpoint(value: &str) -> Result<Url, String> {
    if value.len() > 2048 {
        return Err("AI Endpoint 无效。".into());
    }
    let url = Url::parse(value.trim()).map_err(|_| "AI Endpoint 无效。")?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err("AI Endpoint 必须是无凭证、无片段的 HTTP/HTTPS 地址。".into());
    }
    Ok(url)
}

fn name(preset: &str) -> Result<String, String> {
    if !matches!(
        preset,
        "openai" | "anthropic" | "deepseek" | "kimi" | "glm" | "qwen" | "custom" | "default"
    ) {
        return Err("无效的 AI 服务标识。".into());
    }
    Ok(format!("{preset}.dpapi"))
}

pub fn load(root: &Path, preset: &str) -> Result<Option<Credential>, String> {
    let path = root.join(name(preset)?);
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("无法读取系统保存的 API Key。".into()),
    };
    if bytes.len() > 32 * 1024 {
        return Err("API Key 存储记录无效。".into());
    }
    serde_json::from_slice(&protect(&bytes, false)?)
        .map(Some)
        .map_err(|_| "API Key 存储记录无效。".into())
}

pub fn save(root: &Path, preset: &str, url: &str, key: &str) -> Result<(), String> {
    let path = root.join(name(preset)?);
    if key.is_empty() {
        return match fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err("无法删除已保存的 API Key。".into()),
        };
    }
    if key.len() > 8192 || key.bytes().any(|b| !(0x21..=0x7e).contains(&b)) {
        return Err("API Key 格式无效。".into());
    }
    let row = Credential {
        endpoint: endpoint(url)?.to_string(),
        key: key.into(),
    };
    let plain = serde_json::to_vec(&row).map_err(|_| "无法编码 API Key。")?;
    let encrypted = protect(&plain, true)?;
    fs::create_dir_all(root).map_err(|_| "无法创建系统凭证目录。")?;
    let mut temp = tempfile::NamedTempFile::new_in(root).map_err(|_| "无法保存 API Key。")?;
    temp.write_all(&encrypted)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|_| "无法保存 API Key。")?;
    temp.persist(path).map_err(|_| "无法保存 API Key。")?;
    Ok(())
}

#[cfg(windows)]
pub(crate) fn protect(bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    use std::{ptr, slice};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    // DPAPI consumes an input byte span synchronously and returns a LocalFree-owned output.
    unsafe {
        let ok = if encrypt {
            CryptProtectData(
                &input,
                ptr::null(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 || output.pbData.is_null() {
            return Err("系统安全存储不可用，无法保存或解锁 API Key。".into());
        }
        let result = slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        if !encrypt {
            for i in 0..output.cbData as usize {
                ptr::write_volatile(output.pbData.add(i), 0);
            }
        }
        LocalFree(output.pbData.cast());
        Ok(result)
    }
}

#[cfg(not(windows))]
pub(crate) fn protect(_bytes: &[u8], _encrypt: bool) -> Result<Vec<u8>, String> {
    Err("当前预览仅支持 Windows 系统安全存储。".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn endpoint_and_slot_are_not_open_redirects_or_files() {
        assert!(endpoint("https://user:pass@example.com/v1").is_err());
        assert!(endpoint("file:///C:/data").is_err());
        assert!(endpoint("https://example.com/#fragment").is_err());
        assert!(endpoint("http://127.0.0.1:8000/chat").is_ok());
        assert!(name("../../test").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn windows_credential_roundtrip_and_removal() {
        let dir = tempfile::tempdir().unwrap();
        let key = "fixture-api-only";
        save(dir.path(), "custom", "https://example.test/chat", key).unwrap();
        let raw = fs::read(dir.path().join("custom.dpapi")).unwrap();
        assert!(!raw.windows(key.len()).any(|s| s == key.as_bytes()));
        let row = load(dir.path(), "custom").unwrap().unwrap();
        assert_eq!(
            (row.endpoint.as_str(), row.key.as_str()),
            ("https://example.test/chat", key)
        );
        save(
            dir.path(),
            "custom",
            "https://example.test/updated",
            "new-fixture",
        )
        .unwrap();
        assert_eq!(
            load(dir.path(), "custom").unwrap().unwrap().key,
            "new-fixture"
        );
        save(dir.path(), "custom", "", "").unwrap();
        assert!(load(dir.path(), "custom").unwrap().is_none());
    }
}
