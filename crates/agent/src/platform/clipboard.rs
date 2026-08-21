#![cfg(windows)]

use windows::Win32::Foundation::HANDLE;
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber, OpenClipboard, SetClipboardData,
};
use windows::Win32::Foundation::HGLOBAL;
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};

const CF_UNICODETEXT: u32 = 13;

pub fn sequence() -> u32 {
    unsafe { GetClipboardSequenceNumber() }
}

pub fn read_text() -> Option<String> {
    unsafe {
        OpenClipboard(None).ok()?;
        let handle = GetClipboardData(CF_UNICODETEXT).ok()?;
        let hglobal = HGLOBAL(handle.0);
        let ptr = GlobalLock(hglobal);
        if ptr.is_null() {
            let _ = CloseClipboard();
            return None;
        }
        let text = read_wide(ptr as *const u16);
        let _ = GlobalUnlock(hglobal);
        let _ = CloseClipboard();
        if text.is_empty() { None } else { Some(text) }
    }
}

pub fn write_text(text: &str) -> anyhow::Result<()> {
    let mut wide: Vec<u16> = text.encode_utf16().collect();
    wide.push(0);
    let bytes = wide.len() * 2;
    unsafe {
        OpenClipboard(None)?;
        EmptyClipboard()?;
        let mem = GlobalAlloc(GMEM_MOVEABLE, bytes)?;
        let ptr = GlobalLock(mem);
        if ptr.is_null() {
            let _ = CloseClipboard();
            anyhow::bail!("GlobalLock failed");
        }
        std::ptr::copy_nonoverlapping(wide.as_ptr() as *const u8, ptr as *mut u8, bytes);
        let _ = GlobalUnlock(mem);
        SetClipboardData(CF_UNICODETEXT, Some(HANDLE(mem.0)))?;
        CloseClipboard()?;
    }
    Ok(())
}

unsafe fn read_wide(ptr: *const u16) -> String {
    let mut len = 0usize;
    while unsafe { *ptr.add(len) } != 0 {
        len += 1;
        if len > 1_000_000 {
            break;
        }
    }
    String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(ptr, len) })
}
