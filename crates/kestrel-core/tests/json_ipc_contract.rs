use kestrel_core::domain::{
    Collection, Environment, GrpcRequestSpec, HttpMethod, HttpRequestSpec, MockRoute,
    SavedRequest, SseRequestSpec, Workspace, WorkspaceManifest, WsRequestSpec,
};
use indexmap::IndexMap;

#[test]
fn json_ipc_always_serializes_empty_collections_as_arrays_and_objects() {
    let starter_req = SavedRequest::new_http(
        "Sample GET Request",
        HttpRequestSpec {
            method: HttpMethod::Get,
            url: "https://httpbin.org/get".into(),
            ..Default::default()
        },
    );

    let ws = Workspace {
        root_path: "/tmp/default-workspace".into(),
        manifest: WorkspaceManifest::default(),
        collections: vec![
            Collection {
                version: 1,
                id: "getting-started".into(),
                name: "getting-started".into(),
                description: None,
                auth: Default::default(),
                variables: Vec::new(),
                scripts: Default::default(),
                requests: vec![starter_req],
                folders: Vec::new(),
                slug: "getting-started".into(),
            },
            Collection {
                version: 1,
                id: "empty-col".into(),
                name: "Empty Collection".into(),
                description: None,
                auth: Default::default(),
                variables: Vec::new(),
                scripts: Default::default(),
                requests: Vec::new(),
                folders: Vec::new(),
                slug: "empty-col".into(),
            },
        ],
        environments: vec![Environment::new("empty-env")],
    };

    let json = serde_json::to_value(&ws).expect("serialize workspace to JSON");

    // WorkspaceManifest.globals
    assert!(
        json["manifest"]["globals"].is_array(),
        "manifest.globals must be serialized as JSON array, got: {:?}",
        json["manifest"]["globals"]
    );

    // Collection.variables, Collection.requests & Collection.folders
    assert!(json["collections"][0]["variables"].is_array());
    assert!(json["collections"][1]["requests"].is_array());
    assert!(json["collections"][0]["folders"].is_array());

    // SavedRequest.tags, SavedRequest.assertions, HttpRequestSpec.query & headers
    let req_json = &json["collections"][0]["requests"][0];
    assert!(req_json["tags"].is_array(), "request.tags missing in JSON");
    assert!(
        req_json["assertions"].is_array(),
        "request.assertions missing in JSON"
    );
    assert!(
        req_json["http"]["query"].is_array(),
        "request.http.query missing in JSON"
    );
    assert!(
        req_json["http"]["headers"].is_array(),
        "request.http.headers missing in JSON"
    );

    // Environment.variables
    assert!(
        json["environments"][0]["variables"].is_array(),
        "environment.variables missing in JSON"
    );

    // Realtime & gRPC specs
    let ws_json = serde_json::to_value(WsRequestSpec::default()).unwrap();
    assert!(ws_json["headers"].is_array());
    assert!(ws_json["subprotocols"].is_array());

    let sse_json = serde_json::to_value(SseRequestSpec::default()).unwrap();
    assert!(sse_json["headers"].is_array());

    let grpc_json = serde_json::to_value(GrpcRequestSpec::default()).unwrap();
    assert!(grpc_json["import_paths"].is_array());
    assert!(grpc_json["stream_messages"].is_array());
    assert!(grpc_json["metadata"].is_array());

    // MockRoute.headers
    let mock_json = serde_json::to_value(MockRoute {
        id: "r1".into(),
        name: "Health".into(),
        method: "GET".into(),
        path: "/health".into(),
        status: 200,
        headers: IndexMap::new(),
        body: "{}".into(),
        delay_ms: 0,
        enabled: true,
    })
    .unwrap();
    assert!(
        mock_json["headers"].is_object(),
        "mock_route.headers must be serialized as JSON object"
    );
}

#[test]
fn minimal_json_without_empty_arrays_still_deserializes() {
    let raw_req = r#"{
        "version": 1,
        "id": "3e6d6809-04ff-4d68-8c55-b4e464c3ab67",
        "name": "Sample GET Request",
        "protocol": "http",
        "sort_order": 0,
        "http": {
            "method": "GET",
            "url": "https://httpbin.org/get",
            "auth": { "type": "none" },
            "body": { "type": "none" }
        },
        "scripts": {}
    }"#;
    let parsed: SavedRequest = serde_json::from_str(raw_req).expect("minimal JSON should parse");
    assert!(parsed.tags.is_empty());
    assert!(parsed.assertions.is_empty());
    let http = parsed.http.expect("http spec");
    assert!(http.query.is_empty());
    assert!(http.headers.is_empty());
}
