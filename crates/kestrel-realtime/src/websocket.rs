use chrono::Utc;
use futures_util::{SinkExt, StreamExt};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::{broadcast, mpsc, Mutex};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::{HeaderName, HeaderValue};
use tokio_tungstenite::tungstenite::Message;
use uuid::Uuid;

use kestrel_core::domain::{WsDirection, WsEvent, WsRequestSpec};
use kestrel_core::error::{KestrelError, Result};

struct WsSession {
    tx: mpsc::Sender<Message>,
    abort_handle: tokio::task::AbortHandle,
}

/// Manages active bidirectional WebSocket sessions and broadcasts live frame events.
#[derive(Clone)]
pub struct WebSocketHub {
    sessions: Arc<Mutex<HashMap<String, WsSession>>>,
    events_tx: broadcast::Sender<WsEvent>,
}

impl Default for WebSocketHub {
    fn default() -> Self {
        Self::new()
    }
}

impl WebSocketHub {
    pub fn new() -> Self {
        let (events_tx, _) = broadcast::channel(512);
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            events_tx,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<WsEvent> {
        self.events_tx.subscribe()
    }

    pub async fn connect(&self, spec: &WsRequestSpec) -> Result<String> {
        if spec.url.trim().is_empty() {
            return Err(KestrelError::Validation(
                "WebSocket URL cannot be empty".into(),
            ));
        }

        let mut request = spec
            .url
            .as_str()
            .into_client_request()
            .map_err(|e| KestrelError::Realtime(format!("invalid WebSocket URL: {e}")))?;

        for kv in &spec.headers {
            if !kv.enabled || kv.key.trim().is_empty() {
                continue;
            }
            let hn = HeaderName::from_bytes(kv.key.trim().as_bytes())
                .map_err(|e| KestrelError::Validation(format!("invalid WS header '{}': {e}", kv.key)))?;
            let hv = HeaderValue::from_str(&kv.value)
                .map_err(|e| KestrelError::Validation(format!("invalid WS header value: {e}")))?;
            request.headers_mut().insert(hn, hv);
        }

        if !spec.subprotocols.is_empty() {
            let joined = spec.subprotocols.join(", ");
            if let Ok(hv) = HeaderValue::from_str(&joined) {
                request
                    .headers_mut()
                    .insert("Sec-WebSocket-Protocol", hv);
            }
        }

        let (ws_stream, resp) = tokio_tungstenite::connect_async(request)
            .await
            .map_err(|e| KestrelError::Realtime(format!("WebSocket handshake failed: {e}")))?;

        let session_id = Uuid::new_v4().to_string();
        let (mut sink, mut stream) = ws_stream.split();
        let (tx, mut rx) = mpsc::channel::<Message>(128);

        let _ = self.events_tx.send(WsEvent {
            session_id: session_id.clone(),
            timestamp: Utc::now(),
            direction: WsDirection::System,
            kind: "connected".into(),
            payload: format!("Connected ({}) to {}", resp.status(), spec.url),
        });

        let events_tx = self.events_tx.clone();
        let sessions = self.sessions.clone();
        let sid_task = session_id.clone();

        let handle = tokio::spawn(async move {
            let write_task = tokio::spawn(async move {
                while let Some(msg) = rx.recv().await {
                    if sink.send(msg).await.is_err() {
                        break;
                    }
                }
            });

            while let Some(next) = stream.next().await {
                match next {
                    Ok(Message::Text(txt)) => {
                        let _ = events_tx.send(WsEvent {
                            session_id: sid_task.clone(),
                            timestamp: Utc::now(),
                            direction: WsDirection::Incoming,
                            kind: "text".into(),
                            payload: txt.to_string(),
                        });
                    }
                    Ok(Message::Binary(bin)) => {
                        let _ = events_tx.send(WsEvent {
                            session_id: sid_task.clone(),
                            timestamp: Utc::now(),
                            direction: WsDirection::Incoming,
                            kind: "binary".into(),
                            payload: format!("<binary {} bytes>", bin.len()),
                        });
                    }
                    Ok(Message::Ping(_)) => {
                        let _ = events_tx.send(WsEvent {
                            session_id: sid_task.clone(),
                            timestamp: Utc::now(),
                            direction: WsDirection::System,
                            kind: "ping".into(),
                            payload: "PING".into(),
                        });
                    }
                    Ok(Message::Pong(_)) => {
                        let _ = events_tx.send(WsEvent {
                            session_id: sid_task.clone(),
                            timestamp: Utc::now(),
                            direction: WsDirection::System,
                            kind: "pong".into(),
                            payload: "PONG".into(),
                        });
                    }
                    Ok(Message::Close(frame)) => {
                        let reason = frame
                            .map(|f| format!("{} {}", f.code, f.reason))
                            .unwrap_or_else(|| "closed by remote".into());
                        let _ = events_tx.send(WsEvent {
                            session_id: sid_task.clone(),
                            timestamp: Utc::now(),
                            direction: WsDirection::System,
                            kind: "closed".into(),
                            payload: reason,
                        });
                        break;
                    }
                    Ok(Message::Frame(_)) => {}
                    Err(e) => {
                        let _ = events_tx.send(WsEvent {
                            session_id: sid_task.clone(),
                            timestamp: Utc::now(),
                            direction: WsDirection::System,
                            kind: "error".into(),
                            payload: e.to_string(),
                        });
                        break;
                    }
                }
            }

            write_task.abort();
            sessions.lock().await.remove(&sid_task);
        });

        self.sessions.lock().await.insert(
            session_id.clone(),
            WsSession {
                tx: tx.clone(),
                abort_handle: handle.abort_handle(),
            },
        );

        if let Some(initial) = &spec.initial_message {
            if !initial.trim().is_empty() {
                self.send_text(&session_id, initial).await?;
            }
        }

        Ok(session_id)
    }

    pub async fn send_text(&self, session_id: &str, payload: &str) -> Result<()> {
        let tx = {
            let guard = self.sessions.lock().await;
            guard
                .get(session_id)
                .map(|s| s.tx.clone())
                .ok_or_else(|| KestrelError::NotFound(format!("WS session '{session_id}' not active")))?
        };

        tx.send(Message::Text(payload.to_string().into()))
            .await
            .map_err(|_| KestrelError::Realtime("WebSocket session closed".into()))?;

        let _ = self.events_tx.send(WsEvent {
            session_id: session_id.to_string(),
            timestamp: Utc::now(),
            direction: WsDirection::Outgoing,
            kind: "text".into(),
            payload: payload.to_string(),
        });

        Ok(())
    }

    pub async fn disconnect(&self, session_id: &str) -> Result<()> {
        if let Some(session) = self.sessions.lock().await.remove(session_id) {
            let _ = session.tx.send(Message::Close(None)).await;
            session.abort_handle.abort();
            let _ = self.events_tx.send(WsEvent {
                session_id: session_id.to_string(),
                timestamp: Utc::now(),
                direction: WsDirection::System,
                kind: "disconnected".into(),
                payload: "Disconnected by client".into(),
            });
        }
        Ok(())
    }
}
