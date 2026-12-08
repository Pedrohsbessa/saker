use http::uri::PathAndQuery;
use prost::Message;
use prost_reflect::DescriptorPool;
use prost_types::{FileDescriptorProto, FileDescriptorSet};
use std::collections::{HashMap, HashSet, VecDeque};
use std::str::FromStr;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_stream::wrappers::ReceiverStream;
use tokio_stream::StreamExt;
use tonic::codec::ProstCodec;
use tonic::metadata::{MetadataKey, MetadataValue};
use tonic::transport::Endpoint;
use tonic::{Code, Request};

use crate::proto::list_services;
use kestrel_core::domain::{GrpcServiceInfo, KeyValue};
use kestrel_core::error::{KestrelError, Result};

// Wire-compatible `grpc.reflection.v1` and `grpc.reflection.v1alpha` messages
// (Identical protobuf field numbers across v1 and v1alpha specifications).
#[derive(Clone, PartialEq, Message)]
struct ServerReflectionRequest {
    #[prost(string, tag = "1")]
    host: String,
    #[prost(oneof = "ReflectionMessageRequest", tags = "3, 4, 7")]
    message_request: Option<ReflectionMessageRequest>,
}

#[derive(Clone, PartialEq, prost::Oneof)]
enum ReflectionMessageRequest {
    #[prost(string, tag = "3")]
    FileByFilename(String),
    #[prost(string, tag = "4")]
    FileContainingSymbol(String),
    #[prost(string, tag = "7")]
    ListServices(String),
}

#[derive(Clone, PartialEq, Message)]
struct ServerReflectionResponse {
    #[prost(string, tag = "1")]
    valid_host: String,
    #[prost(oneof = "ReflectionMessageResponse", tags = "4, 6, 7")]
    message_response: Option<ReflectionMessageResponse>,
}

#[derive(Clone, PartialEq, prost::Oneof)]
#[allow(clippy::enum_variant_names)]
enum ReflectionMessageResponse {
    #[prost(message, tag = "4")]
    FileDescriptorResponse(FileDescriptorResponse),
    #[prost(message, tag = "6")]
    ListServicesResponse(ListServiceResponse),
    #[prost(message, tag = "7")]
    ErrorResponse(ReflectionErrorResponse),
}

#[derive(Clone, PartialEq, Message)]
struct FileDescriptorResponse {
    #[prost(bytes = "vec", repeated, tag = "1")]
    file_descriptor_proto: Vec<Vec<u8>>,
}

#[derive(Clone, PartialEq, Message)]
struct ListServiceResponse {
    #[prost(message, repeated, tag = "1")]
    service: Vec<ServiceResponse>,
}

#[derive(Clone, PartialEq, Message)]
struct ServiceResponse {
    #[prost(string, tag = "1")]
    name: String,
}

#[derive(Clone, PartialEq, Message)]
struct ReflectionErrorResponse {
    #[prost(int32, tag = "1")]
    error_code: i32,
    #[prost(string, tag = "2")]
    error_message: String,
}

const REFLECTION_V1_PATH: &str = "/grpc.reflection.v1.ServerReflection/ServerReflectionInfo";
const REFLECTION_V1ALPHA_PATH: &str =
    "/grpc.reflection.v1alpha.ServerReflection/ServerReflectionInfo";

/// Discovers all remote gRPC services and schemas via gRPC Server Reflection
/// (automatically tries `v1`, falling back cleanly to `v1alpha`) and builds a `DescriptorPool`.
pub async fn reflect_descriptor_pool(
    endpoint: &str,
    metadata: &[KeyValue],
    timeout_ms: u64,
) -> Result<DescriptorPool> {
    match reflect_with_path(endpoint, metadata, timeout_ms, REFLECTION_V1_PATH).await {
        Ok(pool) => Ok(pool),
        Err(ReflectionAttemptError::Unimplemented) => {
            reflect_with_path(endpoint, metadata, timeout_ms, REFLECTION_V1ALPHA_PATH)
                .await
                .map_err(ReflectionAttemptError::into_kestrel)
        }
        Err(other) => Err(other.into_kestrel()),
    }
}

/// Lists all discovered gRPC services, methods, streaming types, and sample JSON payloads via Server Reflection.
pub async fn reflect_services(
    endpoint: &str,
    metadata: &[KeyValue],
    timeout_ms: u64,
) -> Result<Vec<GrpcServiceInfo>> {
    let pool = reflect_descriptor_pool(endpoint, metadata, timeout_ms).await?;
    let services = list_services(&pool)
        .into_iter()
        .filter(|s| !s.full_name.starts_with("grpc.reflection."))
        .collect();
    Ok(services)
}

enum ReflectionAttemptError {
    Unimplemented,
    Fatal(KestrelError),
}

impl ReflectionAttemptError {
    fn into_kestrel(self) -> KestrelError {
        match self {
            Self::Unimplemented => KestrelError::Grpc(
                "remote gRPC server does not expose Server Reflection (v1 or v1alpha)".into(),
            ),
            Self::Fatal(e) => e,
        }
    }
}

async fn reflect_with_path(
    endpoint: &str,
    metadata: &[KeyValue],
    timeout_ms: u64,
    rpc_path: &str,
) -> std::result::Result<DescriptorPool, ReflectionAttemptError> {
    let endpoint_uri = if endpoint.contains("://") {
        endpoint.to_string()
    } else {
        format!("http://{endpoint}")
    };

    let channel = Endpoint::from_shared(endpoint_uri)
        .map_err(|e| ReflectionAttemptError::Fatal(KestrelError::Validation(format!("invalid gRPC endpoint: {e}"))))?
        .timeout(Duration::from_millis(timeout_ms.max(1_000)))
        .connect()
        .await
        .map_err(|e| ReflectionAttemptError::Fatal(KestrelError::Grpc(format!("failed connecting for gRPC reflection: {e}"))))?;

    let mut grpc = tonic::client::Grpc::new(channel);
    grpc.ready()
        .await
        .map_err(|e| ReflectionAttemptError::Fatal(KestrelError::Grpc(format!("gRPC channel not ready: {e}"))))?;

    let (tx, rx) = mpsc::channel::<ServerReflectionRequest>(64);
    let mut tonic_req = Request::new(ReceiverStream::new(rx));
    for kv in metadata {
        if !kv.enabled || kv.key.trim().is_empty() {
            continue;
        }
        if let (Ok(k), Ok(v)) = (
            MetadataKey::from_bytes(kv.key.trim().to_ascii_lowercase().as_bytes()),
            MetadataValue::try_from(kv.value.as_str()),
        ) {
            tonic_req.metadata_mut().insert(k, v);
        }
    }

    let path = PathAndQuery::from_str(rpc_path)
        .map_err(|e| ReflectionAttemptError::Fatal(KestrelError::Grpc(e.to_string())))?;

    // Send initial ListServices request before awaiting response stream
    tx.send(ServerReflectionRequest {
        host: String::new(),
        message_request: Some(ReflectionMessageRequest::ListServices(String::new())),
    })
    .await
    .map_err(|_| ReflectionAttemptError::Fatal(KestrelError::Grpc("failed sending list_services".into())))?;

    let response = match grpc
        .streaming(
            tonic_req,
            path,
            ProstCodec::<ServerReflectionRequest, ServerReflectionResponse>::default(),
        )
        .await
    {
        Ok(r) => r,
        Err(status) if status.code() == Code::Unimplemented => {
            return Err(ReflectionAttemptError::Unimplemented);
        }
        Err(status) => {
            return Err(ReflectionAttemptError::Fatal(KestrelError::Grpc(format!(
                "gRPC reflection handshake failed ({:?}): {}",
                status.code(),
                status.message()
            ))));
        }
    };

    let mut inbound = response.into_inner();
    let first = match inbound.next().await {
        Some(Ok(msg)) => msg,
        Some(Err(status)) if status.code() == Code::Unimplemented => {
            return Err(ReflectionAttemptError::Unimplemented);
        }
        Some(Err(status)) => {
            return Err(ReflectionAttemptError::Fatal(KestrelError::Grpc(format!(
                "gRPC reflection stream error ({:?}): {}",
                status.code(),
                status.message()
            ))));
        }
        None => {
            return Err(ReflectionAttemptError::Fatal(KestrelError::Grpc(
                "gRPC reflection stream closed unexpectedly".into(),
            )));
        }
    };

    let service_names: Vec<String> = match first.message_response {
        Some(ReflectionMessageResponse::ListServicesResponse(list)) => list
            .service
            .into_iter()
            .map(|s| s.name)
            .filter(|name| !name.starts_with("grpc.reflection."))
            .collect(),
        Some(ReflectionMessageResponse::ErrorResponse(err)) => {
            return Err(ReflectionAttemptError::Fatal(KestrelError::Grpc(format!(
                "reflection error ({}): {}",
                err.error_code, err.error_message
            ))));
        }
        _ => Vec::new(),
    };

    let mut files_by_name: HashMap<String, FileDescriptorProto> = HashMap::new();
    let mut pending_deps: VecDeque<String> = VecDeque::new();
    let mut requested_deps: HashSet<String> = HashSet::new();

    for svc in service_names {
        if tx
            .send(ServerReflectionRequest {
                host: String::new(),
                message_request: Some(ReflectionMessageRequest::FileContainingSymbol(svc)),
            })
            .await
            .is_err()
        {
            break;
        }
        if let Some(Ok(resp)) = inbound.next().await {
            ingest_descriptor_response(resp, &mut files_by_name, &mut pending_deps, &mut requested_deps)?;
        }
    }

    // Resolve all transitive `.proto` import dependencies cleanly
    while let Some(dep_name) = pending_deps.pop_front() {
        if files_by_name.contains_key(&dep_name) {
            continue;
        }
        if tx
            .send(ServerReflectionRequest {
                host: String::new(),
                message_request: Some(ReflectionMessageRequest::FileByFilename(dep_name)),
            })
            .await
            .is_err()
        {
            break;
        }
        if let Some(Ok(resp)) = inbound.next().await {
            ingest_descriptor_response(resp, &mut files_by_name, &mut pending_deps, &mut requested_deps)?;
        }
    }

    drop(tx);

    // Topologically order files so dependencies come before dependents
    let ordered = topo_sort_descriptors(files_by_name);
    let fds = FileDescriptorSet { file: ordered };
    let mut encoded = Vec::new();
    fds.encode(&mut encoded)
        .map_err(|e| ReflectionAttemptError::Fatal(KestrelError::Grpc(format!("encode descriptor set: {e}"))))?;

    DescriptorPool::decode(encoded.as_slice())
        .map_err(|e| ReflectionAttemptError::Fatal(KestrelError::Grpc(format!("decode descriptor pool: {e}"))))
}

fn ingest_descriptor_response(
    resp: ServerReflectionResponse,
    files_by_name: &mut HashMap<String, FileDescriptorProto>,
    pending_deps: &mut VecDeque<String>,
    requested_deps: &mut HashSet<String>,
) -> std::result::Result<(), ReflectionAttemptError> {
    if let Some(ReflectionMessageResponse::FileDescriptorResponse(fd_resp)) = resp.message_response
    {
        for raw_bytes in fd_resp.file_descriptor_proto {
            let fdp = FileDescriptorProto::decode(raw_bytes.as_slice()).map_err(|e| {
                ReflectionAttemptError::Fatal(KestrelError::Grpc(format!(
                    "failed decoding FileDescriptorProto: {e}"
                )))
            })?;
            let name = fdp.name.clone().unwrap_or_default();
            for dep in &fdp.dependency {
                if !files_by_name.contains_key(dep) && requested_deps.insert(dep.clone()) {
                    pending_deps.push_back(dep.clone());
                }
            }
            if !name.is_empty() {
                files_by_name.insert(name, fdp);
            }
        }
    }
    Ok(())
}

fn topo_sort_descriptors(files: HashMap<String, FileDescriptorProto>) -> Vec<FileDescriptorProto> {
    let mut visited = HashSet::new();
    let mut out = Vec::with_capacity(files.len());

    fn visit(
        name: &str,
        files: &HashMap<String, FileDescriptorProto>,
        visited: &mut HashSet<String>,
        out: &mut Vec<FileDescriptorProto>,
    ) {
        if !visited.insert(name.to_string()) {
            return;
        }
        if let Some(fdp) = files.get(name) {
            for dep in &fdp.dependency {
                visit(dep, files, visited, out);
            }
            out.push(fdp.clone());
        }
    }

    let mut keys: Vec<String> = files.keys().cloned().collect();
    keys.sort();
    for k in keys {
        visit(&k, &files, &mut visited, &mut out);
    }
    out
}
