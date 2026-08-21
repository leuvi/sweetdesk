pub const HEADER_SIZE: usize = 16;
pub const MAGIC0: u8 = 0x53;
pub const MAGIC1: u8 = 0x44;
pub const BINARY_VERSION: u8 = 1;

pub const TYPE_TILE: u8 = 0x01;
pub const TYPE_DESKTOP_INFO: u8 = 0x03;
pub const TYPE_MOUSE: u8 = 0x10;
pub const TYPE_KEY: u8 = 0x11;
pub const TYPE_CLIPBOARD: u8 = 0x20;

pub const FLAG_KEYFRAME: u8 = 0x01;
pub const CODEC_JPEG: u8 = 1;
pub const CLIP_TEXT: u8 = 1;
pub const CLIP_PNG: u8 = 2;

pub const MOUSE_MOVE: u8 = 1;
pub const MOUSE_DOWN: u8 = 2;
pub const MOUSE_UP: u8 = 3;
pub const MOUSE_WHEEL: u8 = 4;

pub struct Frame<'a> {
    pub ty: u8,
    #[allow(dead_code)]
    pub flags: u8,
    #[allow(dead_code)]
    pub codec: u8,
    #[allow(dead_code)]
    pub display: u8,
    #[allow(dead_code)]
    pub seq: u32,
    pub payload: &'a [u8],
}

pub fn encode_frame(ty: u8, payload: &[u8], flags: u8, codec: u8, seq: u32) -> Vec<u8> {
    let mut buf = vec![0u8; HEADER_SIZE + payload.len()];
    buf[0] = MAGIC0;
    buf[1] = MAGIC1;
    buf[2] = BINARY_VERSION;
    buf[3] = ty;
    buf[4] = flags;
    buf[5] = codec;
    buf[6] = 0;
    buf[7] = 0;
    buf[8..12].copy_from_slice(&seq.to_le_bytes());
    buf[12..16].copy_from_slice(&(payload.len() as u32).to_le_bytes());
    buf[HEADER_SIZE..].copy_from_slice(payload);
    buf
}

pub fn decode_frame(data: &[u8]) -> Option<Frame<'_>> {
    if data.len() < HEADER_SIZE {
        return None;
    }
    if data[0] != MAGIC0 || data[1] != MAGIC1 || data[2] != BINARY_VERSION {
        return None;
    }
    let payload_len = u32::from_le_bytes(data[12..16].try_into().ok()?) as usize;
    if data.len() < HEADER_SIZE + payload_len {
        return None;
    }
    Some(Frame {
        ty: data[3],
        flags: data[4],
        codec: data[5],
        display: data[6],
        seq: u32::from_le_bytes(data[8..12].try_into().ok()?),
        payload: &data[HEADER_SIZE..HEADER_SIZE + payload_len],
    })
}

pub fn encode_desktop_info(width: u16, height: u16) -> Vec<u8> {
    let mut payload = [0u8; 4];
    payload[0..2].copy_from_slice(&width.to_le_bytes());
    payload[2..4].copy_from_slice(&height.to_le_bytes());
    encode_frame(TYPE_DESKTOP_INFO, &payload, 0, 0, 0)
}

pub fn encode_tile(x: u16, y: u16, w: u16, h: u16, jpeg: &[u8], seq: u32) -> Vec<u8> {
    encode_tile_ex(x, y, w, h, jpeg, seq, true)
}

pub fn encode_tile_ex(x: u16, y: u16, w: u16, h: u16, jpeg: &[u8], seq: u32, keyframe: bool) -> Vec<u8> {
    let mut payload = Vec::with_capacity(8 + jpeg.len());
    payload.extend_from_slice(&x.to_le_bytes());
    payload.extend_from_slice(&y.to_le_bytes());
    payload.extend_from_slice(&w.to_le_bytes());
    payload.extend_from_slice(&h.to_le_bytes());
    payload.extend_from_slice(jpeg);
    let flags = if keyframe { FLAG_KEYFRAME } else { 0 };
    encode_frame(TYPE_TILE, &payload, flags, CODEC_JPEG, seq)
}

pub fn encode_clipboard_text(text: &str, seq: u32) -> Vec<u8> {
    let mut payload = Vec::with_capacity(1 + text.len());
    payload.push(CLIP_TEXT);
    payload.extend_from_slice(text.as_bytes());
    encode_frame(TYPE_CLIPBOARD, &payload, 0, 0, seq)
}

pub struct MouseEvent {
    pub x: u16,
    pub y: u16,
    pub buttons: u8,
    #[allow(dead_code)]
    pub action: u8,
    #[allow(dead_code)]
    pub wheel: i16,
}

pub fn decode_mouse(payload: &[u8]) -> Option<MouseEvent> {
    if payload.len() < 8 {
        return None;
    }
    Some(MouseEvent {
        x: u16::from_le_bytes(payload[0..2].try_into().ok()?),
        y: u16::from_le_bytes(payload[2..4].try_into().ok()?),
        buttons: payload[4],
        action: payload[5],
        wheel: i16::from_le_bytes(payload[6..8].try_into().ok()?),
    })
}

pub struct KeyEvent {
    pub down: bool,
    #[allow(dead_code)]
    pub mods: u8,
    pub code: String,
}

pub fn decode_key(payload: &[u8]) -> Option<KeyEvent> {
    if payload.len() < 3 {
        return None;
    }
    let len = payload[2] as usize;
    if payload.len() < 3 + len {
        return None;
    }
    Some(KeyEvent {
        down: payload[0] == 1,
        mods: payload[1],
        code: String::from_utf8_lossy(&payload[3..3 + len]).into_owned(),
    })
}

pub fn decode_clipboard_text(payload: &[u8]) -> Option<String> {
    if payload.is_empty() || payload[0] != CLIP_TEXT {
        return None;
    }
    Some(String::from_utf8_lossy(&payload[1..]).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tile_roundtrip_header() {
        let frame = encode_tile(1, 2, 3, 4, &[9, 8, 7], 11);
        let decoded = decode_frame(&frame).unwrap();
        assert_eq!(decoded.ty, TYPE_TILE);
        assert_eq!(decoded.seq, 11);
        assert_eq!(&decoded.payload[8..], &[9, 8, 7]);
    }
}
