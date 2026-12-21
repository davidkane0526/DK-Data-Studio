use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

pub const MAX_PNG: usize = 32 * 1024 * 1024;
pub const MAX_PIXELS: u64 = 34_000_000;

// The native build's bundled identifier is authoritative. Never use
// productName/title from UI or arbitrary metadata as a folder segment.
pub(crate) fn capture_product_folder(identifier: &str) -> Result<&'static str, String> {
    match identifier {
        "com.dk.datastudio.tauripreview" => Ok("DK Data Studio"),
        "studio.dk.test.tauripreview" => Ok("DK Test Studio"),
        _ => Err("当前桌面版本没有配置默认采集目录。".into()),
    }
}

pub fn save_png(root: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    validate_png(bytes)?;
    save_capture(root, name, ".png", bytes)
}

fn capture_stem<'a>(name: &'a str, ext: &str) -> Result<&'a str, String> {
    let stem = name.strip_suffix(ext).ok_or("采集文件格式错误。")?;
    if stem.chars().count() > 80
        || !stem.chars().next().is_some_and(char::is_alphanumeric)
        || !stem
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '.' | '_' | '-'))
    {
        return Err("采集文件名无效。".into());
    }
    Ok(stem)
}

fn save_capture(root: &Path, name: &str, ext: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let stem = capture_stem(name, ext)?;
    fs::create_dir_all(root).map_err(|_| "无法创建采集保存目录。")?;
    let mut temp = tempfile::NamedTempFile::new_in(root).map_err(|_| "无法准备采集文件。")?;
    temp.write_all(bytes)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|_| "写入采集文件失败。")?;
    persist_capture(temp, root, name, stem, ext)
}

fn persist_capture(
    mut temp: tempfile::NamedTempFile,
    root: &Path,
    name: &str,
    stem: &str,
    ext: &str,
) -> Result<PathBuf, String> {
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

pub(crate) const RECORDING_MAX_CHUNK: usize = 2 * 1024 * 1024;
const RECORDING_MAX_BYTES: usize = 256 * 1024 * 1024;
pub(crate) const RECORDING_MAX_AGE: Duration = Duration::from_secs(5 * 60);
const RECORDING_HEADER_BYTES: usize = 4096;

// Only construct after the main-window capture owner and save-folder grant
// have been validated by the host. Never expose root or the temp path to IPC.
pub(crate) struct RecordingFile {
    root: PathBuf,
    name: String,
    tempfile: Option<tempfile::NamedTempFile>,
    started: Instant,
    total: usize,
    next: u32,
    header: Vec<u8>,
}

impl RecordingFile {
    pub(crate) fn start(root: PathBuf, name: String) -> Result<Self, String> {
        capture_stem(&name, ".webm")?;
        fs::create_dir_all(&root).map_err(|_| "无法创建录屏保存目录。")?;
        let tempfile = tempfile::Builder::new()
            .prefix(".dkds-recording-")
            .suffix(".partial")
            .tempfile_in(&root)
            .map_err(|_| "无法准备录屏文件。")?;
        Ok(Self {
            root,
            name,
            tempfile: Some(tempfile),
            started: Instant::now(),
            total: 0,
            next: 0,
            header: Vec::new(),
        })
    }

    pub(crate) fn expired(&self) -> bool {
        self.started.elapsed() >= RECORDING_MAX_AGE
    }

    pub(crate) fn append(&mut self, seq: u32, bytes: &[u8]) -> Result<(), String> {
        if self.expired() {
            self.tempfile.take();
            return Err("录屏会话已超时。".into());
        }
        if seq != self.next || bytes.is_empty() || bytes.len() > RECORDING_MAX_CHUNK {
            return Err("录屏分段的序号或大小无效。".into());
        }
        let Some(total) = self
            .total
            .checked_add(bytes.len())
            .filter(|n| *n <= RECORDING_MAX_BYTES)
        else {
            self.tempfile.take();
            return Err("录屏超过大小限制。".into());
        };
        let Some(next) = self.next.checked_add(1) else {
            self.tempfile.take();
            return Err("录屏分段数量超出限制。".into());
        };
        let file = self.tempfile.as_mut().ok_or("录屏会话已结束。")?;
        if file.write_all(bytes).is_err() {
            // Do not retry a possible partial append: the file is unusable.
            self.tempfile.take();
            return Err("写入录屏失败。".into());
        }
        let take = (RECORDING_HEADER_BYTES - self.header.len()).min(bytes.len());
        self.header.extend_from_slice(&bytes[..take]);
        self.total = total;
        self.next = next;
        Ok(())
    }

    pub(crate) fn finish(mut self, count: u32) -> Result<PathBuf, String> {
        if self.expired() || self.next != count || self.total < 32 || !webm_header(&self.header) {
            return Err("录屏已超时、分段不完整或没有有效的 WebM 文件头。".into());
        }
        let temp = self.tempfile.take().ok_or("录屏会话已结束。")?;
        temp.as_file()
            .sync_all()
            .map_err(|_| "无法完成录屏写入。")?;
        let stem = capture_stem(&self.name, ".webm")?;
        persist_capture(temp, &self.root, &self.name, stem, ".webm")
    }
}

// Require a real leading EBML header with DocType webm. This validates the
// requested container, not decode/playability; acceptance exercises playback.
fn webm_header(bytes: &[u8]) -> bool {
    fn vint(bytes: &[u8], keep_marker: bool) -> Option<(u64, usize)> {
        let first = *bytes.first()?;
        let size = first.leading_zeros() as usize + 1;
        if size > 8 {
            return None;
        }
        let mut value = if keep_marker {
            first
        } else {
            if size == 8 {
                0
            } else {
                first & (0xff >> size)
            }
        } as u64;
        for byte in bytes.get(1..size)? {
            value = (value << 8) | u64::from(*byte);
        }
        if !keep_marker && value == (1u64 << (7 * size)) - 1 {
            return None;
        }
        Some((value, size))
    }
    fn check(mut bytes: &[u8]) -> Option<bool> {
        bytes = bytes.strip_prefix(b"\x1a\x45\xdf\xa3")?;
        let (length, prefix) = vint(bytes, false)?;
        let end = prefix.checked_add(usize::try_from(length).ok()?)?;
        bytes = bytes.get(prefix..end)?;
        let mut found = false;
        while !bytes.is_empty() {
            let (id, id_size) = vint(bytes, true)?;
            let (size, size_width) = vint(bytes.get(id_size..)?, false)?;
            let start = id_size.checked_add(size_width)?;
            let end = start.checked_add(usize::try_from(size).ok()?)?;
            let value = bytes.get(start..end)?;
            if id == 0x4282 {
                if found || value != b"webm" {
                    return Some(false);
                }
                found = true;
            }
            bytes = bytes.get(end..)?;
        }
        Some(found)
    }
    check(bytes) == Some(true)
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
    fn recording_bytes() -> Vec<u8> {
        let mut payload = b"\x1a\x45\xdf\xa3\x87\x42\x82\x84webm".to_vec();
        payload.resize(32, 42);
        payload
    }

    #[test]
    fn capture_defaults_use_only_known_native_product_identifiers() {
        let base = tempfile::tempdir().unwrap();
        let defaults = [
            ("com.dk.datastudio.tauripreview", "DK Data Studio"),
            ("studio.dk.test.tauripreview", "DK Test Studio"),
        ];
        for (app, product) in defaults {
            for directory in ["Pictures", "Videos"] {
                let path = base
                    .path()
                    .join(directory)
                    .join(capture_product_folder(app).unwrap());
                assert_eq!(path, base.path().join(directory).join(product));
                assert!(!path.exists());
            }
        }
        for unsupported in [
            "DK Test Studio",
            "studio.dk.test",
            "../Videos",
            "",
            "studio.dk.test.tauripreview/extra",
        ] {
            assert!(capture_product_folder(unsupported).is_err());
        }
        assert_eq!(fs::read_dir(base.path()).unwrap().count(), 0);
    }

    #[test]
    fn ordered_webm_chunks_persist_without_overwrite() {
        let root = tempfile::tempdir().unwrap();
        let name = "录屏.webm";
        fs::write(root.path().join(name), b"original").unwrap();
        let mut session = RecordingFile::start(root.path().to_owned(), name.to_owned()).unwrap();
        let data = recording_bytes();
        assert!(session.append(1, &data[..9]).is_err());
        session.append(0, &data[..9]).unwrap();
        assert!(session.append(0, &data[..9]).is_err());
        session.append(1, &data[9..]).unwrap();
        let out = session.finish(2).unwrap();
        assert_eq!(out.file_name().unwrap(), "录屏-2.webm");
        assert_eq!(fs::read(out).unwrap(), data);
        assert_eq!(fs::read(root.path().join(name)).unwrap(), b"original");
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 2);
    }

    #[test]
    fn uncommitted_or_invalid_recordings_are_removed() {
        let root = tempfile::tempdir().unwrap();
        let make = || RecordingFile::start(root.path().to_owned(), "录屏.webm".into()).unwrap();
        assert!(RecordingFile::start(root.path().to_owned(), "../bad.webm".into()).is_err());
        {
            let mut session = make();
            session.append(0, &recording_bytes()).unwrap();
            // Dropping an abandoned owned session removes its partial file.
        }
        let mut session = make();
        session
            .append(0, b"not a valid WebM container of any length")
            .unwrap();
        assert!(session.finish(1).is_err());
        let mut session = make();
        session.append(0, &recording_bytes()).unwrap();
        assert!(session.finish(2).is_err());
        let mut session = make();
        let mut other = recording_bytes();
        other[8..12].copy_from_slice(b"fake");
        session.append(0, &other).unwrap();
        assert!(session.finish(1).is_err());
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 0);
    }

    #[test]
    fn recording_limits_are_hard_and_expired_partial_is_removed() {
        let root = tempfile::tempdir().unwrap();
        let make = || RecordingFile::start(root.path().to_owned(), "录屏.webm".into()).unwrap();
        let mut session = make();
        assert!(session
            .append(0, &vec![0; RECORDING_MAX_CHUNK + 1])
            .is_err());
        session.total = RECORDING_MAX_BYTES - 1;
        assert!(session.append(0, &[0, 1]).is_err());
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 0);
        let mut session = make();
        session.started = Instant::now() - RECORDING_MAX_AGE;
        assert!(session.expired());
        assert!(session.append(0, &recording_bytes()).is_err());
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 0);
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
