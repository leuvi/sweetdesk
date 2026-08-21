use jpeg_encoder::{ColorType, Encoder, SamplingFactor};

#[derive(Clone, Copy)]
pub struct Rect {
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
}

pub fn encode_bgra_rect(
    bgra: &[u8],
    stride: usize,
    rect: Rect,
    quality: u8,
) -> anyhow::Result<Vec<u8>> {
    let w = rect.w as usize;
    let h = rect.h as usize;
    if w == 0 || h == 0 {
        anyhow::bail!("empty rect");
    }
    let mut rgb = vec![0u8; w * h * 3];
    for row in 0..h {
        let src = (rect.y as usize + row) * stride + rect.x as usize * 4;
        let dst = row * w * 3;
        for col in 0..w {
            let i = src + col * 4;
            let o = dst + col * 3;
            rgb[o] = bgra[i + 2];
            rgb[o + 1] = bgra[i + 1];
            rgb[o + 2] = bgra[i];
        }
    }
    let mut jpeg = Vec::new();
    let mut encoder = Encoder::new(&mut jpeg, quality);
    encoder.set_sampling_factor(SamplingFactor::R_4_4_4);
    encoder.encode(&rgb, rect.w as u16, rect.h as u16, ColorType::Rgb)?;
    Ok(jpeg)
}

pub fn union_area(rects: &[Rect]) -> u64 {
    rects.iter().map(|r| r.w as u64 * r.h as u64).sum()
}
