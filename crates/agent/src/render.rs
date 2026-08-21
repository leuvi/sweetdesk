use image::codecs::jpeg::JpegEncoder;
use image::{ExtendedColorType, Rgb, RgbImage};
use std::sync::{Arc, Mutex};

use crate::font::draw_text;

pub const DESK_W: u32 = 960;
pub const DESK_H: u32 = 540;

#[derive(Clone, Default)]
pub struct InputState {
    pub mouse_x: u16,
    pub mouse_y: u16,
    pub buttons: u8,
    pub last_key: String,
    pub last_clip: String,
}

pub fn jpeg_frame(state: &InputState, frame_no: u32, name: &str) -> anyhow::Result<Vec<u8>> {
    let mut img = RgbImage::from_pixel(DESK_W, DESK_H, Rgb([28, 22, 18]));

    for y in (0..DESK_H).step_by(40) {
        for x in 0..DESK_W {
            img.put_pixel(x, y, Rgb([42, 35, 28]));
        }
    }
    for x in (0..DESK_W).step_by(40) {
        for y in 0..DESK_H {
            img.put_pixel(x, y, Rgb([42, 35, 28]));
        }
    }
    for y in 0..64 {
        for x in 0..DESK_W {
            img.put_pixel(x, y, Rgb([176, 109, 34]));
        }
    }

    draw_text(&mut img, 28, 18, "SWEETDESK", 4, [243, 234, 217]);
    draw_text(&mut img, 900, 24, "FAKE AGENT", 2, [28, 22, 18]);

    let t = frame_no as f32 / 12.0;
    let cx = (DESK_W as f32 / 2.0 + (t * 0.9).sin() * 280.0) as i32;
    let cy = (380.0 + (t * 1.3).cos() * 110.0) as i32;
    draw_circle(&mut img, cx, cy, 38, [224, 160, 74]);
    draw_circle(&mut img, cx, cy, 18, [243, 234, 217]);

    draw_cross(&mut img, state.mouse_x as i32, state.mouse_y as i32, [143, 191, 154]);

    draw_text(
        &mut img,
        40,
        120,
        &format!("HOST {}", name.to_ascii_uppercase()),
        3,
        [224, 160, 74],
    );
    draw_text(&mut img, 40, 180, &format!("FRAME {frame_no:06}"), 3, [243, 234, 217]);
    draw_text(
        &mut img,
        40,
        240,
        &format!("MOUSE {:04} {:04} BTN {}", state.mouse_x, state.mouse_y, state.buttons),
        2,
        [143, 191, 154],
    );
    let key = if state.last_key.is_empty() {
        "KEY -".to_string()
    } else {
        format!("KEY {}", state.last_key)
    };
    draw_text(&mut img, 40, 290, &key, 2, [243, 234, 217]);
    if !state.last_clip.is_empty() {
        draw_text(
            &mut img,
            40,
            340,
            &format!("CLIP {}", truncate(&state.last_clip, 28)),
            2,
            [224, 160, 74],
        );
    }
    draw_text(
        &mut img,
        40,
        640,
        "MOVE THE MOUSE  TYPE ANY KEY  PASTE TO SEND CLIPBOARD",
        2,
        [120, 108, 94],
    );

    let mut jpeg = Vec::new();
    let mut encoder = JpegEncoder::new_with_quality(&mut jpeg, 62);
    encoder.encode(img.as_raw(), DESK_W, DESK_H, ExtendedColorType::Rgb8)?;
    Ok(jpeg)
}

fn truncate(s: &str, n: usize) -> String {
    let t: String = s.chars().take(n).collect();
    if s.chars().count() > n {
        format!("{t}...")
    } else {
        t
    }
}

fn draw_circle(img: &mut RgbImage, cx: i32, cy: i32, r: i32, rgb: [u8; 3]) {
    let color = Rgb(rgb);
    let r2 = r * r;
    let w = img.width() as i32;
    let h = img.height() as i32;
    for y in (cy - r).max(0)..=(cy + r).min(h - 1) {
        for x in (cx - r).max(0)..=(cx + r).min(w - 1) {
            let dx = x - cx;
            let dy = y - cy;
            if dx * dx + dy * dy <= r2 {
                img.put_pixel(x as u32, y as u32, color);
            }
        }
    }
}

fn draw_cross(img: &mut RgbImage, x: i32, y: i32, rgb: [u8; 3]) {
    let color = Rgb(rgb);
    let w = img.width() as i32;
    let h = img.height() as i32;
    for d in -14..=14 {
        let px = x + d;
        let py = y + d;
        if px >= 0 && px < w && y >= 0 && y < h {
            img.put_pixel(px as u32, y as u32, color);
        }
        if x >= 0 && x < w && py >= 0 && py < h {
            img.put_pixel(x as u32, py as u32, color);
        }
    }
}

pub fn shared_input() -> Arc<Mutex<InputState>> {
    Arc::new(Mutex::new(InputState {
        mouse_x: (DESK_W / 2) as u16,
        mouse_y: (DESK_H / 2) as u16,
        ..Default::default()
    }))
}
