use anyhow::Context;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
pub struct Identity {
    pub device_id: String,
    pub name: String,
    #[serde(default)]
    pub device_key: Option<String>,
}

pub fn exe_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn load_or_create(name: Option<String>) -> anyhow::Result<Identity> {
    let path = identity_path();
    if path.exists() {
        let raw = std::fs::read_to_string(&path).with_context(|| format!("read {}", path.display()))?;
        let mut id: Identity = serde_json::from_str(&raw)?;
        if let Some(name) = name {
            id.name = name;
        }
        return Ok(id);
    }
    let id = Identity {
        device_id: Uuid::new_v4().to_string(),
        name: name.unwrap_or_else(default_name),
        device_key: None,
    };
    let _ = std::fs::create_dir_all(exe_dir());
    std::fs::write(&path, serde_json::to_string_pretty(&id)?).ok();
    Ok(id)
}

pub fn save(id: &Identity) -> anyhow::Result<()> {
    let path = identity_path();
    let _ = std::fs::create_dir_all(exe_dir());
    std::fs::write(&path, serde_json::to_string_pretty(id)?)?;
    Ok(())
}

fn identity_path() -> PathBuf {
    exe_dir().join("sweetdesk-agent.json")
}

pub fn default_name() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "sweetdesk-pc".into())
}
