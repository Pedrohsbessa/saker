use chrono::Utc;
use futures_util::StreamExt;
use reqwest::header::{HeaderName, HeaderValue, ACCEPT};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::{broadcast, Mutex};
use uuid::Uuid;

use kestrel_core::domain::{SseEvent, SseRequestSpec};
use kestrel_core::error::{KestrelError, Result};

/// Manages Server-Sent Events (SSE) HTTP streaming subscriptions using the WHATWG EventSource parser.
#[derive(Clone)]
pub struct SseHub {
    sessions: Arc<Mutex<HashMap<String, tokio::task::AbortHandle>>>,
    events_tx: broadcast::Sender<SseEvent>,
    client: reqwest::Client,
}

impl Default for SseHub {
    fn default() -> Self {
        Self::new()
    }
}

impl SseHub {
    pub fn new() -> Self {
        let (events_tx, _) = broadcast::channel(512);
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            events_tx,
            client: reqwest::Client::new(),
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<SseEvent> {
        self.events_tx.subscribe()
    }

    pub async fn connect(&self, spec: &SseRequestSpec) -> Result<String> {
        if spec.url.trim().is_empty() {
            return Err(KestrelError::Validation("SSE URL cannot be empty".into()));
        }

        let mut builder = self
            .client
            .get(&spec.url)
            .header(ACCEPT, "text/event-stream");

        if let Some(last_id) = &spec.last_event_id {
            if !last_id.trim().is_empty() {
                builder = builder.header("Last-Event-ID", last_id.trim());
            }
        }

        for kv in &spec.headers {
            if !kv.enabled || kv.key.trim().is_empty() {
                continue;
            }
            let hn = HeaderName::from_bytes(kv.key.trim().as_bytes())
                .map_err(|e| KestrelError::Validation(format!("invalid SSE header '{}': {e}", kv.key)))?;
            let hv = HeaderValue::from_str(&kv.value)
                .map_err(|e| KestrelError::Validation(format!("invalid SSE header value: {e}")))?;
            builder = builder.header(hn, hv);
        }

        let resp = builder
            .send()
            .await
            .map_err(|e| KestrelError::Realtime(format!("SSE connection failed: {e}")))?;

        if !resp.status().is_success() {
            return Err(KestrelError::Realtime(format!(
                "SSE endpoint returned HTTP {}",
                resp.status()
            )));
        }

        let session_id = Uuid::new_v4().to_string();
        let events_tx = self.events_tx.clone();
        let sessions = self.sessions.clone();
        let sid_task = session_id.clone();

        let handle = tokio::spawn(async move {
            const MAX_SSE_BUFFER_BYTES: usize = 1024 * 1024;
            let mut stream = resp.bytes_stream();
            let mut buffer = String::new();
            let mut parser = SseFrameParser::default();

            while let Some(chunk_res) = stream.next().await {
                match chunk_res {
                    Ok(chunk) => {
                        buffer.push_str(&String::from_utf8_lossy(&chunk));
                        if buffer.len() > MAX_SSE_BUFFER_BYTES {
                            let _ = events_tx.send(SseEvent {
                                session_id: sid_task.clone(),
                                timestamp: Utc::now(),
                                id: None,
                                event: "error".into(),
                                data: "SSE frame exceeded 1 MiB safety limit; stream closed".into(),
                                retry_ms: None,
                            });
                            break;
                        }
                        while let Some(newline_pos) = buffer.find('\n') {
                            let line = buffer[..newline_pos].trim_end_matches('\r').to_string();
                            buffer.drain(..=newline_pos);
                            if let Some(ev) = parser.feed_line(&sid_task, &line) {
                                let _ = events_tx.send(ev);
                            }
                        }
                    }
                    Err(e) => {
                        let _ = events_tx.send(SseEvent {
                            session_id: sid_task.clone(),
                            timestamp: Utc::now(),
                            id: None,
                            event: "error".into(),
                            data: e.to_string(),
                            retry_ms: None,
                        });
                        break;
                    }
                }
            }
            sessions.lock().await.remove(&sid_task);
        });

        self.sessions
            .lock()
            .await
            .insert(session_id.clone(), handle.abort_handle());

        Ok(session_id)
    }

    pub async fn disconnect(&self, session_id: &str) -> Result<()> {
        if let Some(handle) = self.sessions.lock().await.remove(session_id) {
            handle.abort();
        }
        Ok(())
    }
}

#[derive(Default)]
struct SseFrameParser {
    event_type: Option<String>,
    id: Option<String>,
    retry_ms: Option<u64>,
    data_lines: Vec<String>,
}

impl SseFrameParser {
    fn feed_line(&mut self, session_id: &str, line: &str) -> Option<SseEvent> {
        if line.is_empty() {
            if self.data_lines.is_empty() {
                self.event_type = None;
                return None;
            }
            let event = SseEvent {
                session_id: session_id.to_string(),
                timestamp: Utc::now(),
                id: self.id.clone(),
                event: self
                    .event_type
                    .take()
                    .unwrap_or_else(|| "message".to_string()),
                data: self.data_lines.join("\n"),
                retry_ms: self.retry_ms.take(),
            };
            self.data_lines.clear();
            return Some(event);
        }

        if line.starts_with(':') {
            // Comment / heartbeat line
            return None;
        }

        let (field, raw_val) = match line.split_once(':') {
            Some((f, v)) => (f, v.strip_prefix(' ').unwrap_or(v)),
            None => (line, ""),
        };

        match field {
            "event" => self.event_type = Some(raw_val.to_string()),
            "data" => self.data_lines.push(raw_val.to_string()),
            "id" => self.id = Some(raw_val.to_string()),
            "retry" => {
                if let Ok(ms) = raw_val.parse::<u64>() {
                    self.retry_ms = Some(ms);
                }
            }
            _ => {}
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_multiline_sse_frames() {
        let mut p = SseFrameParser::default();
        assert!(p.feed_line("s1", ": keepalive").is_none());
        assert!(p.feed_line("s1", "id: 42").is_none());
        assert!(p.feed_line("s1", "event: order_updated").is_none());
        assert!(p.feed_line("s1", "data: {\"step\":1}").is_none());
        assert!(p.feed_line("s1", "data: {\"step\":2}").is_none());
        let ev = p.feed_line("s1", "").unwrap();
        assert_eq!(ev.event, "order_updated");
        assert_eq!(ev.id.as_deref(), Some("42"));
        assert_eq!(ev.data, "{\"step\":1}\n{\"step\":2}");
    }
}
