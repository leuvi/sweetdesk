mod jpeg;
mod keys;

#[cfg(windows)]
mod capture;
#[cfg(windows)]
mod clipboard;
#[cfg(windows)]
mod input;

#[cfg(windows)]
pub use capture::{Capturer, Grab};
#[cfg(windows)]
pub use input::{try_dpi_aware, Pointer};

#[cfg(windows)]
use crate::protocol::encode_tile_ex;

pub struct SessionPerms {
    pub input: bool,
    pub clipboard_in: bool,
    pub clipboard_out: bool,
}

impl Default for SessionPerms {
    fn default() -> Self {
        Self {
            input: true,
            clipboard_in: true,
            clipboard_out: true,
        }
    }
}

#[cfg(windows)]
pub fn packets_from_grab(grab: &Grab, seq: &mut u32) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    for tile in &grab.tiles {
        *seq = seq.wrapping_add(1);
        out.push(encode_tile_ex(
            tile.x,
            tile.y,
            tile.w,
            tile.h,
            &tile.jpeg,
            *seq,
            tile.keyframe,
        ));
    }
    out
}

#[cfg(not(windows))]
pub struct Grab {
    pub width: u32,
    pub height: u32,
    pub origin_x: i32,
    pub origin_y: i32,
    pub tiles: Vec<crate::platform::jpeg::Rect>,
}

#[cfg(windows)]
pub fn apply_mouse(pointer: &mut Pointer, ev: &crate::protocol::MouseEvent) {
    if let Err(err) = pointer.mouse(ev) {
        tracing::debug!(%err, "mouse");
    }
}

#[cfg(windows)]
pub fn apply_key(pointer: &Pointer, ev: &crate::protocol::KeyEvent) {
    if let Err(err) = pointer.key(ev) {
        tracing::debug!(%err, "key");
    }
}

#[cfg(windows)]
pub fn clipboard_write(text: &str) {
    if let Err(err) = clipboard::write_text(text) {
        tracing::debug!(%err, "clipboard write");
    }
}

#[cfg(windows)]
pub fn clipboard_read() -> Option<String> {
    clipboard::read_text()
}

#[cfg(windows)]
pub fn clipboard_seq() -> u32 {
    clipboard::sequence()
}

#[cfg(not(windows))]
pub fn try_dpi_aware() {}
