#![cfg(windows)]

use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP, MOUSEEVENTF_ABSOLUTE,
    MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE,
    MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_VIRTUALDESK, MOUSEEVENTF_WHEEL, MOUSEEVENTF_XDOWN,
    MOUSEEVENTF_XUP, MOUSEINPUT,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
};

use crate::platform::keys::vk_from_code;
use crate::protocol::{KeyEvent, MouseEvent, MOUSE_DOWN, MOUSE_MOVE, MOUSE_UP, MOUSE_WHEEL};

pub struct Pointer {
    last_buttons: u8,
    pub origin_x: i32,
    pub origin_y: i32,
}

impl Pointer {
    pub fn new(origin_x: i32, origin_y: i32) -> Self {
        Self {
            last_buttons: 0,
            origin_x,
            origin_y,
        }
    }

    pub fn mouse(&mut self, ev: &MouseEvent) -> anyhow::Result<()> {
        let screen_x = self.origin_x + ev.x as i32;
        let screen_y = self.origin_y + ev.y as i32;
        let (nx, ny) = normalize(screen_x, screen_y);
        send_mouse(nx, ny, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK, 0)?;

        match ev.action {
            MOUSE_WHEEL => {
                if ev.wheel != 0 {
                    send_mouse(0, 0, MOUSEEVENTF_WHEEL, 120 * ev.wheel as i32)?;
                }
            }
            MOUSE_DOWN | MOUSE_UP | MOUSE_MOVE => {
                let down = ev.action != MOUSE_UP;
                let buttons = if ev.action == MOUSE_MOVE { ev.buttons } else if down {
                    self.last_buttons | ev.buttons
                } else {
                    self.last_buttons & !button_from_event(ev)
                };
                apply_button_diff(self.last_buttons, if ev.action == MOUSE_MOVE { ev.buttons } else { buttons })?;
                self.last_buttons = if ev.action == MOUSE_MOVE { ev.buttons } else { buttons };
            }
            _ => {}
        }
        Ok(())
    }

    pub fn key(&self, ev: &KeyEvent) -> anyhow::Result<()> {
        let Some(vk) = vk_from_code(&ev.code) else {
            tracing::debug!(code = %ev.code, "unmapped key");
            return Ok(());
        };
        let mut input = INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY(vk),
                    wScan: 0,
                    dwFlags: if ev.down {
                        Default::default()
                    } else {
                        KEYEVENTF_KEYUP
                    },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let sent = unsafe { SendInput(std::slice::from_mut(&mut input), std::mem::size_of::<INPUT>() as i32) };
        if sent != 1 {
            anyhow::bail!("SendInput key failed");
        }
        Ok(())
    }
}

fn button_from_event(ev: &MouseEvent) -> u8 {
    if ev.buttons != 0 {
        return ev.buttons;
    }
    1
}

fn apply_button_diff(prev: u8, next: u8) -> anyhow::Result<()> {
    let changed = prev ^ next;
    if changed & 1 != 0 {
        send_mouse(0, 0, if next & 1 != 0 { MOUSEEVENTF_LEFTDOWN } else { MOUSEEVENTF_LEFTUP }, 0)?;
    }
    if changed & 2 != 0 {
        send_mouse(0, 0, if next & 2 != 0 { MOUSEEVENTF_RIGHTDOWN } else { MOUSEEVENTF_RIGHTUP }, 0)?;
    }
    if changed & 4 != 0 {
        send_mouse(0, 0, if next & 4 != 0 { MOUSEEVENTF_MIDDLEDOWN } else { MOUSEEVENTF_MIDDLEUP }, 0)?;
    }
    if changed & 8 != 0 {
        send_mouse(0, 0, if next & 8 != 0 { MOUSEEVENTF_XDOWN } else { MOUSEEVENTF_XUP }, 1)?;
    }
    Ok(())
}

fn normalize(x: i32, y: i32) -> (i32, i32) {
    let vx = unsafe { GetSystemMetrics(SM_XVIRTUALSCREEN) };
    let vy = unsafe { GetSystemMetrics(SM_YVIRTUALSCREEN) };
    let vw = unsafe { GetSystemMetrics(SM_CXVIRTUALSCREEN) }.max(1);
    let vh = unsafe { GetSystemMetrics(SM_CYVIRTUALSCREEN) }.max(1);
    let nx = ((x - vx) as i64 * 65535) / (vw as i64 - 1).max(1);
    let ny = ((y - vy) as i64 * 65535) / (vh as i64 - 1).max(1);
    (nx as i32, ny as i32)
}

fn send_mouse(dx: i32, dy: i32, flags: windows::Win32::UI::Input::KeyboardAndMouse::MOUSE_EVENT_FLAGS, data: i32) -> anyhow::Result<()> {
    let mut input = INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx,
                dy,
                mouseData: data as u32,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    let sent = unsafe { SendInput(std::slice::from_mut(&mut input), std::mem::size_of::<INPUT>() as i32) };
    if sent != 1 {
        anyhow::bail!("SendInput mouse failed");
    }
    Ok(())
}

pub fn try_dpi_aware() {
    use windows::Win32::UI::HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
}

impl Pointer {
    pub fn set_origin(&mut self, x: i32, y: i32) {
        self.origin_x = x;
        self.origin_y = y;
    }
}
