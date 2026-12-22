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
const LIVE_FOLDERS: usize = 4;
const MAX_FOLDER_FILES: usize = 1024;
const MAX_FOLDER_SCAN: usize = 16384;
pub const FOLDER_PAGE: usize = 32;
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
    folder: Option<String>,
}

struct ReadLease {
    owner: String,
    pick: String,
    touched: Instant,
    folder: Option<String>,
}

#[derive(Clone)]
struct FolderEntry {name:String,size:u64,modified:SystemTime,source_key:String}
struct FolderPick {owner:String,touched:Instant,root:PathBuf,entries:Vec<FolderEntry>}

#[derive(Default)]
struct Registry {
    picks: HashMap<String, Pick>,
    reads: HashMap<String, ReadLease>,
    folders: HashMap<String, FolderPick>,
}

impl Registry {
    fn expire(&mut self, now: Instant) {
        self.folders.retain(|_, folder| now.duration_since(folder.touched)<IDLE);
        self.picks.retain(|_, pick| now.duration_since(pick.touched) < IDLE &&
            pick.folder.as_ref().is_none_or(|id|self.folders.contains_key(id)));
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

pub struct FolderSelection {pub grant:String,pub total:usize,pub skipped:usize}
pub struct FolderItem {pub index:usize,pub source_key:String,pub name:String,pub size:u64}
pub struct FolderPage {pub offset:usize,pub total:usize,pub next_offset:Option<usize>,pub rows:Vec<FolderItem>}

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

fn same_local_path(a:&Path,b:&Path)->bool{
    #[cfg(windows)]
    {let a=a.to_string_lossy();let b=b.to_string_lossy();
     let plain=|x:&str|x.strip_prefix(r"\\?\").unwrap_or(x).to_lowercase();plain(&a)==plain(&b)}
    #[cfg(not(windows))]
    {a==b}
}
fn folder_root(path:&Path)->Result<PathBuf>{
    if !path.is_absolute()||path.components().any(|c|c==Component::ParentDir){return Err(ONLY_LOCAL.into());}
    #[cfg(windows)] check_local_drive(path)?;
    let ancestors:Vec<_>=path.ancestors().collect();
    for parent in ancestors.into_iter().rev(){
        let meta=fs::symlink_metadata(parent).map_err(|_|ONLY_LOCAL.to_string())?;
        if !meta.is_dir()||!ordinary(&meta){return Err(ONLY_LOCAL.into());}
    }
    let exact=fs::canonicalize(path).map_err(|_|ONLY_LOCAL.to_string())?;
    #[cfg(windows)] check_local_drive(&exact)?;
    if !same_local_path(path,&exact){return Err(ONLY_LOCAL.into());}
    Ok(exact)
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
        if ids.iter().any(|id| rows.picks.contains_key(id) || rows.reads.contains_key(id) || rows.folders.contains_key(id)) {
            return Err("无法建立数据文件选择许可。".into());
        }
        let now = Instant::now();
        Ok(staged.into_iter().map(|(source_key, grant, file)| {
            let name = file.name.clone();
            let size = file.size;
            rows.picks.insert(grant.clone(), Pick { owner: owner.into(), touched: now, file: Arc::new(file),folder:None });
            PickerFile { grant, source_key, name, size }
        }).collect())
    }

    // The directory path originates only from a native picker. Snapshot
    // immediate metadata, never pin hundreds of handles or recursively walk.
    pub fn accept_folder(&self,owner:&str,path:PathBuf,grant:String,source_key:impl Fn(&Path)->String)->Result<FolderSelection>{
        if !valid_token(&grant){return Err(EXPIRED.into());}
        let root=folder_root(&path)?;
        let mut entries=Vec::new();let mut skipped=0usize;
        for (index,row) in fs::read_dir(&root).map_err(|_|ONLY_LOCAL.to_string())?.enumerate(){
            if index>=MAX_FOLDER_SCAN{return Err("文件夹条目过多，请选择较小的文件夹。".into());}
            let Ok(row)=row else{skipped+=1;continue;};
            let path=row.path();
            let Ok((name,cap))=validate_name(&path) else{skipped+=1;continue;};
            let Ok(meta)=fs::symlink_metadata(&path) else{skipped+=1;continue;};
            if !meta.is_file()||!ordinary(&meta)||meta.len()>cap||path.parent()!=Some(root.as_path()){
                skipped+=1;continue;
            }
            let Ok(modified)=meta.modified() else{skipped+=1;continue;};
            if entries.len()>=MAX_FOLDER_FILES{return Err("每个数据文件夹最多 1024 个可导入文件，请选择较小的文件夹。".into());}
            entries.push(FolderEntry{name,size:meta.len(),modified,source_key:source_key(&path)});
        }
        entries.sort_by(|a,b|a.name.to_lowercase().cmp(&b.name.to_lowercase()).then_with(||a.name.cmp(&b.name)));
        if !same_local_path(&folder_root(&root)?,&root){return Err(CHANGED.into());}
        let mut rows=self.current()?;
        if rows.folders.len()>=LIVE_FOLDERS||rows.folders.contains_key(&grant)||rows.picks.contains_key(&grant)||rows.reads.contains_key(&grant){
            return Err("打开的数据文件夹过多，请移除不再使用的文件夹。".into());
        }
        let total=entries.len();
        rows.folders.insert(grant.clone(),FolderPick{owner:owner.into(),touched:Instant::now(),root,entries});
        Ok(FolderSelection{grant,total,skipped})
    }
    pub fn folder_page(&self,owner:&str,grant:&str,offset:usize,limit:usize)->Result<FolderPage>{
        if !valid_token(grant)||limit==0||limit>FOLDER_PAGE{return Err(EXPIRED.into());}
        let mut rows=self.current()?;
        let folder=rows.folders.get_mut(grant).filter(|f|f.owner==owner).ok_or(EXPIRED)?;
        let total=folder.entries.len();
        if offset>total{return Err("无效的文件夹分页。".into());}
        let end=total.min(offset.saturating_add(limit));
        let entries=folder.entries[offset..end].iter().enumerate().map(|(i,v)|FolderItem{index:offset+i,source_key:v.source_key.clone(),name:v.name.clone(),size:v.size}).collect();
        folder.touched=Instant::now();
        Ok(FolderPage{offset,total,next_offset:(end<total).then_some(end),rows:entries})
    }
    pub fn open_folder_entry(&self,owner:&str,grant:&str,index:usize,pick_token:String,read_token:String)->Result<OpenRead>{
        if !valid_token(grant)||!valid_token(&pick_token)||!valid_token(&read_token)||pick_token==read_token{return Err(EXPIRED.into());}
        let (root,entry)={
            let mut rows=self.current()?;
            let folder=rows.folders.get_mut(grant).filter(|f|f.owner==owner).ok_or(EXPIRED)?;
            let entry=folder.entries.get(index).ok_or(EXPIRED)?.clone();
            folder.touched=Instant::now();
            (folder.root.clone(),entry)
        };
        let path=root.join(&entry.name);
        if !same_local_path(&folder_root(&root)?,&root)||path.parent()!=Some(root.as_path()){return Err(CHANGED.into());}
        let (file,identity)=open_picked(&path)?;
        if !identity.parent().is_some_and(|p|same_local_path(p,&root))||!same_local_path(&path,&identity)||file.size!=entry.size||file.modified!=entry.modified{
            return Err(CHANGED.into());
        }
        let mut rows=self.current()?;
        if !rows.folders.get(grant).is_some_and(|f|f.owner==owner&&same_local_path(&f.root,&root)){return Err(EXPIRED.into());}
        if rows.reads.len()>=LIVE_READS||rows.picks.len()>=LIVE_PICKS||
            [&pick_token,&read_token].iter().any(|id|rows.reads.contains_key(*id)||rows.picks.contains_key(*id)||rows.folders.contains_key(*id)){
            return Err("同时读取的数据文件过多，请稍后重试。".into());
        }
        let now=Instant::now();let name=file.name.clone();let size=file.size;
        rows.picks.insert(pick_token.clone(),Pick{owner:owner.into(),touched:now,file:Arc::new(file),folder:Some(grant.into())});
        rows.reads.insert(read_token.clone(),ReadLease{owner:owner.into(),pick:pick_token,touched:now,folder:Some(grant.into())});
        Ok(OpenRead{token:read_token,name,size})
    }
    pub fn release_folder(&self,owner:&str,grant:&str)->Result<bool>{
        let mut rows=self.current()?;
        if !valid_token(grant)||!rows.folders.get(grant).is_some_and(|f|f.owner==owner){return Ok(false);}
        rows.folders.remove(grant);rows.picks.retain(|_,p|p.folder.as_deref()!=Some(grant));
        rows.reads.retain(|_,r|r.folder.as_deref()!=Some(grant));
        Ok(true)
    }

    pub fn open(&self, owner: &str, grant: &str, token: String) -> Result<OpenRead> {
        if !valid_token(grant) || !valid_token(&token) {
            return Err(EXPIRED.into());
        }
        let mut rows = self.current()?;
        if rows.reads.len() >= LIVE_READS || rows.reads.contains_key(&token) || rows.picks.contains_key(&token) || rows.folders.contains_key(&token) {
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
        rows.reads.insert(token.clone(), ReadLease { owner: owner.into(), pick: grant.into(), touched: now,folder:None });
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
            let folder=lease.folder.clone();
            if let Some(folder)=folder{rows.folders.get_mut(&folder).filter(|f|f.owner==owner).ok_or(EXPIRED)?.touched=now;}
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
        if !valid_token(token)||!rows.reads.get(token).is_some_and(|r|r.owner==owner){return Ok(false);}
        if let Some(lease)=rows.reads.remove(token){if lease.folder.is_some(){rows.picks.remove(&lease.pick);}Ok(true)}else{Ok(false)}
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
            rows.folders.retain(|_, f|f.owner!=owner);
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
    fn folder_snapshot_is_paged_lazy_owned_and_revocable() {
        let t=Fixture::new();let data=DataReads::default();
        for i in 0..70 {t.put(&format!("row-{i:02}.csv"),b"x,y\n1,2\n");}
        t.put("ignored.pdf",b"not data");t.put("project.dkds.json",b"{}");
        fs::create_dir(t.0.join("nested")).unwrap();
        #[cfg(unix)] std::os::unix::fs::symlink(t.0.join("row-00.csv"),t.0.join("link.csv")).unwrap();
        let chosen=data.accept_folder("main",t.0.clone(),token().unwrap(),fixture_key).unwrap();
        assert_eq!(chosen.total,70);assert!(chosen.skipped>=3);
        assert!(data.0.lock().unwrap().picks.is_empty());
        assert!(data.folder_page("other",&chosen.grant,0,32).is_err());
        assert!(data.folder_page("main",&chosen.grant,0,33).is_err());
        let first=data.folder_page("main",&chosen.grant,0,32).unwrap();
        assert_eq!(first.next_offset,Some(32));assert_eq!(first.rows[0].name,"row-00.csv");
        assert_eq!(data.folder_page("main",&chosen.grant,32,32).unwrap().rows[0].index,32);
        let tail=data.folder_page("main",&chosen.grant,64,32).unwrap();
        assert_eq!(tail.rows.len(),6);assert_eq!(tail.next_offset,None);
        assert!(data.open_folder_entry("other",&chosen.grant,0,token().unwrap(),token().unwrap()).is_err());
        let opened=data.open_folder_entry("main",&chosen.grant,0,token().unwrap(),token().unwrap()).unwrap();
        assert_eq!(data.read("main",&opened.token,0,CHUNK_BYTES).unwrap().bytes,b"x,y\n1,2\n");
        assert!(data.close("main",&opened.token).unwrap());assert!(data.0.lock().unwrap().picks.is_empty());
        t.put("row-01.csv",b"changed size");
        assert!(data.open_folder_entry("main",&chosen.grant,1,token().unwrap(),token().unwrap()).is_err());
        let opened=data.open_folder_entry("main",&chosen.grant,2,token().unwrap(),token().unwrap()).unwrap();
        assert!(!data.release_folder("other",&chosen.grant).unwrap());
        assert!(data.release_folder("main",&chosen.grant).unwrap());
        assert!(data.read("main",&opened.token,0,1).is_err());
        assert!(data.0.lock().unwrap().picks.is_empty());
        assert_eq!(fs::read(t.0.join("row-02.csv")).unwrap(),b"x,y\n1,2\n");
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
