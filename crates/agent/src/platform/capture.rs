#![cfg(windows)]

use anyhow::Context;
use windows::core::Interface;
use windows::Win32::Foundation::{POINT, RECT};
use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE_HARDWARE, D3D_FEATURE_LEVEL_11_0};
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
    D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::{
    IDXGIDevice, IDXGIOutput1, IDXGIOutputDuplication, IDXGIResource, DXGI_ERROR_ACCESS_LOST, DXGI_ERROR_WAIT_TIMEOUT,
    DXGI_OUTDUPL_FRAME_INFO,
};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, GetMonitorInfoW,
    ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HGDIOBJ, MONITORINFO,
    SRCCOPY,
};
use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

use crate::platform::jpeg::{encode_bgra_rect, union_area, Rect};

const JPEG_QUALITY: u8 = 82;

pub struct EncodedTile {
    pub x: u16,
    pub y: u16,
    pub w: u16,
    pub h: u16,
    pub jpeg: Vec<u8>,
    pub keyframe: bool,
}

pub struct Grab {
    pub width: u32,
    pub height: u32,
    pub origin_x: i32,
    pub origin_y: i32,
    pub tiles: Vec<EncodedTile>,
}

pub struct Capturer {
    inner: Inner,
}

enum Inner {
    Dxgi(DxgiCap),
    Gdi(GdiCap),
}

impl Capturer {
    pub fn new() -> anyhow::Result<Self> {
        match DxgiCap::new() {
            Ok(dxgi) => {
                tracing::info!(
                    width = dxgi.width,
                    height = dxgi.height,
                    "DXGI desktop duplication"
                );
                Ok(Self {
                    inner: Inner::Dxgi(dxgi),
                })
            }
            Err(err) => {
                tracing::warn!(%err, "DXGI unavailable, falling back to GDI");
                Ok(Self {
                    inner: Inner::Gdi(GdiCap::new()?),
                })
            }
        }
    }

    pub fn size(&self) -> (u32, u32) {
        match &self.inner {
            Inner::Dxgi(c) => (c.width, c.height),
            Inner::Gdi(c) => (c.width, c.height),
        }
    }

    pub fn origin(&self) -> (i32, i32) {
        match &self.inner {
            Inner::Dxgi(c) => (c.origin_x, c.origin_y),
            Inner::Gdi(c) => (c.origin_x, c.origin_y),
        }
    }

    pub fn grab(&mut self) -> anyhow::Result<Option<Grab>> {
        match &mut self.inner {
            Inner::Dxgi(c) => match c.grab() {
                Ok(v) => Ok(v),
                Err(err) => {
                    tracing::warn!(%err, "DXGI lost, recreating");
                    *c = DxgiCap::new().or_else(|e| {
                        tracing::warn!(%e, "DXGI recreate failed");
                        Err(e)
                    })?;
                    c.grab()
                }
            },
            Inner::Gdi(c) => c.grab(),
        }
    }
}

struct DxgiCap {
    #[allow(dead_code)]
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    duplication: IDXGIOutputDuplication,
    staging: ID3D11Texture2D,
    width: u32,
    height: u32,
    origin_x: i32,
    origin_y: i32,
    first: bool,
}

impl DxgiCap {
    fn new() -> anyhow::Result<Self> {
        let mut device = None;
        let mut context = None;
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                Default::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                Some(&[D3D_FEATURE_LEVEL_11_0]),
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
        }
        .context("D3D11CreateDevice")?;
        let device = device.context("ID3D11Device")?;
        let context = context.context("ID3D11DeviceContext")?;

        let dxgi_device: IDXGIDevice = device.cast()?;
        let adapter = unsafe { dxgi_device.GetAdapter()? };
        let (output, origin_x, origin_y, width, height) = pick_output(&adapter)?;
        let output1: IDXGIOutput1 = output.cast()?;
        let duplication = unsafe { output1.DuplicateOutput(&device)? };

        let desc = unsafe { duplication.GetDesc() };
        let width = if desc.ModeDesc.Width > 0 { desc.ModeDesc.Width } else { width };
        let height = if desc.ModeDesc.Height > 0 { desc.ModeDesc.Height } else { height };

        let staging = create_staging(&device, width, height)?;
        Ok(Self {
            device,
            context,
            duplication,
            staging,
            width,
            height,
            origin_x,
            origin_y,
            first: true,
        })
    }

    fn grab(&mut self) -> anyhow::Result<Option<Grab>> {
        let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
        let mut resource: Option<IDXGIResource> = None;
        let acquired = unsafe { self.duplication.AcquireNextFrame(80, &mut info, &mut resource) };
        match acquired {
            Ok(()) => {}
            Err(err) if err.code() == DXGI_ERROR_WAIT_TIMEOUT => return Ok(None),
            Err(err) if err.code() == DXGI_ERROR_ACCESS_LOST => anyhow::bail!("access lost"),
            Err(err) => return Err(err.into()),
        }
        let _guard = ReleaseGuard(&self.duplication);
        let Some(resource) = resource else {
            return Ok(None);
        };
        let tex: ID3D11Texture2D = resource.cast()?;
        unsafe { self.context.CopyResource(&self.staging, &tex) };

        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        unsafe {
            self.context.Map(&self.staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
        }
        let mut bgra = copy_mapped(&mapped, self.width, self.height);
        unsafe { self.context.Unmap(&self.staging, 0) };
        paint_cursor(&mut bgra, self.width, self.height, self.origin_x, self.origin_y);

        let mut dirty = dirty_rects(&self.duplication, self.width, self.height);
        if self.first || dirty.is_empty() {
            dirty = vec![Rect {
                x: 0,
                y: 0,
                w: self.width,
                h: self.height,
            }];
            self.first = false;
        }
        overlay_cursor(&mut dirty, self.origin_x, self.origin_y, self.width, self.height);
        let tiles = encode_tiles(&bgra, self.width, &dirty)?;
        Ok(Some(Grab {
            width: self.width,
            height: self.height,
            origin_x: self.origin_x,
            origin_y: self.origin_y,
            tiles,
        }))
    }
}

struct ReleaseGuard<'a>(&'a IDXGIOutputDuplication);
impl Drop for ReleaseGuard<'_> {
    fn drop(&mut self) {
        let _ = unsafe { self.0.ReleaseFrame() };
    }
}

fn create_staging(device: &ID3D11Device, width: u32, height: u32) -> anyhow::Result<ID3D11Texture2D> {
    let desc = D3D11_TEXTURE2D_DESC {
        Width: width,
        Height: height,
        MipLevels: 1,
        ArraySize: 1,
        Format: DXGI_FORMAT_B8G8R8A8_UNORM,
        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
        Usage: D3D11_USAGE_STAGING,
        BindFlags: Default::default(),
        CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
        MiscFlags: Default::default(),
    };
    let mut tex = None;
    unsafe { device.CreateTexture2D(&desc, None, Some(&mut tex))? };
    tex.context("staging texture")
}

fn copy_mapped(mapped: &D3D11_MAPPED_SUBRESOURCE, width: u32, height: u32) -> Vec<u8> {
    let pitch = mapped.RowPitch as usize;
    let w = width as usize;
    let h = height as usize;
    let src = unsafe { std::slice::from_raw_parts(mapped.pData as *const u8, pitch * h) };
    let mut out = vec![0u8; w * h * 4];
    for y in 0..h {
        out[y * w * 4..(y + 1) * w * 4].copy_from_slice(&src[y * pitch..y * pitch + w * 4]);
    }
    out
}

fn dirty_rects(dup: &IDXGIOutputDuplication, width: u32, height: u32) -> Vec<Rect> {
    let mut needed = 0u32;
    let _ = unsafe { dup.GetFrameDirtyRects(0, std::ptr::null_mut(), &mut needed) };
    if needed == 0 {
        return Vec::new();
    }
    let count = (needed as usize) / std::mem::size_of::<RECT>();
    let mut buf = vec![RECT::default(); count.max(1)];
    if unsafe { dup.GetFrameDirtyRects(needed, buf.as_mut_ptr(), &mut needed) }.is_err() {
        return Vec::new();
    }
    buf.into_iter()
        .filter_map(|r| {
            let x = r.left.max(0) as u32;
            let y = r.top.max(0) as u32;
            let right = r.right.min(width as i32).max(0) as u32;
            let bottom = r.bottom.min(height as i32).max(0) as u32;
            if right > x && bottom > y {
                Some(Rect {
                    x,
                    y,
                    w: right - x,
                    h: bottom - y,
                })
            } else {
                None
            }
        })
        .collect()
}

fn paint_cursor(bgra: &mut [u8], width: u32, height: u32, origin_x: i32, origin_y: i32) {
    let mut pt = POINT::default();
    if unsafe { GetCursorPos(&mut pt) }.is_err() {
        return;
    }
    let cx = pt.x - origin_x;
    let cy = pt.y - origin_y;
    const MASK: [&[u8]; 16] = [
        b"X          ",
        b"XX         ",
        b"X.X        ",
        b"X..X       ",
        b"X...X      ",
        b"X....X     ",
        b"X.....X    ",
        b"X......X   ",
        b"X.......X  ",
        b"X.....XXXX ",
        b"X..XX      ",
        b"X.X X      ",
        b"XX  X      ",
        b"X    X     ",
        b"     X     ",
        b"      X    ",
    ];
    let stride = width as usize * 4;
    for (row, line) in MASK.iter().enumerate() {
        for (col, ch) in line.iter().enumerate() {
            if *ch == b' ' {
                continue;
            }
            let x = cx + col as i32;
            let y = cy + row as i32;
            if x < 0 || y < 0 || x >= width as i32 || y >= height as i32 {
                continue;
            }
            let i = y as usize * stride + x as usize * 4;
            if *ch == b'X' {
                bgra[i] = 20;
                bgra[i + 1] = 20;
                bgra[i + 2] = 20;
            } else {
                bgra[i] = 245;
                bgra[i + 1] = 245;
                bgra[i + 2] = 245;
            }
            bgra[i + 3] = 255;
        }
    }
}

fn overlay_cursor(dirty: &mut Vec<Rect>, origin_x: i32, origin_y: i32, width: u32, height: u32) {
    let mut pt = POINT::default();
    if unsafe { GetCursorPos(&mut pt) }.is_err() {
        return;
    }
    let x = (pt.x - origin_x).clamp(0, width.saturating_sub(1) as i32) as u32;
    let y = (pt.y - origin_y).clamp(0, height.saturating_sub(1) as i32) as u32;
    dirty.push(Rect {
        x: x.saturating_sub(2),
        y: y.saturating_sub(2),
        w: 18.min(width - x.saturating_sub(2)),
        h: 24.min(height - y.saturating_sub(2)),
    });
}

fn encode_tiles(bgra: &[u8], width: u32, dirty: &[Rect]) -> anyhow::Result<Vec<EncodedTile>> {
    let stride = width as usize * 4;
    let area = union_area(dirty);
    let full = (width as u64) * (bgra.len() as u64 / stride.max(1) as u64);
    let height = if stride == 0 { 0 } else { (bgra.len() / stride) as u32 };
    let rects: Vec<Rect> = if area * 10 > full * 7 {
        vec![Rect {
            x: 0,
            y: 0,
            w: width,
            h: height,
        }]
    } else {
        dirty.to_vec()
    };
    let keyframe = rects.len() == 1 && rects[0].x == 0 && rects[0].y == 0 && rects[0].w == width;
    let mut tiles = Vec::with_capacity(rects.len());
    for rect in rects {
        if rect.w == 0 || rect.h == 0 {
            continue;
        }
        let jpeg = encode_bgra_rect(bgra, stride, rect, JPEG_QUALITY)?;
        tiles.push(EncodedTile {
            x: rect.x as u16,
            y: rect.y as u16,
            w: rect.w as u16,
            h: rect.h as u16,
            jpeg,
            keyframe,
        });
    }
    Ok(tiles)
}

fn pick_output(
    adapter: &windows::Win32::Graphics::Dxgi::IDXGIAdapter,
) -> anyhow::Result<(windows::Win32::Graphics::Dxgi::IDXGIOutput, i32, i32, u32, u32)> {
    let mut i = 0u32;
    let mut first = None;
    loop {
        let output = match unsafe { adapter.EnumOutputs(i) } {
            Ok(o) => o,
            Err(_) => break,
        };
        let desc = unsafe { output.GetDesc()? };
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        const MONITORINFOF_PRIMARY: u32 = 1;
        let primary = unsafe { GetMonitorInfoW(desc.Monitor, &mut mi) }.as_bool()
            && (mi.dwFlags & MONITORINFOF_PRIMARY) != 0;
        let origin_x = desc.DesktopCoordinates.left;
        let origin_y = desc.DesktopCoordinates.top;
        let width = (desc.DesktopCoordinates.right - desc.DesktopCoordinates.left).max(1) as u32;
        let height = (desc.DesktopCoordinates.bottom - desc.DesktopCoordinates.top).max(1) as u32;
        if primary {
            return Ok((output, origin_x, origin_y, width, height));
        }
        if first.is_none() {
            first = Some((output, origin_x, origin_y, width, height));
        }
        i += 1;
    }
    first.context("no DXGI output")
}

struct GdiCap {
    width: u32,
    height: u32,
    origin_x: i32,
    origin_y: i32,
    prev: Vec<u8>,
}

impl GdiCap {
    fn new() -> anyhow::Result<Self> {
        let (origin_x, origin_y, width, height) = primary_monitor()?;
        tracing::info!(width, height, "GDI capture");
        Ok(Self {
            width,
            height,
            origin_x,
            origin_y,
            prev: Vec::new(),
        })
    }

    fn grab(&mut self) -> anyhow::Result<Option<Grab>> {
        let mut bgra = gdi_bits(self.origin_x, self.origin_y, self.width, self.height)?;
        paint_cursor(&mut bgra, self.width, self.height, self.origin_x, self.origin_y);
        let dirty = if self.prev.len() != bgra.len() {
            vec![Rect {
                x: 0,
                y: 0,
                w: self.width,
                h: self.height,
            }]
        } else {
            diff_tiles(&self.prev, &bgra, self.width, self.height)
        };
        if dirty.is_empty() {
            return Ok(None);
        }
        self.prev = bgra.clone();
        let tiles = encode_tiles(&bgra, self.width, &dirty)?;
        Ok(Some(Grab {
            width: self.width,
            height: self.height,
            origin_x: self.origin_x,
            origin_y: self.origin_y,
            tiles,
        }))
    }
}

fn diff_tiles(prev: &[u8], next: &[u8], width: u32, height: u32) -> Vec<Rect> {
    const TILE: u32 = 64;
    let mut rects = Vec::new();
    let mut y = 0;
    while y < height {
        let mut x = 0;
        let th = TILE.min(height - y);
        while x < width {
            let tw = TILE.min(width - x);
            if tile_changed(prev, next, width, x, y, tw, th) {
                rects.push(Rect { x, y, w: tw, h: th });
            }
            x += TILE;
        }
        y += TILE;
    }
    rects
}

fn tile_changed(prev: &[u8], next: &[u8], width: u32, x: u32, y: u32, w: u32, h: u32) -> bool {
    let stride = width as usize * 4;
    for row in 0..h as usize {
        let off = (y as usize + row) * stride + x as usize * 4;
        let n = w as usize * 4;
        if prev[off..off + n] != next[off..off + n] {
            return true;
        }
    }
    false
}

fn primary_monitor() -> anyhow::Result<(i32, i32, u32, u32)> {
    use windows::Win32::Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTOPRIMARY};
    use windows::Win32::UI::WindowsAndMessaging::GetDesktopWindow;
    unsafe {
        let mon = MonitorFromWindow(GetDesktopWindow(), MONITOR_DEFAULTTOPRIMARY);
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        GetMonitorInfoW(mon, &mut mi)
            .ok()
            .context("GetMonitorInfoW")?;
        let r = mi.rcMonitor;
        Ok((
            r.left,
            r.top,
            (r.right - r.left).max(1) as u32,
            (r.bottom - r.top).max(1) as u32,
        ))
    }
}

fn gdi_bits(origin_x: i32, origin_y: i32, width: u32, height: u32) -> anyhow::Result<Vec<u8>> {
    unsafe {
        let hdc = GetDC(None);
        if hdc.is_invalid() {
            anyhow::bail!("GetDC failed");
        }
        let mem = CreateCompatibleDC(Some(hdc));
        let bmp = CreateCompatibleBitmap(hdc, width as i32, height as i32);
        let old = SelectObject(mem, HGDIOBJ(bmp.0));
        BitBlt(mem, 0, 0, width as i32, height as i32, Some(hdc), origin_x, origin_y, SRCCOPY)?;
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width as i32,
                biHeight: -(height as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0 as u32,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut buf = vec![0u8; (width * height * 4) as usize];
        let lines = GetDIBits(
            mem,
            bmp,
            0,
            height,
            Some(buf.as_mut_ptr() as *mut _),
            &mut info,
            DIB_RGB_COLORS,
        );
        SelectObject(mem, old);
        let _ = DeleteObject(HGDIOBJ(bmp.0));
        let _ = DeleteDC(mem);
        ReleaseDC(None, hdc);
        if lines == 0 {
            anyhow::bail!("GetDIBits failed");
        }
        Ok(buf)
    }
}


