use std::{
    collections::{HashMap, HashSet},
    fs::{self, File, Metadata},
    io::{Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
    time::{Duration, Instant, SystemTime},
};

pub const EXTENSIONS: &[&str] = &["csv", "txt", "dat", "tsv", "asc", "xy", "iv", "prn", "out", "log", "json"];
pub const CHUNK_BYTES: u64 = 512 * 1024;
pub const IDLE: Duration = Duration::from_secs(10 * 60);
const MAX_FILE_BYTES: u64 = 512 * 1024 * 1024;
// The Core classifier materializes JSON, unlike the streaming text importer.
const MAX_JSON_BYTES: u64 = 32 * 1024 * 1024;
const PICKS_PER_DIALOG: usize = 32;
const LIVE_PICKS: usize = 64;
const LIVE_READS: usize = 16;
const EXPIRED: &str = "数据文件选择或读取会话已失效，请重新选择文件。";
const CHANGED: &str = "所选数据文件已改变，请重新选择后再导入。";
const ONLY_LOCAL: &str = "此预览仅支持本地普通数据文件，不读取链接、网络磁盘或虚拟文件。";
type Result<T> = std::result::Result<T, String>;

struct Pinned {
    file: Mutex<File>,
    name: String,
    size: u64,
    modified: SystemTime,
}

struct Pick {
    owner: String,
    touched: Instant,
    file: Arc<Pinned>,
}

struct ReadLease {
    owner: String,
    pick: String,
    touched: Instant,
}

#[derive(Default)]
struct Registry {
    picks: HashMap<String, Pick>,
    reads: HashMap<String, ReadLease>,
}

impl Registry {
    fn expire(&mut self, now: Instant) {
        self.picks.retain(|_, pick| now.duration_since(pick.touched) < IDLE);
        self.reads.retain(|_, read| {
            self.picks.contains_key(&read.pick) && now.duration_since(read.touched) < IDLE
        });
    }
}

#[derive(Clone, Default)]
pub struct DataReads(Arc<Mutex<Registry>>);

pub struct PickerFile {
    pub grant: String,
    pub source_key: String,
    pub name: String,
    pub size: u64,
}

pub struct OpenRead {
    pub token: String,
    pub name: String,
    pub size: u64,
}

pub struct Chunk {
    pub size: u64,
    pub bytes: Vec<u8>,
}

fn valid_token(value: &str) -> bool {
    value.len() == 32 && value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn validate_name(path: &Path) -> Result<(String, u64)> {
    let name = path.file_name().and_then(|s| s.to_str()).ok_or(ONLY_LOCAL)?;
    if name.chars().any(|c| c.is_control()) {
        return Err(ONLY_LOCAL.into());
    }
    if name.to_ascii_lowercase().ends_with(".dkds.json") {
        return Err("DKDS 工程请使用「打开 DKDS 工程…」，不能从数据导入入口打开。".into());
    }
    let extension = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
    if !EXTENSIONS.contains(&extension.as_str()) {
        return Err("所选文件不是此预览支持的 CSV、文本或 JSON 数据文件。".into());
    }
    Ok((name.into(), if extension == "json" { MAX_JSON_BYTES } else { MAX_FILE_BYTES }))
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn GetDriveTypeW(root: *const u16) -> u32;
    fn GetFinalPathNameByHandleW(
        file: std::os::windows::io::RawHandle,
        path: *mut u16,
        size: u32,
        flags: u32,
    ) -> u32;
}

#[cfg(windows)]
fn check_local_drive(path: &Path) -> Result<()> {
    use std::path::Prefix;
    let drive = match path.components().next() {
        Some(Component::Prefix(p)) => match p.kind() {
            Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => letter,
            _ => return Err(ONLY_LOCAL.into()),
        },
        _ => return Err(ONLY_LOCAL.into()),
    };
    if !path.is_absolute() || path.components().any(
        |c| matches!(c, Component::Normal(part) if part.to_string_lossy().contains(':')),
    ) {
        return Err(ONLY_LOCAL.into());
    }
    // Fixed/removable/optical/RAM disk only. No UNC, drive-relative paths, or network-mapped letters.
    let root = [drive as u16, b':' as u16, b'\\' as u16, 0];
    if !matches!(unsafe { GetDriveTypeW(root.as_ptr()) }, 2 | 3 | 5 | 6) {
        return Err(ONLY_LOCAL.into());
    }
    Ok(())
}

#[cfg(windows)]
fn opened_path(file: &File) -> Result<PathBuf> {
    use std::{ffi::OsString, os::windows::{ffi::OsStringExt, io::AsRawHandle}};
    let mut out = vec![0_u16; 32768];
    let n = unsafe {
        GetFinalPathNameByHandleW(file.as_raw_handle(), out.as_mut_ptr(), out.len() as u32, 0)
    } as usize;
    if n == 0 || n >= out.len() {
        return Err(ONLY_LOCAL.into());
    }
    let path = PathBuf::from(OsString::from_wide(&out[..n]));
    check_local_drive(&path)?;
    Ok(path)
}

fn ordinary(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Includes junctions, symlinks, and deferred/cloud placeholders.
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    !meta.file_type().is_symlink()
}

fn open_picked(path: &Path) -> Result<(Pinned, PathBuf)> {
    let (name, cap) = validate_name(path)?;
    open_local_bounded(path, name, cap)
}

fn open_local_bounded(path: &Path, name: String, cap: u64) -> Result<(Pinned, PathBuf)> {
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return Err(ONLY_LOCAL.into());
    }
    #[cfg(windows)]
    check_local_drive(path)?;
    // Inspect parent components root-first, refusing to intentionally traverse redirected folders.
    let ancestors: Vec<_> = path.ancestors().skip(1).collect();
    for parent in ancestors.into_iter().rev() {
        let meta = fs::symlink_metadata(parent).map_err(|_| ONLY_LOCAL.to_string())?;
        if !meta.is_dir() || !ordinary(&meta) {
            return Err(ONLY_LOCAL.into());
        }
    }
    let initial = fs::symlink_metadata(path).map_err(|_| ONLY_LOCAL.to_string())?;
    if !initial.is_file() || !ordinary(&initial) {
        return Err(ONLY_LOCAL.into());
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options.open(path).map_err(|_| "无法打开所选数据文件。".to_string())?;
    let meta = file.metadata().map_err(|_| ONLY_LOCAL.to_string())?;
    if !meta.is_file() || !ordinary(&meta) {
        return Err(ONLY_LOCAL.into());
    }
    #[cfg(windows)]
    let identity = {
        let opened = opened_path(&file)?;
        // A local redirect while opening must not replace the selection with another local file.
        let requested = path.to_string_lossy();
        let actual = opened.to_string_lossy();
        let without_verbatim = |value: &str| value.strip_prefix(r"\\?\").unwrap_or(value).to_lowercase();
        if without_verbatim(&requested) != without_verbatim(&actual) {
            return Err(CHANGED.into());
        }
        opened
    };
    #[cfg(not(windows))]
    let identity = fs::canonicalize(path).map_err(|_| ONLY_LOCAL.to_string())?;
    if meta.len() > cap {
        return Err(format!("所选数据文件超过 {} MiB 的预览版读取上限。", cap / (1024 * 1024)));
    }
    let modified = meta.modified().map_err(|_| "无法验证文件修改时间。".to_string())?;
    if initial.len() != meta.len() || initial.modified().ok() != Some(modified) {
        return Err(CHANGED.into());
    }
    Ok((Pinned { file: Mutex::new(file), name, size: meta.len(), modified }, identity))
}

// Dedicated plugin pickers can use the same local, single-handle validation
// without giving the renderer a file capability or adding plugin ZIPs to the
// data-import file types.
pub(crate) fn read_local_bounded(path: &Path, max_bytes: u64) -> Result<Vec<u8>> {
    let name = path.file_name().and_then(|n| n.to_str()).ok_or(ONLY_LOCAL)?;
    let (pinned, _) = open_local_bounded(path, name.to_owned(), max_bytes)?;
    let mut file = pinned.file.lock().map_err(|_| CHANGED.to_string())?;
    pinned.unchanged(&file)?;
    let mut data = Vec::with_capacity(pinned.size as usize);
    (&mut *file).take(max_bytes + 1).read_to_end(&mut data).map_err(|_| CHANGED.to_string())?;
    pinned.unchanged(&file)?;
    if data.len() as u64 != pinned.size || data.len() as u64 > max_bytes {
        return Err(CHANGED.into());
    }
    Ok(data)
}

impl Pinned {
    fn unchanged(&self, file: &File) -> Result<()> {
        let meta = file.metadata().map_err(|_| CHANGED.to_string())?;
        if !meta.is_file() || !ordinary(&meta) || meta.len() != self.size
            || meta.modified().ok() != Some(self.modified)
        {
            return Err(CHANGED.into());
        }
        Ok(())
    }
}

impl DataReads {
    fn current(&self) -> Result<MutexGuard<'_, Registry>> {
        let mut rows = self.0.lock().map_err(|_| "数据读取状态不可用。".to_string())?;
        rows.expire(Instant::now());
        Ok(rows)
    }

    // Paths arrive only from the native picker, never from a renderer request.
    pub fn accept_picks(
        &self,
        owner: &str,
        paths: Vec<PathBuf>,
        mut token: impl FnMut() -> Result<String>,
        source_key: impl Fn(&Path) -> String,
    ) -> Result<Vec<PickerFile>> {
        if paths.len() > PICKS_PER_DIALOG {
            return Err(format!("每次最多选择 {PICKS_PER_DIALOG} 个数据文件。"));
        }
        let mut seen = HashSet::new();
        let mut ids = HashSet::new();
        let mut staged = Vec::new();
        for path in paths {
            let (file, identity) = open_picked(&path)?;
            let key = source_key(&identity);
            if !seen.insert(key.clone()) {
                continue;
            }
            let grant = token()?;
            if !valid_token(&grant) || !ids.insert(grant.clone()) {
                return Err("无法建立数据文件选择许可。".into());
            }
            staged.push((key, grant, file));
        }
        let mut rows = self.current()?;
        if rows.picks.len() + staged.len() > LIVE_PICKS {
            return Err("已打开的数据文件过多。请移除不再使用的数据文件后重试。".into());
        }
        if ids.iter().any(|id| rows.picks.contains_key(id) || rows.reads.contains_key(id)) {
            return Err("无法建立数据文件选择许可。".into());
        }
        let now = Instant::now();
        Ok(staged.into_iter().map(|(source_key, grant, file)| {
            let name = file.name.clone();
            let size = file.size;
            rows.picks.insert(grant.clone(), Pick { owner: owner.into(), touched: now, file: Arc::new(file) });
            PickerFile { grant, source_key, name, size }
        }).collect())
    }

    pub fn open(&self, owner: &str, grant: &str, token: String) -> Result<OpenRead> {
        if !valid_token(grant) || !valid_token(&token) {
            return Err(EXPIRED.into());
        }
        let mut rows = self.current()?;
        if rows.reads.len() >= LIVE_READS || rows.reads.contains_key(&token) || rows.picks.contains_key(&token) {
            return Err("同时读取的数据文件过多，请稍后重试。".into());
        }
        let now = Instant::now();
        let pick = rows.picks.get_mut(grant).filter(|p| p.owner == owner).ok_or(EXPIRED)?;
        {
            let file = pick.file.file.lock().map_err(|_| EXPIRED)?;
            pick.file.unchanged(&file)?;
        }
        pick.touched = now;
        let name = pick.file.name.clone();
        let size = pick.file.size;
        rows.reads.insert(token.clone(), ReadLease { owner: owner.into(), pick: grant.into(), touched: now });
        Ok(OpenRead { token, name, size })
    }

    pub fn read(&self, owner: &str, token: &str, offset: u64, length: u64) -> Result<Chunk> {
        if !valid_token(token) {
            return Err(EXPIRED.into());
        }
        if length == 0 || length > CHUNK_BYTES {
            return Err(format!("数据读取分块必须介于 1 与 {CHUNK_BYTES} 字节之间。"));
        }
        let picked = {
            let mut rows = self.current()?;
            let now = Instant::now();
            let lease = rows.reads.get_mut(token).filter(|r| r.owner == owner).ok_or(EXPIRED)?;
            lease.touched = now;
            let grant = lease.pick.clone();
            let pick = rows.picks.get_mut(&grant).filter(|p| p.owner == owner).ok_or(EXPIRED)?;
            pick.touched = now;
            Arc::clone(&pick.file)
        };
        if offset > picked.size {
            return Err("数据读取偏移超出文件范围。".into());
        }
        let mut bytes = vec![0; length.min(picked.size - offset) as usize];
        {
            let mut file = picked.file.lock().map_err(|_| EXPIRED)?;
            picked.unchanged(&file)?;
            file.seek(SeekFrom::Start(offset)).and_then(|_| file.read_exact(&mut bytes))
                .map_err(|_| CHANGED.to_string())?;
            picked.unchanged(&file)?;
        }
        // A cancelled/revoked session must not return a chunk that was still in flight.
        let rows = self.current()?;
        if !rows.reads.get(token).is_some_and(|r| r.owner == owner) {
            return Err(EXPIRED.into());
        }
        Ok(Chunk { size: picked.size, bytes })
    }

    pub fn close(&self, owner: &str, token: &str) -> Result<bool> {
        let mut rows = self.current()?;
        Ok(valid_token(token) && rows.reads.get(token).is_some_and(|r| r.owner == owner)
            && rows.reads.remove(token).is_some())
    }

    pub fn release_pick(&self, owner: &str, grant: &str) -> Result<bool> {
        let mut rows = self.current()?;
        if !valid_token(grant) || !rows.picks.get(grant).is_some_and(|p| p.owner == owner) {
            return Ok(false);
        }
        rows.picks.remove(grant);
        rows.reads.retain(|_, read| read.pick != grant);
        Ok(true)
    }

    pub fn release_owner(&self, owner: &str) {
        if let Ok(mut rows) = self.0.lock() {
            rows.picks.retain(|_, p| p.owner != owner);
            rows.reads.retain(|_, r| r.owner != owner);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static ID: AtomicUsize = AtomicUsize::new(1);
    fn token() -> Result<String> {
        Ok(format!("{:032x}", ID.fetch_add(1, Ordering::Relaxed)))
    }
    fn fixture_key(path: &Path) -> String { path.file_name().unwrap().to_string_lossy().into() }
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let path = fs::canonicalize(std::env::temp_dir()).unwrap().join(format!(
                "dkds-tauri-data-test-{}-{}", std::process::id(), ID.fetch_add(1, Ordering::Relaxed)));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn put(&self, name: &str, bytes: &[u8]) -> PathBuf {
            let file = self.0.join(name);
            fs::write(&file, bytes).unwrap();
            file
        }
        fn pick(&self, data: &DataReads, bytes: &[u8]) -> PickerFile {
            let path = self.put("测量.csv", bytes);
            data.accept_picks("main", vec![path], token, fixture_key).unwrap().remove(0)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    #[test]
    fn preview_then_full_can_reopen_without_reselecting_and_foreign_owner_is_denied() {
        let t = Fixture::new();
        let data = DataReads::default();
        let row = t.pick(&data, b"one,two\n1,2\n");
        assert_eq!(row.name, "测量.csv");
        assert!(data.open("other", &row.grant, token().unwrap()).is_err());
        let preview = data.open("main", &row.grant, token().unwrap()).unwrap();
        assert_eq!(preview.name, row.name);
        assert_eq!(preview.size, row.size);
        assert!(data.read("other", &preview.token, 0, 3).is_err());
        assert!(data.read("main", &row.grant, 0, 1).is_err());
        assert!(data.open("main", &preview.token, token().unwrap()).is_err());
        assert!(!data.close("other", &preview.token).unwrap());
        assert_eq!(data.read("main", &preview.token, 0, 3).unwrap().bytes, b"one");
        assert!(data.close("main", &preview.token).unwrap());
        assert!(data.read("main", &preview.token, 0, 3).is_err());
        let full = data.open("main", &row.grant, token().unwrap()).unwrap();
        assert_ne!(full.token, preview.token);
        assert_eq!(data.read("main", &full.token, 8, CHUNK_BYTES).unwrap().bytes, b"1,2\n");
        let eof = data.read("main", &full.token, row.size, 1).unwrap();
        assert!(eof.bytes.is_empty());
        assert_eq!(eof.size, row.size);
        assert!(!data.release_pick("other", &row.grant).unwrap());
        assert!(data.release_pick("main", &row.grant).unwrap());
        assert!(data.read("main", &full.token, 0, 1).is_err());
    }

    #[test]
    fn chunk_bounds_and_changed_sizes_fail_closed() {
        let t = Fixture::new();
        let data = DataReads::default();
        let row = t.pick(&data, b"1234");
        let opened = data.open("main", &row.grant, token().unwrap()).unwrap();
        assert!(data.read("main", &opened.token, 0, 0).is_err());
        assert!(data.read("main", &opened.token, 0, CHUNK_BYTES + 1).is_err());
        assert!(data.read("main", &opened.token, u64::MAX, 1).is_err());
        fs::write(t.0.join("测量.csv"), b"abcdefg").unwrap();
        assert_eq!(data.read("main", &opened.token, 0, 4).err().unwrap(), CHANGED);
        assert_eq!(data.open("main", &row.grant, token().unwrap()).err().unwrap(), CHANGED);
    }

    #[test]
    fn same_size_but_new_modified_time_is_refused() {
        let t = Fixture::new();
        let data = DataReads::default();
        let row = t.pick(&data, b"old!");
        let read = data.open("main", &row.grant, token().unwrap()).unwrap();
        let target = t.0.join("测量.csv");
        fs::write(&target, b"new!").unwrap();
        File::options().write(true).open(&target).unwrap().set_times(
            fs::FileTimes::new().set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(1_234_567))
        ).unwrap();
        assert_eq!(data.read("main", &read.token, 0, 4).err().unwrap(), CHANGED);
    }

    #[test]
    fn batches_fail_before_issuing_grants_for_over_limit_wrong_type_or_project() {
        let t = Fixture::new();
        let data = DataReads::default();
        let ordinary = t.put("ordinary.csv", b"1,2");
        let project = t.put("prior.dkds.json", b"{}");
        let oversized = t.put("large.json", b"");
        File::options().write(true).open(&oversized).unwrap().set_len(MAX_JSON_BYTES + 1).unwrap();
        let directory = t.0.join("folder.csv");
        fs::create_dir(&directory).unwrap();
        for unsuitable in [directory, project, oversized] {
            assert!(data.accept_picks("main", vec![ordinary.clone(), unsuitable], token, fixture_key).is_err());
        }
        assert!(data.accept_picks("main", vec![ordinary; PICKS_PER_DIALOG + 1], token, fixture_key).is_err());
        assert!(data.0.lock().unwrap().picks.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn pinned_handles_do_not_follow_path_replacement_and_pickers_reject_links() {
        let t = Fixture::new();
        let data = DataReads::default();
        let row = t.pick(&data, b"picked");
        let target = t.0.join("测量.csv");
        let alias = t.0.join("alias.csv");
        std::os::unix::fs::symlink(&target, &alias).unwrap();
        assert!(data.accept_picks("main", vec![alias], token, fixture_key).is_err());
        fs::rename(&target, t.0.join("moved.csv")).unwrap();
        fs::write(&target, b"replacement").unwrap();
        let read = data.open("main", &row.grant, token().unwrap()).unwrap();
        assert_eq!(data.read("main", &read.token, 0, 20).unwrap().bytes, b"picked");
    }

    #[cfg(windows)]
    #[test]
    fn windows_rejects_nonlocal_names_without_opening_any_file() {
        assert!(check_local_drive(Path::new(r"\\invalid\share\data.csv")).is_err());
        assert!(check_local_drive(Path::new(r"C:relative\data.csv")).is_err());
        assert!(check_local_drive(Path::new(r"\\.\pipe\data.csv")).is_err());
    }

    #[test]
    fn read_leases_expire_and_window_close_revokes_picks() {
        let t = Fixture::new();
        let data = DataReads::default();
        let row = t.pick(&data, b"1234");
        let lease = data.open("main", &row.grant, token().unwrap()).unwrap();
        data.0.lock().unwrap().expire(Instant::now() + IDLE);
        assert!(data.read("main", &lease.token, 0, 1).is_err());
        assert!(data.open("main", &row.grant, token().unwrap()).is_err());

        let row = t.pick(&data, b"then");
        let lease = data.open("main", &row.grant, token().unwrap()).unwrap();
        data.release_owner("other");
        assert!(data.read("main", &lease.token, 0, 1).is_ok());
        data.release_owner("main");
        assert!(data.read("main", &lease.token, 0, 1).is_err());
        assert!(data.open("main", &row.grant, token().unwrap()).is_err());
    }
}
