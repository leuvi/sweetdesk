use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::json;
use std::sync::Arc;
use tokio::sync::Mutex;
use tokio::time::{self, Duration};
use tokio_tungstenite::{connect_async, tungstenite::Message};
use tracing::{info, warn};

use crate::identity::Identity;
use crate::platform::SessionPerms;
use crate::render::{shared_input, InputState};
use crate::session::{relay_url, run_session, SessionCfg};

const CONSENT_TIMEOUT_SECS: u32 = 30;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Consent {
    Allowed,
    Denied,
    TimedOut,
}

#[derive(Debug, Deserialize)]
struct Incoming {
    t: String,
    session_id: Option<String>,
    relay_path: Option<String>,
    token: Option<String>,
    need_consent: Option<bool>,
    user: Option<String>,
    device_key: Option<String>,
    perms: Option<PermsIn>,
}

#[derive(Debug, Deserialize)]
struct PermsIn {
    input: Option<bool>,
    #[serde(rename = "clipboardIn")]
    clipboard_in: Option<bool>,
    #[serde(rename = "clipboardOut")]
    clipboard_out: Option<bool>,
}

type WsStream =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;
type ControlWrite = Arc<Mutex<futures_util::stream::SplitSink<WsStream, Message>>>;

pub async fn run(
    server: String,
    enroll_token: String,
    identity: Identity,
    fake: bool,
    as_service: bool,
) -> anyhow::Result<()> {
    let url = format!("{}/agent", server.trim_end_matches('/'));
    info!(%url, device = %identity.device_id, "connecting control");

    let (ws, _) = connect_async(&url).await?;
    let (mut write, mut read) = ws.split();

    let hello = match &identity.device_key {
        Some(key) => json!({
            "v": 1,
            "t": "hello",
            "kind": "agent",
            "device_id": identity.device_id,
            "device_key": key,
            "supports_device_key": true,
            "name": identity.name,
            "os": std::env::consts::OS,
            "caps": ["desktop", "clipboard"],
        }),
        None => json!({
            "v": 1,
            "t": "hello",
            "kind": "agent",
            "device_id": identity.device_id,
            "supports_device_key": true,
            "name": identity.name,
            "os": std::env::consts::OS,
            "caps": ["desktop", "clipboard"],
            "enroll_token": enroll_token,
        }),
    };
    write.send(Message::Text(hello.to_string().into())).await?;

    let write: ControlWrite = Arc::new(Mutex::new(write));

    let mut heartbeat = time::interval(Duration::from_secs(15));
    let mut cancel_tx = {
        let (tx, _rx) = tokio::sync::watch::channel(false);
        tx
    };
    let input: Arc<std::sync::Mutex<InputState>> = shared_input();

    loop {
        tokio::select! {
            _ = heartbeat.tick() => {
                let msg = Message::Text(json!({"v":1,"t":"heartbeat"}).to_string().into());
                let _ = write.lock().await.send(msg).await;
            }
            msg = read.next() => {
                match msg {
                    Some(Ok(Message::Text(text))) => {
                        handle_control(
                            &text,
                            &server,
                            &identity,
                            input.clone(),
                            &mut cancel_tx,
                            write.clone(),
                            fake,
                            as_service,
                        )
                        .await;
                    }
                    Some(Ok(Message::Close(_))) | None => {
                        warn!("control closed");
                        break;
                    }
                    Some(Err(err)) => {
                        warn!(%err, "control error");
                        break;
                    }
                    _ => {}
                }
            }
        }
    }
    Ok(())
}

async fn handle_control(
    text: &str,
    server: &str,
    identity: &Identity,
    input: Arc<std::sync::Mutex<InputState>>,
    cancel_tx: &mut tokio::sync::watch::Sender<bool>,
    write: ControlWrite,
    fake: bool,
    as_service: bool,
) {
    let Ok(msg) = serde_json::from_str::<Incoming>(text) else {
        return;
    };
    match msg.t.as_str() {
        "welcome" => {
            info!("agent welcome");
            if let Some(key) = msg.device_key.clone() {
                let persisted = if identity.device_key.as_deref() == Some(key.as_str()) {
                    true
                } else {
                    let mut updated = identity.clone();
                    updated.device_key = Some(key.clone());
                    if let Err(err) = crate::identity::save(&updated) {
                        warn!(%err, "failed to persist device key");
                        false
                    } else {
                        info!("device key persisted");
                        true
                    }
                };
                if persisted {
                    let ack = json!({
                        "v": 1,
                        "t": "credential.ack",
                        "device_key": key,
                    });
                    if let Err(err) = write
                        .lock()
                        .await
                        .send(Message::Text(ack.to_string().into()))
                        .await
                    {
                        warn!(%err, "failed to confirm device credential");
                    }
                }
            }
        }
        "heartbeat" => {}
        "session.open" => {
            let (Some(relay_path), Some(token), Some(session_id)) =
                (msg.relay_path, msg.token, msg.session_id)
            else {
                return;
            };
            let perms = SessionPerms {
                input: msg.perms.as_ref().and_then(|p| p.input).unwrap_or(true),
                clipboard_in: msg
                    .perms
                    .as_ref()
                    .and_then(|p| p.clipboard_in)
                    .unwrap_or(true),
                clipboard_out: msg
                    .perms
                    .as_ref()
                    .and_then(|p| p.clipboard_out)
                    .unwrap_or(true),
            };
            let need_consent = msg.need_consent.unwrap_or(false);
            let user = msg.user.unwrap_or_else(|| "someone".into());

            // cancel any previous session, then hand the fresh cancel rx to the new one
            let _ = cancel_tx.send(true);
            let (_tx, rx) = tokio::sync::watch::channel(false);
            *cancel_tx = _tx;

            let url = relay_url(server, &relay_path, &token);
            let name = identity.name.clone();
            info!(%session_id, need_consent, fake, as_service, "opening desktop session");

            tokio::spawn(async move {
                if need_consent {
                    match ask_consent(&user).await {
                        Consent::Allowed => {}
                        verdict @ (Consent::Denied | Consent::TimedOut) => {
                            let reason = match verdict {
                                Consent::TimedOut => "timeout",
                                _ => "declined",
                            };
                            warn!(%session_id, reason, "session rejected locally");
                            let reject = json!({
                                "v": 1,
                                "t": "session.reject",
                                "session_id": session_id,
                                "reason": reason,
                            });
                            let _ = write
                                .lock()
                                .await
                                .send(Message::Text(reject.to_string().into()))
                                .await;
                            return;
                        }
                    }
                }
                if as_service {
                    #[cfg(windows)]
                    if let Err(err) = crate::spawn::spawn_helper(&url) {
                        warn!(%err, "failed to spawn session helper");
                    }
                    #[cfg(not(windows))]
                    warn!("service helper is Windows-only");
                } else {
                    if let Err(err) =
                        run_session(url, name, input, rx, SessionCfg { fake, perms }).await
                    {
                        warn!(%err, "session ended");
                    }
                }
            });
        }
        "session.close" => {
            let _ = cancel_tx.send(true);
        }
        "error" => warn!(%text, "server error"),
        _ => {}
    }
}

async fn ask_consent(user: &str) -> Consent {
    #[cfg(windows)]
    {
        let user = user.to_string();
        match tokio::task::spawn_blocking(move || {
            crate::ui::prompt_consent(&user, CONSENT_TIMEOUT_SECS)
        })
        .await
        {
            Ok(c) => c,
            Err(err) => {
                warn!(%err, "consent task failed");
                Consent::Denied
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = user;
        info!("consent auto-accepted on non-Windows dev builds");
        Consent::Allowed
    }
}
