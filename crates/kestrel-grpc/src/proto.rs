use prost::Message;
use prost_reflect::{DescriptorPool, Kind, MessageDescriptor};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

use kestrel_core::domain::{GrpcMethodInfo, GrpcServiceInfo};
use kestrel_core::error::{KestrelError, Result};

/// Compiles a `.proto` file in-memory using pure-Rust `protox` (zero `protoc` binary required!)
/// and returns a reflection `DescriptorPool`.
pub fn compile_proto_pool(
    proto_file: impl AsRef<Path>,
    import_paths: &[String],
) -> Result<DescriptorPool> {
    let proto_path = proto_file.as_ref();
    if !proto_path.exists() {
        return Err(KestrelError::NotFound(format!(
            "proto file not found: {}",
            proto_path.display()
        )));
    }

    let mut includes: Vec<PathBuf> = import_paths.iter().map(PathBuf::from).collect();
    if let Some(parent) = proto_path.parent() {
        if !includes.iter().any(|p| p == parent) {
            includes.push(parent.to_path_buf());
        }
    }

    let file_descriptor_set = protox::compile([proto_path], includes)
        .map_err(|e| KestrelError::Grpc(format!("failed compiling .proto file: {e}")))?;

    let mut encoded = Vec::new();
    file_descriptor_set
        .encode(&mut encoded)
        .map_err(|e| KestrelError::Grpc(format!("failed encoding descriptor set: {e}")))?;

    DescriptorPool::decode(encoded.as_slice())
        .map_err(|e| KestrelError::Grpc(format!("failed building descriptor pool: {e}")))
}

/// Lists all services, methods, and auto-generated sample JSON payloads from a `.proto` file.
pub fn inspect_proto_file(
    proto_file: impl AsRef<Path>,
    import_paths: &[String],
) -> Result<Vec<GrpcServiceInfo>> {
    let pool = compile_proto_pool(proto_file, import_paths)?;
    Ok(list_services(&pool))
}

pub fn list_services(pool: &DescriptorPool) -> Vec<GrpcServiceInfo> {
    pool.services()
        .map(|svc| {
            let methods = svc
                .methods()
                .map(|m| {
                    let sample = sample_message_json(&m.input(), 0);
                    let sample_payload_json =
                        serde_json::to_string_pretty(&sample).unwrap_or_else(|_| "{}".into());
                    GrpcMethodInfo {
                        name: m.name().to_string(),
                        full_name: m.full_name().to_string(),
                        input_type: m.input().full_name().to_string(),
                        output_type: m.output().full_name().to_string(),
                        client_streaming: m.is_client_streaming(),
                        server_streaming: m.is_server_streaming(),
                        sample_payload_json,
                    }
                })
                .collect();
            GrpcServiceInfo {
                full_name: svc.full_name().to_string(),
                methods,
            }
        })
        .collect()
}

/// Generates a realistic starter JSON skeleton for any Protobuf message descriptor.
fn sample_message_json(desc: &MessageDescriptor, depth: usize) -> Value {
    if depth > 4 {
        return Value::Object(Map::new());
    }
    let mut map = Map::new();
    for field in desc.fields() {
        let val = sample_kind_value(&field.kind(), depth + 1);
        let final_val = if field.is_list() {
            Value::Array(vec![val])
        } else {
            val
        };
        map.insert(field.json_name().to_string(), final_val);
    }
    Value::Object(map)
}

fn sample_kind_value(kind: &Kind, depth: usize) -> Value {
    match kind {
        Kind::Double | Kind::Float => Value::from(0.0),
        Kind::Int32 | Kind::Int64 | Kind::Sint32 | Kind::Sint64 | Kind::Sfixed32 | Kind::Sfixed64 => {
            Value::from(0)
        }
        Kind::Uint32 | Kind::Uint64 | Kind::Fixed32 | Kind::Fixed64 => Value::from(0),
        Kind::Bool => Value::Bool(false),
        Kind::String => Value::String("string".to_string()),
        Kind::Bytes => Value::String(String::new()),
        Kind::Enum(e) => e
            .values()
            .next()
            .map(|v| Value::String(v.name().to_string()))
            .unwrap_or_else(|| Value::from(0)),
        Kind::Message(m) => sample_message_json(m, depth),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn compiles_proto_without_protoc_and_generates_sample_json() {
        let dir = tempfile::tempdir().unwrap();
        let proto_path = dir.path().join("greeter.proto");
        let mut f = std::fs::File::create(&proto_path).unwrap();
        writeln!(
            f,
            r#"
            syntax = "proto3";
            package helloworld;
            service Greeter {{
              rpc SayHello (HelloRequest) returns (HelloReply);
            }}
            message HelloRequest {{
              string name = 1;
              int32 repeat = 2;
            }}
            message HelloReply {{
              string message = 1;
            }}
            "#
        )
        .unwrap();

        let services = inspect_proto_file(&proto_path, &[]).unwrap();
        assert_eq!(services.len(), 1);
        assert_eq!(services[0].full_name, "helloworld.Greeter");
        assert_eq!(services[0].methods[0].name, "SayHello");
        assert!(services[0].methods[0].sample_payload_json.contains("\"name\""));
    }
}
