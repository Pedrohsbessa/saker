use chrono::Utc;
use http::uri::PathAndQuery;
use prost::Message;
use prost_reflect::{DescriptorPool, DynamicMessage, MessageDescriptor, MethodDescriptor, SerializeOptions};
use std::collections::HashMap;
use std::str::FromStr;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, mpsc, Mutex};
use tokio_stream::wrappers::ReceiverStream;
use tokio_stream::StreamExt;
use tonic::codec::{Codec, DecodeBuf, Decoder, EncodeBuf, Encoder};
use tonic::metadata::{MetadataKey, MetadataMap, MetadataValue};
use tonic::transport::{Channel, Endpoint};
use tonic::{Request, Status};
use uuid::Uuid;

use crate::proto::compile_proto_pool;
use crate::reflection::reflect_descriptor_pool;
use kestrel_core::domain::{
    GrpcCallKind, GrpcRequestSpec, GrpcResponseData, GrpcStreamEvent, KeyValue, WsDirection,
};
use kestrel_core::error::{KestrelError, Result};

/// Dynamic `tonic` codec that encodes/decodes arbitrary `prost_reflect::DynamicMessage` payloads.
#[derive(Debug, Clone)]
struct DynamicCodec {
    output_desc: MessageDescriptor,
}

#[derive(Debug, Clone, Default)]
struct DynamicEncoder;

#[derive(Debug, Clone)]
struct DynamicDecoder {
    output_desc: MessageDescriptor,
}

impl Encoder for DynamicEncoder {
    type Item = DynamicMessage;
    type Error = Status;

    fn encode(
        &mut self,
        item: Self::Item,
        dst: &mut EncodeBuf<'_>,
    ) -> std::result::Result<(), Self::Error> {
        item.encode(dst)
            .map_err(|e| Status::internal(format!("protobuf encode failed: {e}")))
    }
}

impl Decoder for DynamicDecoder {
    type Item = DynamicMessage;
    type Error = Status;

    fn decode(
        &mut self,
        src: &mut DecodeBuf<'_>,
    ) -> std::result::Result<Option<Self::Item>, Self::Error> {
        let msg = DynamicMessage::decode(self.output_desc.clone(), src)
            .map_err(|e| Status::internal(format!("protobuf decode failed: {e}")))?;
        Ok(Some(msg))
    }
}

impl Codec for DynamicCodec {
    type Encode = DynamicMessage;
    type Decode = DynamicMessage;
    type Encoder = DynamicEncoder;
    type Decoder = DynamicDecoder;

    fn encoder(&mut self) -> Self::Encoder {
        DynamicEncoder
    }

    fn decoder(&mut self) -> Self::Decoder {
        DynamicDecoder {
            output_desc: self.output_desc.clone(),
        }
    }
}

/// Dynamic gRPC client supporting Server Reflection, `.proto` files (via `protox`),
/// and all four gRPC call modes: Unary, Server Streaming, Client Streaming, and Bidirectional Streaming.
#[derive(Debug, Default, Clone)]
pub struct DynamicGrpcClient;

impl DynamicGrpcClient {
    pub fn new() -> Self {
        Self
    }

    /// Backward-compatible alias that automatically dispatches any gRPC mode (including unary).
    pub async fn invoke_unary(&self, spec: &GrpcRequestSpec) -> Result<GrpcResponseData> {
        self.invoke(spec).await
    }

    /// Executes a gRPC call, automatically detecting Unary / Server Streaming / Client Streaming / Bidi Streaming
    /// from the resolved Protobuf schema (local `.proto` file or remote Server Reflection).
    pub async fn invoke(&self, spec: &GrpcRequestSpec) -> Result<GrpcResponseData> {
        let pool = resolve_pool(spec).await?;
        let (method, path) = resolve_method(&pool, &spec.service, &spec.method)?;
        let call_kind = detect_call_kind(&method);

        let start = Instant::now();
        let channel = connect_channel(&spec.endpoint, spec.timeout_ms).await?;
        let mut grpc = tonic::client::Grpc::new(channel);
        grpc.ready()
            .await
            .map_err(|e| KestrelError::Grpc(format!("gRPC channel not ready: {e}")))?;

        let codec = DynamicCodec {
            output_desc: method.output(),
        };

        match call_kind {
            GrpcCallKind::Unary => {
                let input_msg = decode_json_message(method.input(), &spec.payload_json)?;
                let mut tonic_req = Request::new(input_msg);
                apply_metadata(tonic_req.metadata_mut(), &spec.metadata)?;

                match grpc.unary(tonic_req, path, codec).await {
                    Ok(resp) => {
                        let duration_ms = start.elapsed().as_millis() as u64;
                        let metadata = extract_metadata(resp.metadata());
                        let json = encode_message_json(&resp.into_inner())?;
                        Ok(GrpcResponseData {
                            status_code: 0,
                            status_name: "OK".to_string(),
                            status_message: String::new(),
                            payload_json: json.clone(),
                            messages: vec![json],
                            call_kind,
                            metadata,
                            duration_ms,
                        })
                    }
                    Err(status) => Ok(status_to_response(status, call_kind, start, Vec::new())),
                }
            }

            GrpcCallKind::ServerStreaming => {
                let input_msg = decode_json_message(method.input(), &spec.payload_json)?;
                let mut tonic_req = Request::new(input_msg);
                apply_metadata(tonic_req.metadata_mut(), &spec.metadata)?;

                match grpc.server_streaming(tonic_req, path, codec).await {
                    Ok(resp) => {
                        let metadata = extract_metadata(resp.metadata());
                        let mut stream = resp.into_inner();
                        let mut messages = Vec::new();
                        while let Some(item) = stream.next().await {
                            match item {
                                Ok(msg) => messages.push(encode_message_json(&msg)?),
                                Err(status) => {
                                    return Ok(status_to_response(status, call_kind, start, messages));
                                }
                            }
                        }
                        let duration_ms = start.elapsed().as_millis() as u64;
                        let combined = format_messages_array(&messages);
                        Ok(GrpcResponseData {
                            status_code: 0,
                            status_name: "OK".to_string(),
                            status_message: String::new(),
                            payload_json: combined,
                            messages,
                            call_kind,
                            metadata,
                            duration_ms,
                        })
                    }
                    Err(status) => Ok(status_to_response(status, call_kind, start, Vec::new())),
                }
            }

            GrpcCallKind::ClientStreaming => {
                let raw_msgs = collect_client_payloads(spec)?;
                let mut encoded_msgs = Vec::with_capacity(raw_msgs.len());
                for m in &raw_msgs {
                    encoded_msgs.push(decode_json_message(method.input(), m)?);
                }

                let mut tonic_req = Request::new(tokio_stream::iter(encoded_msgs));
                apply_metadata(tonic_req.metadata_mut(), &spec.metadata)?;

                match grpc.client_streaming(tonic_req, path, codec).await {
                    Ok(resp) => {
                        let duration_ms = start.elapsed().as_millis() as u64;
                        let metadata = extract_metadata(resp.metadata());
                        let json = encode_message_json(&resp.into_inner())?;
                        Ok(GrpcResponseData {
                            status_code: 0,
                            status_name: "OK".to_string(),
                            status_message: String::new(),
                            payload_json: json.clone(),
                            messages: vec![json],
                            call_kind,
                            metadata,
                            duration_ms,
                        })
                    }
                    Err(status) => Ok(status_to_response(status, call_kind, start, Vec::new())),
                }
            }

            GrpcCallKind::BidiStreaming => {
                let raw_msgs = collect_client_payloads(spec)?;
                let mut encoded_msgs = Vec::with_capacity(raw_msgs.len());
                for m in &raw_msgs {
                    encoded_msgs.push(decode_json_message(method.input(), m)?);
                }

                let mut tonic_req = Request::new(tokio_stream::iter(encoded_msgs));
                apply_metadata(tonic_req.metadata_mut(), &spec.metadata)?;

                match grpc.streaming(tonic_req, path, codec).await {
                    Ok(resp) => {
                        let metadata = extract_metadata(resp.metadata());
                        let mut stream = resp.into_inner();
                        let mut messages = Vec::new();
                        while let Some(item) = stream.next().await {
                            match item {
                                Ok(msg) => messages.push(encode_message_json(&msg)?),
                                Err(status) => {
                                    return Ok(status_to_response(status, call_kind, start, messages));
                                }
                            }
                        }
                        let duration_ms = start.elapsed().as_millis() as u64;
                        let combined = format_messages_array(&messages);
                        Ok(GrpcResponseData {
                            status_code: 0,
                            status_name: "OK".to_string(),
                            status_message: String::new(),
                            payload_json: combined,
                            messages,
                            call_kind,
                            metadata,
                            duration_ms,
                        })
                    }
                    Err(status) => Ok(status_to_response(status, call_kind, start, Vec::new())),
                }
            }
        }
    }
}

struct ActiveGrpcStream {
    input_desc: MessageDescriptor,
    outbound_tx: Option<mpsc::Sender<DynamicMessage>>,
    abort_handle: tokio::task::AbortHandle,
    seq: usize,
}

/// Interactive session hub for live Server Streaming and Bidirectional gRPC streams.
/// Broadcasts `GrpcStreamEvent`s so Desktop UI (Tauri events) and CLI can render frames in real time.
#[derive(Clone)]
pub struct GrpcStreamHub {
    sessions: Arc<Mutex<HashMap<String, ActiveGrpcStream>>>,
    events_tx: broadcast::Sender<GrpcStreamEvent>,
}

impl Default for GrpcStreamHub {
    fn default() -> Self {
        Self::new()
    }
}

impl GrpcStreamHub {
    pub fn new() -> Self {
        let (events_tx, _) = broadcast::channel(512);
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            events_tx,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<GrpcStreamEvent> {
        self.events_tx.subscribe()
    }

    pub async fn start_stream(&self, spec: GrpcRequestSpec) -> Result<String> {
        let pool = resolve_pool(&spec).await?;
        let (method, path) = resolve_method(&pool, &spec.service, &spec.method)?;
        let input_desc = method.input();
        let output_desc = method.output();

        let channel = connect_channel(&spec.endpoint, spec.timeout_ms).await?;
        let mut grpc = tonic::client::Grpc::new(channel);
        grpc.ready()
            .await
            .map_err(|e| KestrelError::Grpc(format!("gRPC channel not ready: {e}")))?;

        let (tx, rx) = mpsc::channel::<DynamicMessage>(64);
        let mut tonic_req = Request::new(ReceiverStream::new(rx));
        apply_metadata(tonic_req.metadata_mut(), &spec.metadata)?;

        let codec = DynamicCodec { output_desc };
        let response = grpc
            .streaming(tonic_req, path, codec)
            .await
            .map_err(|s| KestrelError::Grpc(format!("{:?}: {}", s.code(), s.message())))?;

        let session_id = Uuid::new_v4().to_string();
        let _ = self.events_tx.send(GrpcStreamEvent {
            session_id: session_id.clone(),
            timestamp: Utc::now(),
            direction: WsDirection::System,
            kind: "connected".into(),
            payload_json: format!("Stream opened: {}/{}", spec.service, spec.method),
            sequence: 0,
        });

        let events_tx = self.events_tx.clone();
        let sessions = self.sessions.clone();
        let sid_task = session_id.clone();

        let handle = tokio::spawn(async move {
            let mut inbound = response.into_inner();
            let mut seq = 0usize;
            while let Some(item) = inbound.next().await {
                seq += 1;
                match item {
                    Ok(msg) => {
                        let json = encode_message_json(&msg).unwrap_or_else(|_| "{}".into());
                        let _ = events_tx.send(GrpcStreamEvent {
                            session_id: sid_task.clone(),
                            timestamp: Utc::now(),
                            direction: WsDirection::Incoming,
                            kind: "message".into(),
                            payload_json: json,
                            sequence: seq,
                        });
                    }
                    Err(status) => {
                        let _ = events_tx.send(GrpcStreamEvent {
                            session_id: sid_task.clone(),
                            timestamp: Utc::now(),
                            direction: WsDirection::System,
                            kind: "error".into(),
                            payload_json: format!("{:?}: {}", status.code(), status.message()),
                            sequence: seq,
                        });
                        break;
                    }
                }
            }
            let _ = events_tx.send(GrpcStreamEvent {
                session_id: sid_task.clone(),
                timestamp: Utc::now(),
                direction: WsDirection::System,
                kind: "closed".into(),
                payload_json: "gRPC stream completed".into(),
                sequence: seq + 1,
            });
            sessions.lock().await.remove(&sid_task);
        });

        self.sessions.lock().await.insert(
            session_id.clone(),
            ActiveGrpcStream {
                input_desc,
                outbound_tx: Some(tx),
                abort_handle: handle.abort_handle(),
                seq: 0,
            },
        );

        Ok(session_id)
    }

    pub async fn send_message(&self, session_id: &str, payload_json: &str) -> Result<()> {
        let (tx, msg, seq) = {
            let mut guard = self.sessions.lock().await;
            let session = guard
                .get_mut(session_id)
                .ok_or_else(|| KestrelError::NotFound(format!("gRPC stream '{session_id}' not active")))?;
            let msg = decode_json_message(session.input_desc.clone(), payload_json)?;
            let tx = session
                .outbound_tx
                .as_ref()
                .ok_or_else(|| KestrelError::Grpc("client send side already half-closed".into()))?
                .clone();
            session.seq += 1;
            (tx, msg, session.seq)
        };

        tx.send(msg)
            .await
            .map_err(|_| KestrelError::Grpc("gRPC stream closed".into()))?;

        let _ = self.events_tx.send(GrpcStreamEvent {
            session_id: session_id.to_string(),
            timestamp: Utc::now(),
            direction: WsDirection::Outgoing,
            kind: "message".into(),
            payload_json: payload_json.to_string(),
            sequence: seq,
        });
        Ok(())
    }

    /// Half-closes the client outbound stream (signals EOF so server can finish responding).
    pub async fn finish_sending(&self, session_id: &str) -> Result<()> {
        if let Some(session) = self.sessions.lock().await.get_mut(session_id) {
            session.outbound_tx.take();
            let _ = self.events_tx.send(GrpcStreamEvent {
                session_id: session_id.to_string(),
                timestamp: Utc::now(),
                direction: WsDirection::System,
                kind: "half_closed".into(),
                payload_json: "Client finished sending messages".into(),
                sequence: session.seq,
            });
        }
        Ok(())
    }

    pub async fn cancel_stream(&self, session_id: &str) -> Result<()> {
        if let Some(session) = self.sessions.lock().await.remove(session_id) {
            drop(session.outbound_tx);
            session.abort_handle.abort();
        }
        Ok(())
    }
}

async fn resolve_pool(spec: &GrpcRequestSpec) -> Result<DescriptorPool> {
    if let Some(proto_file) = spec.proto_file.as_deref() {
        if !proto_file.trim().is_empty() {
            return compile_proto_pool(proto_file, &spec.import_paths);
        }
    }
    reflect_descriptor_pool(&spec.endpoint, &spec.metadata, spec.timeout_ms).await
}

fn resolve_method(
    pool: &DescriptorPool,
    service_name: &str,
    method_name: &str,
) -> Result<(MethodDescriptor, PathAndQuery)> {
    let service = pool.get_service_by_name(service_name).ok_or_else(|| {
        KestrelError::NotFound(format!("gRPC service '{service_name}' not found in schema"))
    })?;
    let method = service
        .methods()
        .find(|m| m.name() == method_name)
        .ok_or_else(|| {
            KestrelError::NotFound(format!(
                "gRPC method '{method_name}' not found on service '{service_name}'"
            ))
        })?;
    let path_str = format!("/{}/{}", service.full_name(), method.name());
    let path = PathAndQuery::from_str(&path_str)
        .map_err(|e| KestrelError::Grpc(format!("invalid gRPC path '{path_str}': {e}")))?;
    Ok((method, path))
}

fn detect_call_kind(method: &MethodDescriptor) -> GrpcCallKind {
    match (method.is_client_streaming(), method.is_server_streaming()) {
        (false, false) => GrpcCallKind::Unary,
        (false, true) => GrpcCallKind::ServerStreaming,
        (true, false) => GrpcCallKind::ClientStreaming,
        (true, true) => GrpcCallKind::BidiStreaming,
    }
}

async fn connect_channel(endpoint: &str, timeout_ms: u64) -> Result<Channel> {
    let endpoint_uri = if endpoint.contains("://") {
        endpoint.to_string()
    } else {
        format!("http://{endpoint}")
    };
    Endpoint::from_shared(endpoint_uri)
        .map_err(|e| KestrelError::Validation(format!("invalid gRPC endpoint: {e}")))?
        .timeout(Duration::from_millis(timeout_ms.max(500)))
        .connect()
        .await
        .map_err(|e| KestrelError::Grpc(format!("failed connecting to gRPC server: {e}")))
}

fn decode_json_message(desc: MessageDescriptor, payload_json: &str) -> Result<DynamicMessage> {
    let trimmed = if payload_json.trim().is_empty() {
        "{}"
    } else {
        payload_json
    };
    let mut deserializer = serde_json::Deserializer::from_str(trimmed);
    DynamicMessage::deserialize(desc, &mut deserializer)
        .map_err(|e| KestrelError::Validation(format!("invalid gRPC JSON payload: {e}")))
}

fn encode_message_json(msg: &DynamicMessage) -> Result<String> {
    let mut buf = Vec::new();
    let mut serializer = serde_json::Serializer::pretty(&mut buf);
    let opts = SerializeOptions::new().stringify_64_bit_integers(false);
    msg.serialize_with_options(&mut serializer, &opts)
        .map_err(|e| KestrelError::Serialization(format!("gRPC JSON serialize: {e}")))?;
    Ok(String::from_utf8_lossy(&buf).to_string())
}

fn collect_client_payloads(spec: &GrpcRequestSpec) -> Result<Vec<String>> {
    if !spec.stream_messages.is_empty() {
        return Ok(spec.stream_messages.clone());
    }
    let trimmed = spec.payload_json.trim();
    if trimmed.is_empty() {
        return Ok(vec!["{}".to_string()]);
    }
    if trimmed.starts_with('[') {
        let arr: Vec<serde_json::Value> = serde_json::from_str(trimmed).map_err(|e| {
            KestrelError::Validation(format!("invalid JSON array for streaming payloads: {e}"))
        })?;
        return arr
            .into_iter()
            .map(|v| serde_json::to_string(&v).map_err(|e| KestrelError::Serialization(e.to_string())))
            .collect();
    }
    Ok(vec![trimmed.to_string()])
}

fn apply_metadata(map: &mut MetadataMap, items: &[KeyValue]) -> Result<()> {
    for kv in items {
        if !kv.enabled || kv.key.trim().is_empty() {
            continue;
        }
        let key = MetadataKey::from_bytes(kv.key.trim().to_ascii_lowercase().as_bytes())
            .map_err(|e| {
                KestrelError::Validation(format!("invalid gRPC metadata key '{}': {e}", kv.key))
            })?;
        let val = MetadataValue::try_from(kv.value.as_str())
            .map_err(|e| KestrelError::Validation(format!("invalid gRPC metadata value: {e}")))?;
        map.insert(key, val);
    }
    Ok(())
}

fn extract_metadata(map: &MetadataMap) -> Vec<(String, String)> {
    map.iter()
        .map(|kv| match kv {
            tonic::metadata::KeyAndValueRef::Ascii(k, v) => {
                (k.as_str().to_string(), v.to_str().unwrap_or("").to_string())
            }
            tonic::metadata::KeyAndValueRef::Binary(k, _) => {
                (k.as_str().to_string(), "<binary>".to_string())
            }
        })
        .collect()
}

fn format_messages_array(messages: &[String]) -> String {
    let vals: Vec<serde_json::Value> = messages
        .iter()
        .filter_map(|m| serde_json::from_str::<serde_json::Value>(m).ok())
        .collect();
    serde_json::to_string_pretty(&vals).unwrap_or_else(|_| "[]".into())
}

fn status_to_response(
    status: Status,
    call_kind: GrpcCallKind,
    start: Instant,
    messages: Vec<String>,
) -> GrpcResponseData {
    GrpcResponseData {
        status_code: status.code() as i32,
        status_name: format!("{:?}", status.code()),
        status_message: status.message().to_string(),
        payload_json: if messages.is_empty() {
            "{}".to_string()
        } else {
            format_messages_array(&messages)
        },
        messages,
        call_kind,
        metadata: Vec::new(),
        duration_ms: start.elapsed().as_millis() as u64,
    }
}
