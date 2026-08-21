#![cfg(windows)]

use anyhow::Context;
use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HANDLE, LUID};
use windows::Win32::Security::{
    AdjustTokenPrivileges, DuplicateTokenEx, LookupPrivilegeValueW, LUID_AND_ATTRIBUTES,
    SecurityImpersonation, SE_PRIVILEGE_ENABLED, TokenPrimary, TOKEN_ADJUST_DEFAULT,
    TOKEN_ADJUST_PRIVILEGES, TOKEN_ADJUST_SESSIONID, TOKEN_ASSIGN_PRIMARY, TOKEN_DUPLICATE,
    TOKEN_QUERY, TOKEN_PRIVILEGES,
};
use windows::Win32::System::Environment::{CreateEnvironmentBlock, DestroyEnvironmentBlock};
use windows::Win32::System::RemoteDesktop::{
    WTSEnumerateProcessesW, WTS_CURRENT_SERVER_HANDLE, WTSGetActiveConsoleSessionId,
    WTS_PROCESS_INFOW, WTSQueryUserToken, WTSFreeMemory,
};
use windows::Win32::System::Threading::{
    CreateProcessAsUserW, OpenProcess, OpenProcessToken, CREATE_NO_WINDOW,
    CREATE_UNICODE_ENVIRONMENT, PROCESS_INFORMATION, PROCESS_QUERY_LIMITED_INFORMATION,
    STARTUPINFOW,
};

/// Spawn the desktop helper in the active console session.
///
/// Prefers the logged-in user's session (normal case). When nobody is logged
/// in, falls back to the winlogon token of the console session so the logon
/// screen itself can be viewed and controlled (service mode only makes sense
/// here; a plain user process cannot get that token).
pub fn spawn_helper(relay_url: &str) -> anyhow::Result<()> {
    let session = unsafe { WTSGetActiveConsoleSessionId() };
    if session == 0xFFFFFFFF {
        anyhow::bail!("no console session");
    }

    let mut user_token = HANDLE::default();
    let have_user = unsafe { WTSQueryUserToken(session, &mut user_token) }.is_ok();
    if have_user {
        let res = spawn_in_session(user_token, "winsta0\\default", relay_url);
        unsafe {
            let _ = CloseHandle(user_token);
        }
        return res;
    }

    tracing::info!("no logged-in user; trying logon-screen helper");
    let winlogon = winlogon_token(session).context("winlogon token")?;
    let mut last_err: Option<anyhow::Error> = None;
    for desktop in ["winsta0\\winlogon", "winsta0\\default"] {
        match spawn_in_session(winlogon, desktop, relay_url) {
            Ok(()) => {
                unsafe {
                    let _ = CloseHandle(winlogon);
                }
                return Ok(());
            }
            Err(err) => {
                tracing::warn!(desktop, %err, "helper spawn failed for desktop");
                last_err = Some(err);
            }
        }
    }
    unsafe {
        let _ = CloseHandle(winlogon);
    }
    Err(last_err.unwrap_or_else(|| anyhow::anyhow!("helper spawn failed")))
}

/// Duplicate `token` into a primary token and launch the helper process with it.
fn spawn_in_session(user_token: HANDLE, desktop: &str, relay_url: &str) -> anyhow::Result<()> {
    let mut primary = HANDLE::default();
    let access =
        TOKEN_ASSIGN_PRIMARY | TOKEN_DUPLICATE | TOKEN_QUERY | TOKEN_ADJUST_DEFAULT | TOKEN_ADJUST_SESSIONID;
    let dup = unsafe {
        DuplicateTokenEx(user_token, access, None, SecurityImpersonation, TokenPrimary, &mut primary)
    };
    dup.context("DuplicateTokenEx")?;

    let exe = std::env::current_exe().context("current_exe")?;
    let cmd = format!("\"{}\" --helper --relay {}", exe.display(), relay_url);
    let mut cmd_wide: Vec<u16> = cmd.encode_utf16().chain(std::iter::once(0)).collect();
    let mut desktop_wide: Vec<u16> = desktop.encode_utf16().chain(std::iter::once(0)).collect();

    let mut env = std::ptr::null_mut();
    unsafe { CreateEnvironmentBlock(&mut env, Some(primary), false) }.context("CreateEnvironmentBlock")?;

    let si = STARTUPINFOW {
        cb: std::mem::size_of::<STARTUPINFOW>() as u32,
        lpDesktop: PWSTR(desktop_wide.as_mut_ptr()),
        ..Default::default()
    };
    let mut pi = PROCESS_INFORMATION::default();
    let created = unsafe {
        CreateProcessAsUserW(
            Some(primary),
            None,
            Some(PWSTR(cmd_wide.as_mut_ptr())),
            None,
            None,
            false,
            CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW,
            Some(env),
            None,
            &si,
            &mut pi,
        )
    };
    unsafe {
        let _ = DestroyEnvironmentBlock(env);
        let _ = CloseHandle(primary);
    }
    created.context("CreateProcessAsUserW")?;
    unsafe {
        let _ = CloseHandle(pi.hThread);
        let _ = CloseHandle(pi.hProcess);
    }
    tracing::info!("spawned desktop helper on {desktop}");
    Ok(())
}

/// Grab the (duplicated) token of winlogon.exe running in `session`.
/// The service is SYSTEM, so with SeDebugPrivilege it can borrow that token.
fn winlogon_token(session: u32) -> anyhow::Result<HANDLE> {
    enable_debug_privilege().context("SeDebugPrivilege")?;

    let mut procs: *mut WTS_PROCESS_INFOW = std::ptr::null_mut();
    let mut count = 0u32;
    unsafe {
        WTSEnumerateProcessesW(Some(WTS_CURRENT_SERVER_HANDLE), 0, 1, &mut procs, &mut count)
            .context("WTSEnumerateProcessesW")?
    };

    let mut pid = 0u32;
    for i in 0..count as usize {
        let info = unsafe { &*procs.add(i) };
        let name = unsafe { info.pProcessName.to_string().unwrap_or_default() };
        if name.eq_ignore_ascii_case("winlogon.exe") && info.SessionId == session {
            pid = info.ProcessId;
            break;
        }
    }
    unsafe {
        WTSFreeMemory(procs.cast());
    }
    if pid == 0 {
        anyhow::bail!("winlogon.exe not found in session {session}");
    }

    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }
        .context("OpenProcess(winlogon)")?;
    let mut token = HANDLE::default();
    unsafe {
        OpenProcessToken(
            process,
            TOKEN_DUPLICATE | TOKEN_ASSIGN_PRIMARY | TOKEN_QUERY | TOKEN_ADJUST_DEFAULT | TOKEN_ADJUST_SESSIONID,
            &mut token,
        )
        .context("OpenProcessToken(winlogon)")?;
    }
    unsafe {
        let _ = CloseHandle(process);
    }

    let mut primary = HANDLE::default();
    let access =
        TOKEN_ASSIGN_PRIMARY | TOKEN_DUPLICATE | TOKEN_QUERY | TOKEN_ADJUST_DEFAULT | TOKEN_ADJUST_SESSIONID;
    let dup = unsafe {
        DuplicateTokenEx(token, access, None, SecurityImpersonation, TokenPrimary, &mut primary)
    };
    unsafe {
        let _ = CloseHandle(token);
    }
    dup.context("DuplicateTokenEx(winlogon)")?;
    Ok(primary)
}

fn enable_debug_privilege() -> anyhow::Result<()> {
    use windows::Win32::System::Threading::GetCurrentProcess;

    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES, &mut token)
            .context("OpenProcessToken(self)")?;

        let name: Vec<u16> = "SeDebugPrivilege\0".encode_utf16().collect();
        let mut luid = LUID::default();
        LookupPrivilegeValueW(None, PCWSTR(name.as_ptr()), &mut luid).context("LookupPrivilegeValueW")?;

        let mut privileges = TOKEN_PRIVILEGES {
            PrivilegeCount: 1,
            Privileges: [LUID_AND_ATTRIBUTES {
                Luid: luid,
                Attributes: SE_PRIVILEGE_ENABLED,
            }],
        };
        // AdjustTokenPrivileges succeeds even when the privilege is absent;
        // the failure surfaces later when opening winlogon.
        let _ = AdjustTokenPrivileges(token, false, Some(&mut privileges), 0, None, None);
        let _ = CloseHandle(token);
        Ok(())
    }
}
