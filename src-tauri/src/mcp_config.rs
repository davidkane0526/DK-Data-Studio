use crate::{agent_secret, mcp_http};
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::Path};

#[derive(Default, Serialize, Deserialize)]
pub struct Config {
    pub enabled: bool,
    pub token: String,
}

impl Config {
    pub fn load(path: &Path) -> Result<Self, String> {
        let bytes = match fs::read(path) {
            Ok(bytes) if bytes.len() <= 16 * 1024 => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Self::default()),
            _ => return Err("无法读取 MCP 凭证配置。".into()),
        };
        let row: Self = serde_json::from_slice(&agent_secret::protect(&bytes, false)?)
            .map_err(|_| "MCP 凭证配置无效。")?;
        mcp_http::validate_token(&row.token)?;
        Ok(row)
    }
    pub fn save(&self, path: &Path) -> Result<(), String> {
        let dir = path.parent().ok_or("MCP 凭证目录不可用。")?;
        let bytes = serde_json::to_vec(self).map_err(|_| "MCP 凭证配置无效。")?;
        let encrypted = agent_secret::protect(&bytes, true)?;
        fs::create_dir_all(dir).map_err(|_| "无法创建 MCP 凭证目录。")?;
        let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|_| "无法保存 MCP 配置。")?;
        file.write_all(&encrypted)
            .and_then(|_| file.as_file().sync_all())
            .map_err(|_| "无法保存 MCP 配置。")?;
        file.persist(path).map_err(|_| "无法保存 MCP 配置。")?;
        Ok(())
    }
}
