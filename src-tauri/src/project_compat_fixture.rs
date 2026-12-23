// The Windows QA binary can select only these two disposable files. The
// shipped preview does not compile this module or alter its native pickers.
use std::{path::PathBuf, sync::atomic::{AtomicUsize, Ordering}};

#[derive(Default)]
pub struct CompatPicker(AtomicUsize);

pub fn enabled() -> bool {
    std::env::var("DKDS_TOP_QA_PHASE").as_deref() == Ok("project-compat")
}

fn directory() -> Result<PathBuf, String> {
    std::env::var_os("DKDS_TOP_QA_DIR").map(PathBuf::from).map(|p| p.join("project-compat"))
        .ok_or_else(|| "Missing disposable project QA directory.".into())
}

impl CompatPicker {
    pub fn open(&self) -> Result<PathBuf, String> {
        let name = match self.0.fetch_add(1, Ordering::Relaxed) {
            0 => "历史采集-样品.json",
            1 => "迁移-回放.dkds.json",
            _ => return Err("Project QA open sequence exceeds its two disposable copies.".into()),
        };
        Ok(directory()?.join(name))
    }

    pub fn save() -> Result<PathBuf, String> {
        Ok(directory()?.join("迁移-回放.dkds.json"))
    }
}
