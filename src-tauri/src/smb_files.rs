use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

const MAX_LIST: usize = 2048;
const MAX_FILES: usize = 32;
const MAX_BYTES: u64 = 24 * 1024 * 1024;
const EXTENSIONS: &[&str] = &["csv", "tsv", "txt", "dat", "json", "png", "jpg", "jpeg"];
type Result<T> = std::result::Result<T, String>;

pub(super) fn valid_part(part: &str) -> bool {
    !part.is_empty()
        && part != "."
        && part != ".."
        && part.len() <= 255
        && !part.ends_with(['.', ' '])
        && !part
            .chars()
            .any(|c| c.is_control() || "\\/:*?\"<>|".contains(c))
}
fn supported(name: &str) -> bool {
    name.rsplit_once('.').is_some_and(|(_, extension)| {
        EXTENSIONS
            .iter()
            .any(|allowed| extension.eq_ignore_ascii_case(allowed))
    })
}
fn regular(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Do not traverse junctions, symlinks, cloud placeholders or other
        // reparse points, even when they appear to remain inside the share.
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    !meta.file_type().is_symlink()
}

#[cfg(windows)]
fn handle_path(file: &fs::File) -> Result<PathBuf> {
    use std::{
        ffi::OsString,
        os::windows::{ffi::OsStringExt, io::AsRawHandle},
    };
    use windows_sys::Win32::Storage::FileSystem::GetFinalPathNameByHandleW;
    let mut buf = vec![0u16; 32768];
    let n = unsafe {
        GetFinalPathNameByHandleW(file.as_raw_handle(), buf.as_mut_ptr(), buf.len() as u32, 0)
    } as usize;
    if n == 0 || n >= buf.len() {
        return Err("无法确认 SMB 文件仍在选取的目录内。".into());
    }
    Ok(PathBuf::from(OsString::from_wide(&buf[..n])))
}
#[cfg(windows)]
fn verify_handle(file: &fs::File, root: &Path) -> Result<()> {
    let actual = handle_path(file)?;
    if !actual.starts_with(root) {
        return Err("SMB 文件已移出选取的目录。".into());
    }
    Ok(())
}
#[cfg(not(windows))]
fn verify_handle(_file: &fs::File, _root: &Path) -> Result<()> {
    Ok(())
}

// FILE_REMOTE_PROTOCOL_INFORMATION version 3 is Windows 8.1 and 4 is
// Windows 10 or later (Microsoft ntifs.h contract). The Win32 header's
// fixed-size protocol prefix is shared; accept only the documented versions.
#[cfg(any(windows, test))]
fn known_remote_protocol_version(version: u16) -> bool {
    matches!(version, 1..=4)
}

#[cfg(windows)]
fn reports_smb(info: &windows_sys::Win32::Storage::FileSystem::FILE_REMOTE_PROTOCOL_INFO) -> bool {
    use windows_sys::Win32::Storage::InstallableFileSystems::WNNC_NET_LANMAN;
    known_remote_protocol_version(info.StructureVersion)
        && usize::from(info.StructureSize) == std::mem::size_of_val(info)
        && info.Protocol == WNNC_NET_LANMAN
}

// The C structure is only DWORD-aligned, but Windows can impose a stricter
// alignment on the output of FileRemoteProtocolInfo (misaligned buffers may
// fail with ERROR_NOACCESS). Over-align only the storage; the API must still
// receive the exact original structure size, not the padded wrapper size.
#[cfg(windows)]
#[repr(C, align(16))]
struct RemoteProtocolBuffer(windows_sys::Win32::Storage::FileSystem::FILE_REMOTE_PROTOCOL_INFO);

#[cfg(windows)]
fn require_smb_protocol(file: &fs::File) -> Result<()> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        FileRemoteProtocolInfo, GetFileInformationByHandleEx, FILE_REMOTE_PROTOCOL_INFO,
    };
    // WNet can return another network provider; this opened handle is the
    // authority for whether the OS reports the actual protocol as SMB/LanMan.
    let mut storage = RemoteProtocolBuffer(FILE_REMOTE_PROTOCOL_INFO::default());
    let protocol = &mut storage.0;
    let buffer = protocol as *mut FILE_REMOTE_PROTOCOL_INFO;
    let aligned = (buffer as usize) % std::mem::align_of::<RemoteProtocolBuffer>() == 0;
    if !aligned {
        return Err("Windows 无法安全查询 SMB 协议。".into());
    }
    let verified = unsafe {
        GetFileInformationByHandleEx(
            file.as_raw_handle(),
            FileRemoteProtocolInfo,
            buffer.cast(),
            std::mem::size_of::<FILE_REMOTE_PROTOCOL_INFO>() as u32,
        )
    };
    // Test-only native evidence: numeric protocol metadata, never paths.
    #[cfg(test)]
    if verified == 0 {
        eprintln!(
            "SMB protocol query failed: win32={:?}, aligned={}",
            std::io::Error::last_os_error().raw_os_error(),
            aligned
        );
    } else {
        eprintln!(
            "SMB protocol query: version={} size={} expected-size={} protocol=0x{:08x}",
            protocol.StructureVersion, protocol.StructureSize,
            std::mem::size_of::<FILE_REMOTE_PROTOCOL_INFO>(), protocol.Protocol
        );
    }
    if verified == 0 || !reports_smb(protocol) {
        return Err("Windows 无法确认此位置使用 SMB。此处不支持其他网络协议。".into());
    }
    Ok(())
}

#[cfg(windows)]
fn hold_directory(
    path: &Path,
    root: &Path,
    guards: &mut Vec<fs::File>,
    smb_only: bool,
) -> Result<()> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, FILE_SHARE_WRITE,
    };
    let handle = fs::OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .open(path)
        .map_err(|_| "SMB 目录无法安全打开。")?;
    let meta = handle.metadata().map_err(|_| "无法确认 SMB 目录属性。")?;
    if !meta.is_dir() || !regular(&meta) {
        return Err("不跟随 SMB 链接或重解析点。".into());
    }
    verify_handle(&handle, root)?;
    if smb_only {
        require_smb_protocol(&handle)?;
    }
    // Drop with the list/read operation, not after path validation.
    guards.push(handle);
    Ok(())
}
#[cfg(not(windows))]
fn hold_directory(
    _path: &Path,
    _root: &Path,
    _guards: &mut Vec<fs::File>,
    _smb_only: bool,
) -> Result<()> {
    Ok(())
}

#[derive(Clone)]
pub struct Share(PathBuf, bool);
impl Share {
    #[cfg(windows)]
    pub(super) fn root(&self) -> &Path {
        &self.0
    }

    #[cfg(windows)]
    pub(super) fn require_smb(mut self) -> Result<Self> {
        hold_directory(&self.0, &self.0, &mut Vec::new(), true)?;
        self.1 = true;
        Ok(self)
    }
    // The independent picker broker retains this exact root handle only for
    // its in-memory grant lifetime. Production Tauri's existing list/read
    // path and per-operation directory guards remain unchanged.
    #[cfg(all(windows, feature = "smb-native-picker-proof"))]
    pub(super) fn hold_selected_root(&self) -> Result<fs::File> {
        if !self.1 {
            return Err("The selected root has not been verified as SMB.".into());
        }
        let mut guards = Vec::new();
        hold_directory(&self.0, &self.0, &mut guards, true)?;
        let handle = guards.pop().ok_or("Missing selected root handle.")?;
        if handle_path(&handle)? != self.0 {
            return Err("The selected SMB root handle changed identity.".into());
        }
        Ok(handle)
    }
    pub fn open(path: &Path) -> Result<Self> {
        let meta = fs::symlink_metadata(path).map_err(|_| "无法访问所选共享目录。")?;
        if !meta.is_dir() || !regular(&meta) {
            return Err("请选择普通 SMB 目录。".into());
        }
        Ok(Self(
            path.canonicalize().map_err(|_| "无法解析所选共享目录。")?,
            false,
        ))
    }
    fn target(&self, relative: &str) -> Result<(PathBuf, Vec<fs::File>)> {
        if relative.len() > 4096 {
            return Err("SMB 相对路径太长。".into());
        }
        let mut path = self.0.clone();
        let mut guards = Vec::new();
        hold_directory(&path, &self.0, &mut guards, self.1)?;
        if relative.is_empty() {
            return Ok((path, guards));
        }
        for part in relative.split('/') {
            if !valid_part(part) {
                return Err("SMB 路径不能离开所选目录。".into());
            }
            path.push(part);
            let meta = fs::symlink_metadata(&path).map_err(|_| "SMB 路径不存在或不可访问。")?;
            if !regular(&meta) {
                return Err("不跟随 SMB 链接或重解析点。".into());
            }
            if meta.is_dir() {
                hold_directory(&path, &self.0, &mut guards, self.1)?;
            }
        }
        let canonical = path.canonicalize().map_err(|_| "无法解析 SMB 路径。")?;
        if !canonical.starts_with(&self.0) || canonical == self.0 {
            return Err("SMB 路径不能离开所选目录。".into());
        }
        Ok((canonical, guards))
    }
    pub fn list(&self, relative: &str) -> Result<Vec<Entry>> {
        let (path, _guards) = self.target(relative)?;
        let mut rows = Vec::new();
        for (index, entry) in fs::read_dir(path)
            .map_err(|_| "无法读取所选 SMB 目录。")?
            .take(MAX_LIST + 1)
            .enumerate()
        {
            if index >= MAX_LIST {
                return Err("SMB 目录条目超过限制，请选择更小的目录。".into());
            }
            let entry = entry.map_err(|_| "无法读取 SMB 目录条目。")?;
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if !valid_part(&name)
                || (!supported(&name) && !entry.file_type().is_ok_and(|value| value.is_dir()))
            {
                continue;
            }
            let meta = fs::symlink_metadata(entry.path()).map_err(|_| "无法读取 SMB 文件属性。")?;
            if !regular(&meta) || !(meta.is_file() || meta.is_dir()) {
                continue;
            }
            let path = if relative.is_empty() {
                name.clone()
            } else {
                format!("{relative}/{name}")
            };
            rows.push(Entry {
                path,
                name,
                directory: meta.is_dir(),
                size: if meta.is_file() { meta.len() } else { 0 },
            });
        }
        rows.sort_by(|a, b| {
            b.directory
                .cmp(&a.directory)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(rows)
    }
    pub fn read(&self, paths: Vec<String>) -> Result<Vec<RemoteFile>> {
        if paths.is_empty() || paths.len() > MAX_FILES {
            return Err("每次最多导入 32 个 SMB 文件。".into());
        }
        let mut total = 0;
        let mut rows = Vec::new();
        for name in paths {
            if !supported(&name) {
                return Err("不支持此 SMB 文件类型。".into());
            }
            let (path, _guards) = self.target(&name)?;
            let meta = fs::symlink_metadata(&path).map_err(|_| "无法读取 SMB 文件。")?;
            if !meta.is_file() || !regular(&meta) || meta.len() > MAX_BYTES - total {
                return Err("仅支持普通 SMB 数据文件，每批最多 24 MiB。".into());
            }
            let file = fs::File::open(path).map_err(|_| "无法打开 SMB 文件。")?;
            verify_handle(&file, &self.0)?;
            #[cfg(windows)]
            if self.1 {
                require_smb_protocol(&file)?;
            }
            let mut bytes = Vec::new();
            file.take(MAX_BYTES - total + 1)
                .read_to_end(&mut bytes)
                .map_err(|_| "SMB 文件读取失败。")?;
            total += bytes.len() as u64;
            if total > MAX_BYTES {
                return Err("SMB 导入总量超过 24 MiB。".into());
            }
            rows.push(RemoteFile {
                name,
                base64: STANDARD.encode(bytes),
            });
        }
        Ok(rows)
    }
}
#[derive(Serialize)]
pub struct Entry {
    pub path: String,
    pub name: String,
    pub directory: bool,
    pub size: u64,
}
#[derive(Serialize)]
pub struct RemoteFile {
    pub name: String,
    pub base64: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn documented_remote_protocol_versions_only() {
        for version in 1..=4 {
            assert!(known_remote_protocol_version(version));
        }
        for version in [0, 5, u16::MAX] {
            assert!(!known_remote_protocol_version(version));
        }
    }
    #[test]
    fn browse_and_read_only_supported_descendants() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("实验")).unwrap();
        fs::write(dir.path().join("实验/a.CSV"), "v,i\n1,2").unwrap();
        fs::write(dir.path().join("secret.exe"), b"secret").unwrap();
        let share = Share::open(dir.path()).unwrap();
        assert_eq!(share.list("").unwrap().len(), 1);
        assert_eq!(share.list("实验").unwrap()[0].path, "实验/a.CSV");
        assert_eq!(
            share.read(vec!["实验/a.CSV".into()]).unwrap()[0].base64,
            STANDARD.encode("v,i\n1,2")
        );
        for bad in [
            "../a.csv",
            "/a.csv",
            "a.csv:ads.csv",
            "实验/./a.csv",
            "实验\\a.csv",
            "secret.exe",
        ] {
            assert!(share.read(vec![bad.into()]).is_err(), "{bad}");
        }
        let big = fs::File::create(dir.path().join("large.csv")).unwrap();
        big.set_len(MAX_BYTES + 1).unwrap();
        assert!(share.read(vec!["large.csv".into()]).is_err());
    }
    #[cfg(unix)]
    #[test]
    fn filters_and_rejects_links() {
        let dir = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink("/etc", dir.path().join("linked")).unwrap();
        let share = Share::open(dir.path()).unwrap();
        assert!(share.list("").unwrap().is_empty());
        assert!(share.list("linked").is_err());
    }
}

#[cfg(all(test, windows))]
mod smb_protocol_tests {
    use super::*;
    use windows_sys::Win32::Storage::{
        FileSystem::FILE_REMOTE_PROTOCOL_INFO, InstallableFileSystems::WNNC_NET_LANMAN,
    };
    #[test]
    fn remote_protocol_output_is_overaligned_without_changing_win32_structure_size() {
        use std::mem::{align_of, offset_of, size_of, size_of_val};
        assert_eq!(align_of::<FILE_REMOTE_PROTOCOL_INFO>(), 4);
        assert_eq!(align_of::<RemoteProtocolBuffer>(), 16);
        assert_eq!(offset_of!(RemoteProtocolBuffer, 0), 0);
        let mut buffers = [
            RemoteProtocolBuffer(FILE_REMOTE_PROTOCOL_INFO::default()),
            RemoteProtocolBuffer(FILE_REMOTE_PROTOCOL_INFO::default()),
        ];
        for storage in &mut buffers {
            let protocol = &mut storage.0;
            let ptr = protocol as *mut FILE_REMOTE_PROTOCOL_INFO;
            assert_eq!(ptr as usize % 16, 0);
            assert_eq!(size_of_val(protocol), size_of::<FILE_REMOTE_PROTOCOL_INFO>());
        }
    }
    #[test]
    fn only_expected_remote_protocol_metadata_is_smb() {
        let mut info = FILE_REMOTE_PROTOCOL_INFO::default();
        assert!(!reports_smb(&info));
        let size = std::mem::size_of_val(&info) as u16;
        for version in 1..=4 {
            info.StructureVersion = version;
            info.StructureSize = size;
            info.Protocol = WNNC_NET_LANMAN;
            assert!(reports_smb(&info), "version {version}");
            info.Protocol = 0x000B0000; // Other network provider.
            assert!(!reports_smb(&info));
            info.Protocol = WNNC_NET_LANMAN;
            for invalid_size in [0, size - 1, size + 1] {
                info.StructureSize = invalid_size;
                assert!(!reports_smb(&info));
            }
        }
        info.StructureSize = size;
        for version in [0, 5, u16::MAX] {
            info.StructureVersion = version;
            assert!(!reports_smb(&info));
        }
    }
}
