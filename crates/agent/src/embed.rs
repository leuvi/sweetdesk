use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};

pub const MAGIC: &[u8; 8] = b"SDCFG001";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Embedded {
    pub server: Option<String>,
    pub token: Option<String>,
}

pub fn read() -> Option<Embedded> {
    let path = std::env::current_exe().ok()?;
    let mut file = File::open(&path).ok()?;
    let len = file.metadata().ok()?.len();
    if len < 12 {
        return None;
    }
    file.seek(SeekFrom::End(-8)).ok()?;
    let mut magic = [0u8; 8];
    file.read_exact(&mut magic).ok()?;
    if &magic != MAGIC {
        return None;
    }
    file.seek(SeekFrom::End(-12)).ok()?;
    let mut len_buf = [0u8; 4];
    file.read_exact(&mut len_buf).ok()?;
    let json_len = u32::from_le_bytes(len_buf) as u64;
    if json_len == 0 || json_len + 12 > len {
        return None;
    }
    file.seek(SeekFrom::End(-12 - json_len as i64)).ok()?;
    let mut json = vec![0u8; json_len as usize];
    file.read_exact(&mut json).ok()?;
    serde_json::from_slice(&json).ok()
}
