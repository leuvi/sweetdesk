#![cfg(windows)]

use anyhow::Context;
use std::ffi::OsString;
use std::sync::mpsc;
use std::time::Duration;
use windows_service::define_windows_service;
use windows_service::service::{
    ServiceAccess, ServiceControl, ServiceControlAccept, ServiceErrorControl, ServiceExitCode, ServiceInfo,
    ServiceStartType, ServiceState, ServiceStatus, ServiceType,
};
use windows_service::service_control_handler::{self, ServiceControlHandlerResult};
use windows_service::service_dispatcher;
use windows_service::service_manager::{ServiceManager, ServiceManagerAccess};

use crate::embed;
use crate::identity;

pub const SERVICE_NAME: &str = "SweetDeskAgent";
const SERVICE_DISPLAY: &str = "SweetDesk Agent";
const SERVICE_TYPE: ServiceType = ServiceType::OWN_PROCESS;

define_windows_service!(ffi_service_main, service_main);

pub fn run_dispatcher() -> anyhow::Result<()> {
    service_dispatcher::start(SERVICE_NAME, ffi_service_main).context("service dispatcher")?;
    Ok(())
}

fn service_main(_args: Vec<OsString>) {
    if let Err(err) = run_service() {
        tracing::error!(%err, "service stopped with error");
    }
}

async fn wait_shutdown(rx: &mpsc::Receiver<()>) {
    loop {
        if rx.try_recv().is_ok() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(400)).await;
    }
}

fn run_service() -> anyhow::Result<()> {
    let (shutdown_tx, shutdown_rx) = mpsc::channel();
    let status_handle = service_control_handler::register(SERVICE_NAME, move |event| match event {
        ServiceControl::Stop | ServiceControl::Preshutdown => {
            let _ = shutdown_tx.send(());
            ServiceControlHandlerResult::NoError
        }
        ServiceControl::Interrogate => ServiceControlHandlerResult::NoError,
        _ => ServiceControlHandlerResult::NotImplemented,
    })?;

    status_handle.set_service_status(ServiceStatus {
        service_type: SERVICE_TYPE,
        current_state: ServiceState::Running,
        controls_accepted: ServiceControlAccept::STOP | ServiceControlAccept::PRESHUTDOWN,
        exit_code: ServiceExitCode::Win32(0),
        checkpoint: 0,
        wait_hint: Duration::default(),
        process_id: None,
    })?;

    let embed = embed::read().unwrap_or_default();
    let server = embed.server.unwrap_or_else(|| "ws://127.0.0.1:8787".into());
    let token = embed.token.unwrap_or_else(|| "dev-enroll".into());
    let identity = identity::load_or_create(None)?;

    let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build()?;
    rt.block_on(async move {
        let mut identity = identity;
        loop {
            if shutdown_rx.try_recv().is_ok() {
                tracing::info!("service stop requested");
                break;
            }
            let run = crate::control::run(server.clone(), token.clone(), identity.clone(), false, true);
            tokio::select! {
                res = run => {
                    match res {
                        Ok(()) => tracing::warn!("control disconnected, reconnecting in 2s"),
                        Err(err) => tracing::warn!(%err, "control failed, reconnecting in 2s"),
                    }
                }
                _ = wait_shutdown(&shutdown_rx) => {
                    tracing::info!("service stop requested");
                    break;
                }
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
            // reload identity: the first connect may have enrolled us and stored a device key
            if let Ok(fresh) = identity::load_or_create(None) {
                identity = fresh;
            }
        }
    });

    status_handle.set_service_status(ServiceStatus {
        service_type: SERVICE_TYPE,
        current_state: ServiceState::Stopped,
        controls_accepted: ServiceControlAccept::empty(),
        exit_code: ServiceExitCode::Win32(0),
        checkpoint: 0,
        wait_hint: Duration::default(),
        process_id: None,
    })?;
    Ok(())
}

pub fn install_dir() -> std::path::PathBuf {
    let pf = std::env::var("ProgramFiles").unwrap_or_else(|_| r"C:\Program Files".into());
    std::path::PathBuf::from(pf).join("SweetDesk")
}

pub fn install() -> anyhow::Result<()> {
    let src = std::env::current_exe().context("current_exe")?;
    let dir = install_dir();
    std::fs::create_dir_all(&dir).with_context(|| format!("create {}", dir.display()))?;
    let dest = dir.join("sweetdesk-agent.exe");
    if src.canonicalize().ok() != dest.canonicalize().ok() {
        std::fs::copy(&src, &dest).with_context(|| format!("copy to {}", dest.display()))?;
    }

    let manager = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CREATE_SERVICE)?;
    let info = ServiceInfo {
        name: OsString::from(SERVICE_NAME),
        display_name: OsString::from(SERVICE_DISPLAY),
        service_type: SERVICE_TYPE,
        start_type: ServiceStartType::AutoStart,
        error_control: ServiceErrorControl::Normal,
        executable_path: dest.clone(),
        launch_arguments: vec![OsString::from("--service")],
        dependencies: vec![],
        account_name: None,
        account_password: None,
    };

    match manager.create_service(&info, ServiceAccess::START | ServiceAccess::QUERY_STATUS | ServiceAccess::STOP) {
        Ok(svc) => {
            svc.start::<String>(&[])?;
        }
        Err(windows_service::Error::Winapi(err)) if err.raw_os_error() == Some(1073) => {
            // already exists
            let svc = manager.open_service(SERVICE_NAME, ServiceAccess::START | ServiceAccess::QUERY_STATUS)?;
            let _ = svc.start::<String>(&[]);
        }
        Err(err) => return Err(err.into()),
    }
    tracing::info!(path = %dest.display(), "service installed");
    Ok(())
}

pub fn uninstall() -> anyhow::Result<()> {
    let manager = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)?;
    let service = manager.open_service(
        SERVICE_NAME,
        ServiceAccess::STOP | ServiceAccess::DELETE | ServiceAccess::QUERY_STATUS,
    )?;
    let _ = service.stop();
    service.delete()?;
    Ok(())
}
