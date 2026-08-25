#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod control;
mod embed;
mod font;
mod identity;
mod platform;
mod protocol;
mod render;
mod session;

#[cfg(windows)]
mod service;
#[cfg(windows)]
mod spawn;
#[cfg(windows)]
mod ui;

use clap::Parser;
use tracing_subscriber::EnvFilter;

use crate::identity::Identity;
use crate::render::shared_input;
use crate::session::{run_session, SessionCfg};

#[derive(Parser, Debug)]
#[command(name = "sweetdesk-agent", about = "SweetDesk remote desktop agent")]
struct Args {
    #[arg(long)]
    server: Option<String>,
    #[arg(long)]
    token: Option<String>,
    #[arg(long)]
    name: Option<String>,
    #[arg(long)]
    fake: bool,
    #[arg(long)]
    install: bool,
    #[arg(long)]
    uninstall: bool,
    #[arg(long)]
    service: bool,
    #[arg(long)]
    helper: bool,
    #[arg(long)]
    relay: Option<String>,
    #[arg(long)]
    quiet: bool,
}

fn init_log() {
    let file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(identity::exe_dir().join("sweetdesk-agent.log"));
    let filter = EnvFilter::from_default_env().add_directive("info".parse().unwrap_or_default());
    match file {
        Ok(f) => {
            let _ = tracing_subscriber::fmt()
                .with_env_filter(filter)
                .with_writer(std::sync::Mutex::new(f))
                .try_init();
        }
        Err(_) => {
            let _ = tracing_subscriber::fmt().with_env_filter(filter).try_init();
        }
    }
}

fn main() -> anyhow::Result<()> {
    init_log();
    crate::platform::try_dpi_aware();
    let args = Args::parse();

    #[cfg(windows)]
    if args.service {
        return service::run_dispatcher();
    }
    #[cfg(windows)]
    if args.install {
        match service::install() {
            Ok(()) => {
                if !args.quiet {
                    ui::notify(true, "SweetDesk Agent is installed and running as a service.");
                }
                return Ok(());
            }
            Err(err) => {
                if !args.quiet {
                    ui::notify(false, &format!("Install failed: {err}"));
                }
                return Err(err);
            }
        }
    }
    #[cfg(windows)]
    if args.uninstall {
        service::uninstall()?;
        if !args.quiet {
            ui::notify(true, "SweetDesk Agent service removed.");
        }
        return Ok(());
    }

    let embed = embed::read().unwrap_or_default();
    let cli_config = args.server.is_some() || args.token.is_some();
    let server = args
        .server
        .clone()
        .or(embed.server)
        .unwrap_or_else(|| "ws://127.0.0.1:8787".into());
    let token = args
        .token
        .clone()
        .or(embed.token)
        .unwrap_or_else(|| "dev-enroll".into());

    #[cfg(windows)]
    if !args.helper && !args.quiet && !cli_config && ui::launched_without_console() {
        match ui::prompt_install_or_run() {
            ui::Prompt::Exit => return Ok(()),
            ui::Prompt::Install => {
                if ui::is_elevated() {
                    service::install()?;
                    ui::notify(true, "SweetDesk Agent is installed and running as a service.");
                } else {
                    ui::elevate_install()?;
                }
                return Ok(());
            }
            ui::Prompt::Run => {}
        }
    }

    let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build()?;
    if args.helper {
        let relay = args.relay.ok_or_else(|| anyhow::anyhow!("--relay is required with --helper"))?;
        return rt.block_on(helper_loop(relay));
    }

    rt.block_on(interactive_loop(server, token, args.name, args.fake))
}

async fn helper_loop(relay: String) -> anyhow::Result<()> {
    tracing::info!(%relay, "desktop helper starting");
    let (tx, rx) = tokio::sync::watch::channel(false);
    let _hold = tx;
    run_session(
        relay,
        identity::default_name(),
        shared_input(),
        rx,
        SessionCfg {
            fake: false,
            perms: crate::platform::SessionPerms::default(),
        },
    )
    .await
}

async fn interactive_loop(server: String, token: String, name: Option<String>, fake: bool) -> anyhow::Result<()> {
    let mut identity: Identity = identity::load_or_create(name)?;
    tracing::info!(
        device = %identity.device_id,
        name = %identity.name,
        %server,
        fake,
        "starting agent"
    );
    loop {
        match control::run(server.clone(), token.clone(), identity.clone(), fake, false).await {
            Ok(()) => tracing::warn!("control ended, reconnecting in 2s"),
            Err(err) => tracing::warn!(%err, "control failed, reconnecting in 2s"),
        }
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        // reload identity: the first connect may have enrolled us and stored a device key
        if let Ok(fresh) = identity::load_or_create(None) {
            identity = fresh;
        }
    }
}
