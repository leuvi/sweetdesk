use futures_util::{SinkExt, StreamExt};
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;
use tokio::time::{self, Duration};
use tokio_tungstenite::{connect_async, tungstenite::Message};
use tracing::{info, warn};

use crate::platform::{self, SessionPerms};
use crate::protocol::{
    decode_clipboard_text, decode_frame, decode_key, decode_mouse, encode_clipboard_text, encode_desktop_info,
    encode_tile, TYPE_CLIPBOARD, TYPE_KEY, TYPE_MOUSE,
};
use crate::render::{jpeg_frame, InputState, DESK_H, DESK_W};

pub struct SessionCfg {
    pub fake: bool,
    pub perms: SessionPerms,
}

pub async fn run_session(
    url: String,
    name: String,
    input: Arc<Mutex<InputState>>,
    mut cancel: tokio::sync::watch::Receiver<bool>,
    cfg: SessionCfg,
) -> anyhow::Result<()> {
    info!(%url, fake = cfg.fake, "connecting relay");
    let (ws, _) = connect_async(&url).await?;
    let (mut write, mut read) = ws.split();
    let (tx, mut rx) = mpsc::channel::<Vec<u8>>(16);
    let tx_in = tx.clone();

    let writer = tokio::spawn(async move {
        while let Some(pkt) = rx.recv().await {
            if write.send(Message::Binary(pkt.into())).await.is_err() {
                break;
            }
        }
    });

    #[cfg(windows)]
    let pointer = Arc::new(Mutex::new(platform::Pointer::new(0, 0)));
    #[cfg(windows)]
    let clip_seq = Arc::new(Mutex::new(platform::clipboard_seq()));

    let encoder = if cfg.fake {
        tokio::spawn(fake_loop(tx.clone(), input.clone(), name))
    } else {
        #[cfg(windows)]
        {
            let p = pointer.clone();
            tokio::spawn(real_loop(tx.clone(), p))
        }
        #[cfg(not(windows))]
        tokio::spawn(real_loop(tx.clone()))
    };

    loop {
        tokio::select! {
            _ = cancel.changed() => {
                if *cancel.borrow() {
                    info!("session cancelled");
                    break;
                }
            }
            msg = read.next() => {
                match msg {
                    Some(Ok(Message::Binary(data))) => {
                        handle_binary(
                            &data,
                            &input,
                            &tx_in,
                            &cfg.perms,
                            cfg.fake,
                            #[cfg(windows)]
                            pointer.clone(),
                        );
                    }
                    Some(Ok(Message::Text(text))) => {
                        if text.contains("relay.ready") {
                            info!("relay ready");
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Err(err)) => {
                        warn!(%err, "relay read");
                        break;
                    }
                    _ => {}
                }
            }
            _ = time::sleep(Duration::from_millis(400)), if cfg.perms.clipboard_out && !cfg.fake => {
                #[cfg(windows)]
                {
                    let now = platform::clipboard_seq();
                    let mut last = clip_seq.lock().unwrap();
                    if now != *last {
                        *last = now;
                        if let Some(text) = platform::clipboard_read() {
                            let _ = tx_in.try_send(encode_clipboard_text(&text, 0));
                        }
                    }
                }
            }
        }
    }
    encoder.abort();
    writer.abort();
    Ok(())
}

async fn fake_loop(tx: mpsc::Sender<Vec<u8>>, input: Arc<Mutex<InputState>>, name: String) {
    let mut seq = 1u32;
    let mut frame_no = 0u32;
    let mut ticker = time::interval(Duration::from_millis(120));
    let _ = tx.send(encode_desktop_info(DESK_W as u16, DESK_H as u16)).await;
    loop {
        ticker.tick().await;
        frame_no += 1;
        let snap = input.lock().unwrap().clone();
        let host = name.clone();
        match tokio::task::spawn_blocking(move || jpeg_frame(&snap, frame_no, &host)).await {
            Ok(Ok(jpeg)) => {
                let pkt = encode_tile(0, 0, DESK_W as u16, DESK_H as u16, &jpeg, seq);
                seq = seq.wrapping_add(1);
                if tx.send(pkt).await.is_err() {
                    break;
                }
            }
            Ok(Err(err)) => warn!(%err, "jpeg encode"),
            Err(err) => warn!(%err, "jpeg join"),
        }
    }
}

async fn real_loop(
    tx: mpsc::Sender<Vec<u8>>,
    #[cfg(windows)] pointer: Arc<Mutex<platform::Pointer>>,
) {
    #[cfg(windows)]
    {
        let (grab_tx, mut grab_rx) = mpsc::channel::<platform::Grab>(4);
        std::thread::spawn(move || {
            let mut cap = match platform::Capturer::new() {
                Ok(c) => c,
                Err(err) => {
                    tracing::error!(%err, "capturer failed");
                    return;
                }
            };
            let (w, h) = cap.size();
            tracing::info!(w, h, "real desktop capture started");
            loop {
                match cap.grab() {
                    Ok(Some(grab)) => {
                        if grab_tx.blocking_send(grab).is_err() {
                            break;
                        }
                    }
                    Ok(None) => {}
                    Err(err) => {
                        tracing::warn!(%err, "grab failed");
                        std::thread::sleep(Duration::from_millis(400));
                    }
                }
            }
        });
        let mut seq = 1u32;
        let mut sent_info = false;
        while let Some(grab) = grab_rx.recv().await {
            pointer.lock().unwrap().set_origin(grab.origin_x, grab.origin_y);
            if !sent_info {
                let _ = tx
                    .send(encode_desktop_info(grab.width as u16, grab.height as u16))
                    .await;
                sent_info = true;
            }
            for pkt in platform::packets_from_grab(&grab, &mut seq) {
                if tx.send(pkt).await.is_err() {
                    return;
                }
            }
        }
    }
    #[cfg(not(windows))]
    {
        warn!("real capture requires Windows; pass --fake");
        let _ = tx;
    }
}

fn handle_binary(
    data: &[u8],
    input: &Arc<Mutex<InputState>>,
    tx: &mpsc::Sender<Vec<u8>>,
    perms: &SessionPerms,
    fake: bool,
    #[cfg(windows)] pointer: Arc<Mutex<platform::Pointer>>,
) {
    let Some(frame) = decode_frame(data) else {
        return;
    };
    match frame.ty {
        TYPE_MOUSE => {
            if let Some(ev) = decode_mouse(frame.payload) {
                let mut s = input.lock().unwrap();
                s.mouse_x = ev.x;
                s.mouse_y = ev.y;
                s.buttons = ev.buttons;
                drop(s);
                if perms.input {
                    #[cfg(windows)]
                    platform::apply_mouse(&mut pointer.lock().unwrap(), &ev);
                }
            }
        }
        TYPE_KEY => {
            if let Some(ev) = decode_key(frame.payload) {
                let mut s = input.lock().unwrap();
                s.last_key = format!("{} {}", if ev.down { "DN" } else { "UP" }, ev.code);
                drop(s);
                if perms.input {
                    #[cfg(windows)]
                    platform::apply_key(&pointer.lock().unwrap(), &ev);
                }
            }
        }
        TYPE_CLIPBOARD => {
            if !perms.clipboard_in {
                return;
            }
            if let Some(text) = decode_clipboard_text(frame.payload) {
                let mut s = input.lock().unwrap();
                s.last_clip = text.clone();
                drop(s);
                #[cfg(windows)]
                platform::clipboard_write(&text);
                if fake {
                    let ack = encode_clipboard_text(&format!("remote:{text}"), 0);
                    let _ = tx.try_send(ack);
                }
            }
        }
        _ => {}
    }
}

pub fn relay_url(server: &str, relay_path: &str, token: &str) -> String {
    let base = server.trim_end_matches('/');
    let sep = if relay_path.contains('?') { '&' } else { '?' };
    format!("{base}{relay_path}{sep}role=agent&token={token}")
}
