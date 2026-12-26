//! Shared native SMB selection normalization. A hint itself is never a grant;
//! only an actual OS picker result may be passed to open_picked by its owning broker.
use crate::smb_files::Share;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
type Result<T> = std::result::Result<T, String>;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Chosen {
    pub(super) server: String,
    pub(super) share: String,
    pub(super) folder: String,
}

// A user-entered suggestion is only a native dialog starting location.
// It never grants a Share and is never opened by the application itself.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SmbFolderHint {
    pub(super) server: String,
    pub(super) share: String,
    #[serde(default)]
    pub(super) folder: String,
}

pub(super) fn typed_hint_path(hint:&SmbFolderHint)->Result<PathBuf>{
    let server=hint.server.as_str();
    let valid_label=|label:&str| !label.is_empty()&&label.len()<=63
        &&label.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        &&label.as_bytes().last().is_some_and(u8::is_ascii_alphanumeric)
        &&label.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-');
    let numeric_ipv4=server.contains('.')&&server.bytes().all(|b|b.is_ascii_digit()||b==b'.');
    if server.len()>253||!server.split('.').all(valid_label)
        ||(numeric_ipv4&&server.parse::<std::net::Ipv4Addr>().is_err()){
        return Err("请输入有效的 SMB 服务器名称或 IPv4 地址。".into());
    }
    fn ordinary_part(value:&str)->bool{
        if !crate::smb_files::valid_part(value)||value.trim()!=value{return false;}
        // Device aliases and IPC namespaces are not file-share hints.
        let key=value.split('.').next().unwrap_or_default().trim_end().to_ascii_uppercase();
        !matches!(key.as_str(),"CON"|"PRN"|"AUX"|"NUL"|"CONIN$"|"CONOUT$"|"CLOCK$"|"IPC$"|"PIPE"|"MAILSLOT")
            && !((key.starts_with("COM")||key.starts_with("LPT"))&&key.get(3..).is_some_and(|tail|matches!(tail,"1"|"2"|"3"|"4"|"5"|"6"|"7"|"8"|"9"|"¹"|"²"|"³")))
    }
    // A validated server name alone is an initial Shell location. The
    // normal native result must still resolve to a concrete SMB share.
    if hint.share.is_empty() && hint.folder.is_empty(){
        return Ok(PathBuf::from(format!(r"\\{}",server)));
    }
    if !ordinary_part(&hint.share)||hint.folder.len()>2048{
        return Err("SMB 共享或目录名称无效。".into());
    }
    let mut path=format!(r"\\{}\{}",server,hint.share);
    if !hint.folder.is_empty(){
        let parts=hint.folder.split('/').collect::<Vec<_>>();
        if parts.len()>64||parts.iter().any(|part|!ordinary_part(part)){
            return Err("SMB 收藏目录包含无效路径部分。".into());
        }
        for part in parts{path.push('\\');path.push_str(part);}
    }
    Ok(PathBuf::from(path))
}

#[cfg(windows)]
pub(super) fn unc(path: &Path) -> Result<Chosen> {
    use std::path::{Component, Prefix};
    let mut parts = path.components();
    let prefix = match parts.next() {
        Some(Component::Prefix(item)) => item.kind(),
        _ => return Err("请选择 Windows 网络位置中的 SMB 共享目录。".into()),
    };
    let (server, share) = match prefix {
        Prefix::UNC(server, share) | Prefix::VerbatimUNC(server, share) => (server, share),
        _ => return Err("请选择 Windows 网络位置中的 SMB 共享目录，例如 \\\\NAS\\Data。".into()),
    };
    let server = server
        .to_str()
        .filter(|v| !v.is_empty())
        .ok_or("无效的 SMB 服务器名称。")?
        .to_owned();
    let share = share
        .to_str()
        .filter(|v| !v.is_empty())
        .ok_or("无效的 SMB 共享名称。")?
        .to_owned();
    if !crate::smb_files::valid_part(&server)
        || server.contains('@')
        || !crate::smb_files::valid_part(&share)
    {
        return Err("所选位置不是可识别的 SMB 共享。".into());
    }
    if !matches!(parts.next(), Some(Component::RootDir)) {
        return Err("请选择完整的 SMB 目录路径。".into());
    }
    let mut folders = Vec::new();
    for part in parts {
        match part {
            Component::Normal(name) => folders.push(
                name.to_str()
                    .filter(|v| crate::smb_files::valid_part(v))
                    .ok_or("SMB 目录包含无效路径部分。")?,
            ),
            _ => return Err("SMB 路径不能离开所选目录。".into()),
        }
    }
    let folder = folders.join("/");
    Ok(Chosen {
        server,
        share,
        folder,
    })
}
#[cfg(windows)]
pub(super) fn normalize_picked_path(
    path: &Path,
    resolve_remote: impl FnOnce(&Path, u8) -> Result<PathBuf>,
) -> Result<(PathBuf, Chosen)> {
    use std::path::{Component, Prefix};
    let mut parts = path.components();
    let Some(Component::Prefix(prefix)) = parts.next() else {
        return Err("请选择 Windows 上的 SMB 网络目录。".into());
    };
    if matches!(prefix.kind(), Prefix::UNC(..) | Prefix::VerbatimUNC(..)) {
        return Ok((path.to_owned(), unc(path)?));
    }
    let drive = match prefix.kind() {
        Prefix::Disk(drive) | Prefix::VerbatimDisk(drive) if drive.is_ascii_alphabetic() => {
            drive.to_ascii_uppercase()
        }
        _ => return Err("请选择 SMB 共享或映射的网络驱动器。".into()),
    };
    if !matches!(parts.next(), Some(Component::RootDir)) {
        return Err("请选择映射的网络驱动器中的完整目录。".into());
    }
    // WNet expects an ordinary absolute drive path. Rebuild only from the
    // trusted native pick, preserving exact relative parts, no ADS/dot escape.
    let mut local = PathBuf::from(format!("{}:\\", drive as char));
    let mut tail = Vec::new();
    for part in parts {
        let Component::Normal(name) = part else {
            return Err("映射的网络目录包含无效路径。".into());
        };
        let name = name
            .to_str()
            .filter(|v| crate::smb_files::valid_part(v))
            .ok_or("映射目录包含无效路径部分。")?;
        local.push(name);
        tail.push(name);
    }
    let target = resolve_remote(&local, drive)?;
    let chosen = unc(&target)?;
    // WNet may map a drive to a nested share directory. It must nonetheless
    // retain every suffix component that the user actually selected.
    let remote = chosen
        .folder
        .split('/')
        .filter(|name| !name.is_empty())
        .collect::<Vec<_>>();
    if remote.len() < tail.len()
        || !remote[remote.len() - tail.len()..]
            .iter()
            .zip(tail)
            .all(|(a, b)| *a == b)
    {
        return Err("网络驱动器和所选目录不一致，请用 UNC 路径重新选取。".into());
    }
    Ok((target, chosen))
}

#[cfg(windows)]
pub(super) fn resolve_mapped_network_path(local: &Path, drive: u8) -> Result<PathBuf> {
    use std::{
        ffi::OsString,
        mem::size_of,
        os::windows::ffi::{OsStrExt, OsStringExt},
    };
    use windows_sys::Win32::{
        Foundation::NO_ERROR,
        NetworkManagement::WNet::{
            WNetGetUniversalNameW, UNIVERSAL_NAME_INFOW, UNIVERSAL_NAME_INFO_LEVEL,
        },
        Storage::FileSystem::GetDriveTypeW,
        System::WindowsProgramming::DRIVE_REMOTE,
    };
    let root = [drive as u16, b':' as u16, b'\\' as u16, 0];
    if unsafe { GetDriveTypeW(root.as_ptr()) } != DRIVE_REMOTE {
        return Err("请选择已连接的映射网络驱动器；不允许本地磁盘。".into());
    }
    let input = local
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect::<Vec<_>>();
    if input.len() > 32767 || input[..input.len() - 1].contains(&0) {
        return Err("映射的网络目录路径无效或过长。".into());
    }
    // Align for the returned pointer, and bound the entire provider reply.
    const CAP: usize = 65_552;
    let mut buf = vec![0usize; CAP / size_of::<usize>()];
    let mut bytes = CAP as u32;
    let status = unsafe {
        WNetGetUniversalNameW(
            input.as_ptr(),
            UNIVERSAL_NAME_INFO_LEVEL,
            buf.as_mut_ptr().cast(),
            &mut bytes,
        )
    };
    if status != NO_ERROR
        || bytes as usize > CAP
        || (bytes as usize) < size_of::<UNIVERSAL_NAME_INFOW>()
    {
        return Err("无法解析此网络驱动器。请确认它已连接，或使用 UNC 路径选取。".into());
    }
    // Trust no provider pointer outside the initialized, bounded reply buffer.
    let address =
        unsafe { (*buf.as_ptr().cast::<UNIVERSAL_NAME_INFOW>()).lpUniversalName as usize };
    let offset = address
        .checked_sub(buf.as_ptr() as usize)
        .filter(|offset| {
            *offset >= size_of::<UNIVERSAL_NAME_INFOW>()
                && *offset % 2 == 0
                && *offset < (bytes as usize)
        })
        .ok_or("Windows 返回了无效的映射网络路径。")?;
    let raw = unsafe {
        std::slice::from_raw_parts(
            buf.as_ptr().cast::<u8>().add(offset).cast::<u16>(),
            ((bytes as usize) - offset) / 2,
        )
    };
    let end = raw
        .iter()
        .position(|&unit| unit == 0)
        .filter(|&length| length > 0)
        .ok_or("Windows 返回了无效的映射网络路径。")?;
    Ok(PathBuf::from(OsString::from_wide(&raw[..end])))
}

#[cfg(windows)]
pub(super) fn same_identity(a: &Chosen, b: &Chosen) -> bool {
    a.server.eq_ignore_ascii_case(&b.server)
        && a.share.eq_ignore_ascii_case(&b.share)
        && a.folder == b.folder
}

#[cfg(windows)]
pub(super) fn open_picked(path: &Path) -> Result<(Share, Chosen)> {
    let (resolved, identity) = normalize_picked_path(path, resolve_mapped_network_path)?;
    let selected = Share::open(&resolved)?;
    // Canonicalization may resolve a parent junction or redirect. Preserve the
    // native picker identity exactly, never transfer the grant to another path.
    let actual = unc(selected.root())?;
    if !same_identity(&identity, &actual) {
        return Err("所选网络目录已重定向。请直接选择实际目录。".into());
    }
    Ok((selected.require_smb()?, actual))
}
#[cfg(not(windows))]
pub(super) fn open_picked(_: &Path) -> Result<(Share, Chosen)> {
    Err("系统 SMB 文件选择仅支持 Windows。".into())
}

