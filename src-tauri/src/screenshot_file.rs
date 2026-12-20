use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

pub const MAX_WEBM: usize = 16 * 1024 * 1024;
pub const MAX_PNG: usize = 32 * 1024 * 1024;
pub const MAX_PIXELS: u64 = 34_000_000;

pub fn save_png(root: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    validate_png(bytes)?;
    save_capture(root, name, ".png", bytes)
}

pub fn save_webm(root: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    if bytes.len() < 32
        || bytes.len() > MAX_WEBM
        || !bytes.starts_with(b"\x1a\x45\xdf\xa3")
        || !bytes[..bytes.len().min(64)]
            .windows(4)
            .any(|bytes| bytes == b"webm")
    {
        return Err("没有生成有效的 WebM 录屏。".into());
    }
    save_capture(root, name, ".webm", bytes)
}

fn save_capture(root: &Path, name: &str, ext: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let stem = name.strip_suffix(ext).ok_or("采集文件格式错误。")?;
    if stem.chars().count() > 80
        || !stem.chars().next().is_some_and(char::is_alphanumeric)
        || !stem
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '.' | '_' | '-'))
    {
        return Err("采集文件名无效。".into());
    }
    fs::create_dir_all(root).map_err(|_| "无法创建采集保存目录。")?;
    let mut temp = tempfile::NamedTempFile::new_in(root).map_err(|_| "无法准备采集文件。")?;
    temp.write_all(bytes)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|_| "写入采集文件失败。")?;
    for attempt in 1..=200 {
        let candidate = root.join(if attempt == 1 {
            name.into()
        } else {
            format!("{stem}-{attempt}{ext}")
        });
        match temp.persist_noclobber(&candidate) {
            Ok(_) => return Ok(candidate),
            Err(error) if error.error.kind() == std::io::ErrorKind::AlreadyExists => {
                temp = error.file
            }
            Err(_) => return Err("无法保存采集文件。".into()),
        }
    }
    Err("已有太多同名采集文件，请修改文件名前缀。".into())
}

fn validate_png(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() < 33
        || bytes.len() > MAX_PNG
        || !bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
    {
        return Err("窗口没有生成有效的 PNG 截屏。".into());
    }
    let w = u32::from_be_bytes(bytes[16..20].try_into().unwrap());
    let h = u32::from_be_bytes(bytes[20..24].try_into().unwrap());
    if w == 0 || h == 0 || w as u64 * h as u64 > MAX_PIXELS {
        return Err("截屏分辨率超过限制。".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn own_window_webm_never_overwrites_or_accepts_bad_names() {
        let root = tempfile::tempdir().unwrap();
        let mut video = b"\x1a\x45\xdf\xa3allowed-webm".to_vec();
        video.resize(32, 0);
        assert!(save_webm(root.path(), "../other.webm", &video).is_err());
        assert!(save_webm(root.path(), "录屏.webm", b"not webm").is_err());
        let first = save_webm(root.path(), "录屏.webm", &video).unwrap();
        let second = save_webm(root.path(), "录屏.webm", &video).unwrap();
        assert_eq!(second.file_name().unwrap(), "录屏-2.webm");
        assert_eq!(fs::read(first).unwrap(), video);
    }
    #[test]
    fn no_traversal_or_overwrite_even_with_same_timestamp() {
        let root = tempfile::tempdir().unwrap();
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend_from_slice(&[0, 0, 1, 0, 0, 0, 1, 0, 8, 2, 0, 0, 0, 0, 0, 0, 0]);
        assert!(save_png(root.path(), "../other.png", &png).is_err());
        assert!(save_png(root.path(), "截屏.png", b"bad").is_err());
        let first = save_png(root.path(), "截屏.png", &png).unwrap();
        let second = save_png(root.path(), "截屏.png", &png).unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read(first).unwrap(), png);
    }
}
