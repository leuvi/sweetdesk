#![cfg(windows)]

use windows::core::{w, PCWSTR, PWSTR};
use windows::Win32::Foundation::HANDLE;
use windows::Win32::System::Threading::{GetCurrentProcess, GetCurrentProcessId, OpenProcessToken};
use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
use windows::Win32::System::Console::GetConsoleWindow;
use windows::Win32::System::RemoteDesktop::{WTSSendMessageW, WTS_CURRENT_SERVER_HANDLE, WTSGetActiveConsoleSessionId, ProcessIdToSessionId};
use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
use windows::Win32::UI::WindowsAndMessaging::{
    MessageBoxW, IDNO, IDYES, MB_ICONQUESTION, MB_YESNO, MB_YESNOCANCEL, SW_SHOWNORMAL,
};

use crate::control::Consent;

pub enum Prompt {
    Install,
    Run,
    Exit,
}

/// Which session a user-visible prompt should target: our own session when we
/// run interactively, the active console session when we run as a service.
fn prompt_session() -> u32 {
    let mut current = 0u32;
    unsafe {
        let _ = ProcessIdToSessionId(GetCurrentProcessId(), &mut current);
    }
    if current == 0 {
        let console = unsafe { WTSGetActiveConsoleSessionId() };
        if console != 0xFFFFFFFF {
            return console;
        }
    }
    current
}

/// Ask the person at the console whether `user` may connect.
/// Shown in the target session so it also works from the session-0 service.
pub fn prompt_consent(user: &str, timeout_secs: u32) -> Consent {
    use windows::Win32::UI::WindowsAndMessaging::{MB_ICONWARNING, MESSAGEBOX_RESULT, IDTIMEOUT};

    let session = prompt_session();
    let title: Vec<u16> = "SweetDesk".encode_utf16().chain(std::iter::once(0)).collect();
    let text = format!(
        "\"{user}\" wants to view and control this computer.\n\nAllow this connection?"
    );
    let message: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();

    let mut response = MESSAGEBOX_RESULT::default();
    let ok = unsafe {
        WTSSendMessageW(
            Some(WTS_CURRENT_SERVER_HANDLE),
            session,
            PCWSTR(title.as_ptr()),
            ((title.len() - 1) * 2) as u32,
            PCWSTR(message.as_ptr()),
            ((message.len() - 1) * 2) as u32,
            MB_YESNO | MB_ICONWARNING,
            timeout_secs,
            &mut response,
            true,
        )
    };
    if ok.is_err() {
        tracing::warn!(session, "consent prompt could not be shown");
        return Consent::Denied;
    }
    if response == IDYES {
        Consent::Allowed
    } else if response == IDTIMEOUT {
        Consent::TimedOut
    } else {
        Consent::Denied
    }
}

pub fn launched_without_console() -> bool {
    let hwnd = unsafe { GetConsoleWindow() };
    hwnd.0.is_null() || hwnd.is_invalid()
}

pub fn prompt_install_or_run() -> Prompt {
    let result = unsafe {
        MessageBoxW(
            None,
            w!("Install as a Windows service (needs administrator)?\n\nYes = install and start\nNo = run now in this session\nCancel = exit"),
            w!("SweetDesk Agent"),
            MB_YESNOCANCEL | MB_ICONQUESTION,
        )
    };
    if result == IDYES {
        Prompt::Install
    } else if result == IDNO {
        Prompt::Run
    } else {
        Prompt::Exit
    }
}

pub fn is_elevated() -> bool {
    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
            return false;
        }
        let mut elev = TOKEN_ELEVATION::default();
        let mut ret = 0u32;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            Some((&mut elev as *mut TOKEN_ELEVATION).cast()),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut ret,
        );
        let _ = windows::Win32::Foundation::CloseHandle(token);
        ok.is_ok() && elev.TokenIsElevated != 0
    }
}

pub fn elevate_install() -> anyhow::Result<()> {
    let exe = std::env::current_exe()?;
    let mut file: Vec<u16> = exe.display().to_string().encode_utf16().chain(std::iter::once(0)).collect();
    let mut params: Vec<u16> = "--install".encode_utf16().chain(std::iter::once(0)).collect();
    let mut info = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(file.as_mut_ptr()),
        lpParameters: PCWSTR(params.as_mut_ptr()),
        nShow: SW_SHOWNORMAL.0 as i32,
        ..Default::default()
    };
    unsafe { ShellExecuteExW(&mut info) }?;
    Ok(())
}

pub fn notify(ok: bool, text: &str) {
    use windows::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_ICONINFORMATION, MB_OK};
    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let icon = if ok { MB_ICONINFORMATION } else { MB_ICONERROR };
    unsafe {
        MessageBoxW(None, PCWSTR(wide.as_ptr()), w!("SweetDesk Agent"), MB_OK | icon);
    }
}

#[allow(dead_code)]
fn _pwstr(_p: PWSTR) {}
