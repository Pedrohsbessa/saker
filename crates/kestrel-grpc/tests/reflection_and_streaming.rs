use kestrel_core::domain::{GrpcCallKind, GrpcRequestSpec};
use kestrel_grpc::{reflect_services, DynamicGrpcClient, GrpcStreamHub};
use prost::Message;
use prost_reflect::DescriptorPool;
use std::pin::Pin;
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio_stream::wrappers::TcpListenerStream;
use tokio_stream::{Stream, StreamExt};
use tonic::codec::ProstCodec;
use tonic::server::{StreamingService, ClientStreamingService, ServerStreamingService, UnaryService};
use tonic::{Request, Response, Status};

// Minimal test messages matching the compiled test .proto
#[derive(Clone, PartialEq, Message)]
struct EchoReq {
    #[prost(string, tag = "1")]
    text: String,
    #[prost(int32, tag = "2")]
    value: i32,
}

#[derive(Clone, PartialEq, Message)]
struct EchoResp {
    #[prost(string, tag = "1")]
    reply: String,
    #[prost(int32, tag = "2")]
    total: i32,
}

// Wire-compatible grpc.reflection.v1 messages for our real in-process reflection server
#[derive(Clone, PartialEq, Message)]
struct ReflReq {
    #[prost(string, tag = "1")]
    host: String,
    #[prost(oneof = "ReflReqMsg", tags = "3, 4, 7")]
    message_request: Option<ReflReqMsg>,
}

#[derive(Clone, PartialEq, prost::Oneof)]
enum ReflReqMsg {
    #[prost(string, tag = "3")]
    FileByFilename(String),
    #[prost(string, tag = "4")]
    FileContainingSymbol(String),
    #[prost(string, tag = "7")]
    ListServices(String),
}

#[derive(Clone, PartialEq, Message)]
struct ReflResp {
    #[prost(string, tag = "1")]
    valid_host: String,
    #[prost(oneof = "ReflRespMsg", tags = "4, 6, 7")]
    message_response: Option<ReflRespMsg>,
}

#[derive(Clone, PartialEq, prost::Oneof)]
#[allow(clippy::enum_variant_names)]
enum ReflRespMsg {
    #[prost(message, tag = "4")]
    FileDescriptorResponse(FileDescResp),
    #[prost(message, tag = "6")]
    ListServicesResponse(ListSvcResp),
    #[prost(message, tag = "7")]
    ErrorResponse(ReflErr),
}

#[derive(Clone, PartialEq, Message)]
struct FileDescResp {
    #[prost(bytes = "vec", repeated, tag = "1")]
    file_descriptor_proto: Vec<Vec<u8>>,
}

#[derive(Clone, PartialEq, Message)]
struct ListSvcResp {
    #[prost(message, repeated, tag = "1")]
    service: Vec<SvcItem>,
}

#[derive(Clone, PartialEq, Message)]
struct SvcItem {
    #[prost(string, tag = "1")]
    name: String,
}

#[derive(Clone, PartialEq, Message)]
struct ReflErr {
    #[prost(int32, tag = "1")]
    error_code: i32,
    #[prost(string, tag = "2")]
    error_message: String,
}

// Build a clean tonic HTTP/2 server with manual Grpc dispatch
async fn start_test_grpc_server() -> (String, tokio::task::JoinHandle<()>) {
    let dir = tempfile::tempdir().unwrap();
    let proto_path = dir.path().join("echo.proto");
    std::fs::write(
        &proto_path,
        r#"
        syntax = "proto3";
        package test;
        service EchoService {
          rpc UnaryEcho (EchoReq) returns (EchoResp);
          rpc ServerTicks (EchoReq) returns (stream EchoResp);
          rpc ClientSum (stream EchoReq) returns (EchoResp);
          rpc BidiChat (stream EchoReq) returns (stream EchoResp);
        }
        message EchoReq {
          string text = 1;
          int32 value = 2;
        }
        message EchoResp {
          string reply = 1;
          int32 total = 2;
        }
        "#,
    )
    .unwrap();

    let fds = protox::compile([&proto_path], [dir.path()]).unwrap();
    let mut file_bytes = Vec::new();
    fds.file[0].encode(&mut file_bytes).unwrap();
    // Keep pool check valid
    let mut full_bytes = Vec::new();
    fds.encode(&mut full_bytes).unwrap();
    let _pool = DescriptorPool::decode(full_bytes.as_slice()).unwrap();

    let file_bytes = Arc::new(file_bytes);
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let incoming = TcpListenerStream::new(listener);

    let handle = tokio::spawn(async move {
        let _ = tonic::transport::Server::builder()
            .add_service(ReflectionServerV1 {
                file_descriptor_bytes: file_bytes,
            })
            .add_service(EchoTestServer)
            .serve_with_incoming(incoming)
            .await;
    });

    // Give HTTP/2 listener a tiny moment to start accepting
    tokio::time::sleep(std::time::Duration::from_millis(30)).await;
    (format!("http://{addr}"), handle)
}

#[derive(Clone)]
struct ReflectionServerV1 {
    file_descriptor_bytes: Arc<Vec<u8>>,
}

impl tonic::server::NamedService for ReflectionServerV1 {
    const NAME: &'static str = "grpc.reflection.v1.ServerReflection";
}

impl tonic::codegen::Service<http::Request<tonic::body::BoxBody>> for ReflectionServerV1 {
    type Response = http::Response<tonic::body::BoxBody>;
    type Error = std::convert::Infallible;
    type Future = Pin<Box<dyn std::future::Future<Output = Result<Self::Response, Self::Error>> + Send>>;

    fn poll_ready(
        &mut self,
        _cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Result<(), Self::Error>> {
        std::task::Poll::Ready(Ok(()))
    }

    fn call(&mut self, req: http::Request<tonic::body::BoxBody>) -> Self::Future {
        let fd_bytes = self.file_descriptor_bytes.clone();
        Box::pin(async move {
            struct ReflSvc(Arc<Vec<u8>>);
            impl StreamingService<ReflReq> for ReflSvc {
                type Response = ReflResp;
                type ResponseStream = Pin<Box<dyn Stream<Item = Result<ReflResp, Status>> + Send>>;
                type Future = Pin<Box<dyn std::future::Future<Output = Result<Response<Self::ResponseStream>, Status>> + Send>>;

                fn call(&mut self, request: Request<tonic::Streaming<ReflReq>>) -> Self::Future {
                    let fd = self.0.clone();
                    Box::pin(async move {
                        let mut stream = request.into_inner();
                        let out = async_stream_channel(move |tx| async move {
                            while let Some(Ok(r)) = stream.next().await {
                                let resp = match r.message_request {
                                    Some(ReflReqMsg::ListServices(_)) => ReflResp {
                                        valid_host: r.host,
                                        message_response: Some(ReflRespMsg::ListServicesResponse(ListSvcResp {
                                            service: vec![
                                                SvcItem { name: "test.EchoService".into() },
                                                SvcItem { name: "grpc.reflection.v1.ServerReflection".into() },
                                            ],
                                        })),
                                    },
                                    Some(ReflReqMsg::FileContainingSymbol(_))
                                    | Some(ReflReqMsg::FileByFilename(_)) => ReflResp {
                                        valid_host: r.host,
                                        message_response: Some(ReflRespMsg::FileDescriptorResponse(FileDescResp {
                                            file_descriptor_proto: vec![(*fd).clone()],
                                        })),
                                    },
                                    None => ReflResp {
                                        valid_host: r.host,
                                        message_response: Some(ReflRespMsg::ErrorResponse(ReflErr {
                                            error_code: 3,
                                            error_message: "empty request".into(),
                                        })),
                                    },
                                };
                                let _ = tx.send(Ok(resp)).await;
                            }
                        });
                        Ok(Response::new(out))
                    })
                }
            }
            let mut grpc = tonic::server::Grpc::new(ProstCodec::<ReflResp, ReflReq>::default());
            Ok(grpc.streaming(ReflSvc(fd_bytes), req).await)
        })
    }
}

#[derive(Clone)]
struct EchoTestServer;

impl tonic::server::NamedService for EchoTestServer {
    const NAME: &'static str = "test.EchoService";
}

impl tonic::codegen::Service<http::Request<tonic::body::BoxBody>> for EchoTestServer {
    type Response = http::Response<tonic::body::BoxBody>;
    type Error = std::convert::Infallible;
    type Future = Pin<Box<dyn std::future::Future<Output = Result<Self::Response, Self::Error>> + Send>>;

    fn poll_ready(
        &mut self,
        _cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Result<(), Self::Error>> {
        std::task::Poll::Ready(Ok(()))
    }

    fn call(&mut self, req: http::Request<tonic::body::BoxBody>) -> Self::Future {
        let path = req.uri().path().to_string();

        Box::pin(async move {
            match path.as_str() {
                "/test.EchoService/UnaryEcho" => {
                    struct UnarySvc;
                    impl UnaryService<EchoReq> for UnarySvc {
                        type Response = EchoResp;
                        type Future = Pin<Box<dyn std::future::Future<Output = Result<Response<EchoResp>, Status>> + Send>>;
                        fn call(&mut self, request: Request<EchoReq>) -> Self::Future {
                            let inner = request.into_inner();
                            Box::pin(async move {
                                Ok(Response::new(EchoResp {
                                    reply: format!("echo:{}", inner.text),
                                    total: inner.value * 2,
                                }))
                            })
                        }
                    }
                    let mut grpc = tonic::server::Grpc::new(ProstCodec::<EchoResp, EchoReq>::default());
                    Ok(grpc.unary(UnarySvc, req).await)
                }
                "/test.EchoService/ServerTicks" => {
                    struct SrvStreamSvc;
                    impl ServerStreamingService<EchoReq> for SrvStreamSvc {
                        type Response = EchoResp;
                        type ResponseStream = Pin<Box<dyn Stream<Item = Result<EchoResp, Status>> + Send>>;
                        type Future = Pin<Box<dyn std::future::Future<Output = Result<Response<Self::ResponseStream>, Status>> + Send>>;
                        #[allow(clippy::result_large_err)]
                        fn call(&mut self, request: Request<EchoReq>) -> Self::Future {
                            let inner = request.into_inner();
                            Box::pin(async move {
                                let items: Vec<Result<EchoResp, Status>> = (1..=3)
                                    .map(|i| {
                                        Ok(EchoResp {
                                            reply: format!("{}-{i}", inner.text),
                                            total: inner.value + i,
                                        })
                                    })
                                    .collect();
                                Ok(Response::new(Box::pin(tokio_stream::iter(items)) as Self::ResponseStream))
                            })
                        }
                    }
                    let mut grpc = tonic::server::Grpc::new(ProstCodec::<EchoResp, EchoReq>::default());
                    Ok(grpc.server_streaming(SrvStreamSvc, req).await)
                }
                "/test.EchoService/ClientSum" => {
                    struct CliStreamSvc;
                    impl ClientStreamingService<EchoReq> for CliStreamSvc {
                        type Response = EchoResp;
                        type Future = Pin<Box<dyn std::future::Future<Output = Result<Response<EchoResp>, Status>> + Send>>;
                        fn call(&mut self, request: Request<tonic::Streaming<EchoReq>>) -> Self::Future {
                            Box::pin(async move {
                                let mut stream = request.into_inner();
                                let mut sum = 0;
                                let mut labels = Vec::new();
                                while let Some(Ok(item)) = stream.next().await {
                                    sum += item.value;
                                    if !item.text.is_empty() {
                                        labels.push(item.text);
                                    }
                                }
                                Ok(Response::new(EchoResp {
                                    reply: labels.join("+"),
                                    total: sum,
                                }))
                            })
                        }
                    }
                    let mut grpc = tonic::server::Grpc::new(ProstCodec::<EchoResp, EchoReq>::default());
                    Ok(grpc.client_streaming(CliStreamSvc, req).await)
                }
                "/test.EchoService/BidiChat" => {
                    struct BidiSvc;
                    impl StreamingService<EchoReq> for BidiSvc {
                        type Response = EchoResp;
                        type ResponseStream = Pin<Box<dyn Stream<Item = Result<EchoResp, Status>> + Send>>;
                        type Future = Pin<Box<dyn std::future::Future<Output = Result<Response<Self::ResponseStream>, Status>> + Send>>;
                        fn call(&mut self, request: Request<tonic::Streaming<EchoReq>>) -> Self::Future {
                            Box::pin(async move {
                                let mut stream = request.into_inner();
                                let out = async_stream_channel(move |tx| async move {
                                    let mut running = 0;
                                    while let Some(Ok(item)) = stream.next().await {
                                        running += item.value;
                                        let _ = tx
                                            .send(Ok(EchoResp {
                                                reply: format!("ack:{}", item.text),
                                                total: running,
                                            }))
                                            .await;
                                    }
                                });
                                Ok(Response::new(out))
                            })
                        }
                    }
                    let mut grpc = tonic::server::Grpc::new(ProstCodec::<EchoResp, EchoReq>::default());
                    Ok(grpc.streaming(BidiSvc, req).await)
                }
                _ => Ok(Status::unimplemented(format!("unknown path {path}")).into_http()),
            }
        })
    }
}

fn async_stream_channel<T, F, Fut>(
    producer: F,
) -> Pin<Box<dyn Stream<Item = Result<T, Status>> + Send>>
where
    T: Send + 'static,
    F: FnOnce(tokio::sync::mpsc::Sender<Result<T, Status>>) -> Fut + Send + 'static,
    Fut: std::future::Future<Output = ()> + Send + 'static,
{
    let (tx, rx) = tokio::sync::mpsc::channel(32);
    tokio::spawn(producer(tx));
    Box::pin(tokio_stream::wrappers::ReceiverStream::new(rx))
}

#[tokio::test]
async fn reflection_and_all_four_grpc_modes_work_without_local_proto() {
    let (endpoint, server_handle) = start_test_grpc_server().await;

    // 1. Discover services purely via gRPC Server Reflection (no .proto!)
    let services = reflect_services(&endpoint, &[], 5_000).await.unwrap();
    assert_eq!(services.len(), 1);
    assert_eq!(services[0].full_name, "test.EchoService");
    assert_eq!(services[0].methods.len(), 4);

    let client = DynamicGrpcClient::new();

    // 2. Unary RPC (via Reflection — proto_file is None!)
    let unary = client
        .invoke(&GrpcRequestSpec {
            endpoint: endpoint.clone(),
            service: "test.EchoService".into(),
            method: "UnaryEcho".into(),
            proto_file: None,
            payload_json: r#"{"text":"kestrel","value":21}"#.into(),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(unary.status_code, 0);
    assert_eq!(unary.call_kind, GrpcCallKind::Unary);
    assert!(unary.payload_json.contains("echo:kestrel"));
    assert!(unary.payload_json.contains("42"));

    // 3. Server Streaming RPC
    let server_stream = client
        .invoke(&GrpcRequestSpec {
            endpoint: endpoint.clone(),
            service: "test.EchoService".into(),
            method: "ServerTicks".into(),
            proto_file: None,
            payload_json: r#"{"text":"tick","value":10}"#.into(),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(server_stream.status_code, 0);
    assert_eq!(server_stream.call_kind, GrpcCallKind::ServerStreaming);
    assert_eq!(server_stream.messages.len(), 3);
    assert!(server_stream.messages[2].contains("tick-3"));

    // 4. Client Streaming RPC
    let client_stream = client
        .invoke(&GrpcRequestSpec {
            endpoint: endpoint.clone(),
            service: "test.EchoService".into(),
            method: "ClientSum".into(),
            proto_file: None,
            stream_messages: vec![
                r#"{"text":"a","value":10}"#.into(),
                r#"{"text":"b","value":25}"#.into(),
                r#"{"text":"c","value":65}"#.into(),
            ],
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(client_stream.status_code, 0);
    assert_eq!(client_stream.call_kind, GrpcCallKind::ClientStreaming);
    assert!(client_stream.payload_json.contains("100"));
    assert!(client_stream.payload_json.contains("a+b+c"));

    // 5. Bidirectional Streaming RPC (batch invoke)
    let bidi = client
        .invoke(&GrpcRequestSpec {
            endpoint: endpoint.clone(),
            service: "test.EchoService".into(),
            method: "BidiChat".into(),
            proto_file: None,
            stream_messages: vec![
                r#"{"text":"hi","value":5}"#.into(),
                r#"{"text":"rust","value":7}"#.into(),
            ],
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(bidi.status_code, 0);
    assert_eq!(bidi.call_kind, GrpcCallKind::BidiStreaming);
    assert_eq!(bidi.messages.len(), 2);
    assert!(bidi.messages[0].contains("ack:hi"));
    assert!(bidi.messages[1].contains("12"));

    // 6. Interactive Live Bidi Streaming Hub (send frames over time, half-close, receive events)
    let hub = GrpcStreamHub::new();
    let mut rx = hub.subscribe();
    let sid = hub
        .start_stream(GrpcRequestSpec {
            endpoint: endpoint.clone(),
            service: "test.EchoService".into(),
            method: "BidiChat".into(),
            proto_file: None,
            ..Default::default()
        })
        .await
        .unwrap();

    hub.send_message(&sid, r#"{"text":"live1","value":3}"#).await.unwrap();
    hub.send_message(&sid, r#"{"text":"live2","value":4}"#).await.unwrap();
    hub.finish_sending(&sid).await.unwrap();

    let mut received_incoming = Vec::new();
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(3);
    while tokio::time::Instant::now() < deadline {
        if let Ok(Ok(ev)) = tokio::time::timeout(std::time::Duration::from_millis(400), rx.recv()).await {
            if ev.session_id == sid && ev.kind == "message" && ev.direction == kestrel_core::domain::WsDirection::Incoming {
                received_incoming.push(ev.payload_json);
                if received_incoming.len() >= 2 {
                    break;
                }
            }
        }
    }
    assert_eq!(received_incoming.len(), 2, "expected 2 live bidi messages, got {received_incoming:?}");
    assert!(received_incoming[1].contains("ack:live2"));

    server_handle.abort();
}
