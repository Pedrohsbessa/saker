#![forbid(unsafe_code)]

use anyhow::{bail, Context, Result};
use clap::{Parser, Subcommand, ValueEnum};
use comfy_table::{presets::UTF8_FULL_CONDENSED, Table};
use owo_colors::OwoColorize;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use kestrel_core::diff::diff_payloads;
use kestrel_core::domain::{
    AuthConfig, GrpcRequestSpec, HttpMethod, HttpRequestSpec, KeyValue, LoadTestConfig,
    MockServerConfig, OAuth2PkceConfig, ProxyConfig, RequestBody, SseRequestSpec, WsRequestSpec,
};
use kestrel_core::interpolation::VariableScope;
use kestrel_core::ports::{HttpExecutor, SecretVault, WorkspaceRepository};
use kestrel_grpc::{inspect_proto_file, reflect_services, DynamicGrpcClient};
use kestrel_http::{OAuth2PkceManager, ReqwestHttpExecutor};
use kestrel_import::{
    export_postman_collection, import_openapi, import_postman_collection,
    import_postman_environment, parse_curl,
};
use kestrel_realtime::{SseHub, WebSocketHub};
use kestrel_runner::{
    load_data_rows, render_junit_xml, run_load_test, CollectionRunOptions, CollectionRunner,
    LocalMockServer, LocalProxyServer,
};
use kestrel_script::BoaScriptEngine;
use kestrel_storage::{EncryptedFileVault, FsWorkspaceRepository};

#[derive(Parser, Debug)]
#[command(
    name = "kestrel",
    version,
    about = "Kestrel — Local-first, Git-friendly, native Rust API platform (Postman replacement)"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand, Debug)]
enum Commands {
    /// Initialize a new Git-friendly Kestrel workspace directory
    Init {
        /// Target workspace directory
        #[arg(default_value = ".")]
        path: PathBuf,
        /// Workspace display name
        #[arg(long, default_value = "My API Workspace")]
        name: String,
    },

    /// Send an ad-hoc HTTP/REST request immediately
    Send {
        /// HTTP method (GET, POST, PUT, PATCH, DELETE, ...)
        method: String,
        /// Target URL
        url: String,
        /// Header in `Key: Value` format (repeatable)
        #[arg(short = 'H', long = "header")]
        headers: Vec<String>,
        /// Request body (raw JSON or text)
        #[arg(short = 'd', long = "data")]
        body: Option<String>,
        /// Bearer token authentication
        #[arg(long)]
        bearer: Option<String>,
        /// Timeout in milliseconds
        #[arg(long, default_value_t = 30000)]
        timeout_ms: u64,
        /// Output full response as JSON
        #[arg(long)]
        json: bool,
    },

    /// Execute a Kestrel collection (CI/CD replacement for Newman / Postman CLI)
    Run {
        /// Collection slug or name inside the workspace
        collection: String,
        /// Workspace directory path
        #[arg(short = 'w', long, default_value = ".")]
        workspace: PathBuf,
        /// Environment name to activate
        #[arg(short = 'e', long)]
        env: Option<String>,
        /// Optional vault passphrase (or env KESTREL_VAULT_PASSWORD)
        #[arg(long, env = "KESTREL_VAULT_PASSWORD")]
        vault_password: Option<String>,
        /// Number of iterations
        #[arg(short = 'n', long, default_value_t = 1)]
        iterations: usize,
        /// Optional CSV or JSON data file for data-driven testing
        #[arg(long)]
        data: Option<PathBuf>,
        /// Delay between requests in milliseconds
        #[arg(long, default_value_t = 0)]
        delay_ms: u64,
        /// Stop immediately on first failure
        #[arg(long)]
        bail: bool,
        /// Write JUnit XML report to this path
        #[arg(long)]
        junit: Option<PathBuf>,
        /// Print full JSON summary
        #[arg(long)]
        json: bool,
    },

    /// Run a native high-performance Rust HTTP load test with HDR histogram percentiles
    Load {
        /// Target URL
        url: String,
        /// HTTP method
        #[arg(short = 'X', long, default_value = "GET")]
        method: String,
        /// Concurrent virtual users
        #[arg(short = 'c', long, default_value_t = 10)]
        vus: usize,
        /// Test duration in seconds (ignored when --requests is set)
        #[arg(short = 'd', long, default_value_t = 10)]
        duration: u64,
        /// Fixed total number of requests
        #[arg(short = 'n', long)]
        requests: Option<u64>,
        /// Ramp-up period in seconds
        #[arg(long, default_value_t = 0)]
        ramp_up: u64,
        /// Header in `Key: Value` format (repeatable)
        #[arg(short = 'H', long = "header")]
        headers: Vec<String>,
        /// Optional JSON body
        #[arg(long)]
        body: Option<String>,
        /// Output JSON summary
        #[arg(long)]
        json: bool,
    },

    /// Start a local Axum HTTP Mock Server with live request traffic logging
    Mock {
        /// Path to mock configuration `.toml` file
        #[arg(short = 'c', long)]
        config: PathBuf,
        /// Override listening port
        #[arg(short = 'p', long)]
        port: Option<u16>,
    },

    /// Start a local HTTP Proxy Interceptor (Forward HTTP_PROXY or Reverse Proxy mode)
    Proxy {
        /// Listening port
        #[arg(short = 'p', long, default_value_t = 8888)]
        port: u16,
        /// Optional target base URL for transparent reverse-proxy mode (omit for HTTP_PROXY forward mode)
        #[arg(short = 't', long)]
        target: Option<String>,
    },

    /// Execute an OAuth 2.0 Authorization Code + PKCE (S256) flow with local loopback callback
    OauthPkce {
        #[arg(long)]
        auth_url: String,
        #[arg(long)]
        token_url: String,
        #[arg(long)]
        client_id: String,
        #[arg(long)]
        client_secret: Option<String>,
        #[arg(long)]
        scope: Option<String>,
        #[arg(long, default_value_t = 8914)]
        port: u16,
    },

    /// Import Postman v2.1, OpenAPI 3.x (JSON/YAML), or cURL into a Kestrel workspace
    Import {
        /// Source format
        #[arg(value_enum)]
        format: ImportFormat,
        /// File path (or raw cURL command string when format=curl)
        input: String,
        /// Target Kestrel workspace directory
        #[arg(short = 'w', long, default_value = ".")]
        workspace: PathBuf,
        /// Collection slug for cURL imports
        #[arg(long, default_value = "imported")]
        collection: String,
    },

    /// Export a Kestrel collection to Postman v2.1 JSON
    Export {
        /// Collection slug or name
        collection: String,
        /// Workspace directory
        #[arg(short = 'w', long, default_value = ".")]
        workspace: PathBuf,
        /// Destination JSON file path
        #[arg(short = 'o', long)]
        output: PathBuf,
    },

    /// Dynamic gRPC inspection and invocation (zero protoc required!)
    Grpc {
        #[command(subcommand)]
        action: GrpcSubcommand,
    },

    /// Connect to a WebSocket endpoint and stream live messages
    Ws {
        /// WebSocket URL (`ws://` or `wss://`)
        url: String,
        /// Optional initial message to send upon connect
        #[arg(short = 'm', long)]
        message: Option<String>,
    },

    /// Stream Server-Sent Events (SSE) in real time
    Sse {
        /// SSE endpoint URL
        url: String,
        /// Optional Last-Event-ID header
        #[arg(long)]
        last_event_id: Option<String>,
    },

    /// Manage local encrypted secrets (.kestrel.vault - AES-256-GCM + Argon2id)
    Vault {
        #[command(subcommand)]
        action: VaultSubcommand,
    },

    /// Compute structural JSON and line-by-line diff between two response files
    Diff {
        /// Left response file
        left: PathBuf,
        /// Right response file
        right: PathBuf,
    },
}

#[derive(ValueEnum, Debug, Clone)]
enum ImportFormat {
    Postman,
    PostmanEnv,
    Openapi,
    Curl,
}

#[derive(Subcommand, Debug)]
enum GrpcSubcommand {
    /// Inspect services, methods, and sample JSON payloads in a `.proto` file
    Inspect {
        proto: PathBuf,
        #[arg(short = 'I', long = "import")]
        imports: Vec<String>,
    },
    /// Discover services & schemas remotely via gRPC Server Reflection (v1 / v1alpha, no .proto needed!)
    Reflect {
        #[arg(long)]
        endpoint: String,
        #[arg(long, default_value_t = 10000)]
        timeout_ms: u64,
    },
    /// Invoke a gRPC method (Unary, Server/Client/Bidi Streaming) via .proto or Server Reflection
    Call {
        /// Optional .proto file (omit to automatically use gRPC Server Reflection!)
        #[arg(long)]
        proto: Option<PathBuf>,
        #[arg(long)]
        endpoint: String,
        #[arg(long)]
        service: String,
        #[arg(long)]
        method: String,
        #[arg(short = 'd', long, default_value = "{}")]
        data: String,
        /// Repeatable JSON messages for client-streaming or bidirectional-streaming RPCs
        #[arg(long = "stream-msg")]
        stream_messages: Vec<String>,
        #[arg(short = 'I', long = "import")]
        imports: Vec<String>,
    },
}

#[derive(Subcommand, Debug)]
enum VaultSubcommand {
    /// Store an encrypted secret in `.kestrel.vault`
    Set {
        key: String,
        value: String,
        #[arg(short = 'w', long, default_value = ".")]
        workspace: PathBuf,
        #[arg(long, env = "KESTREL_VAULT_PASSWORD")]
        password: String,
    },
    /// List stored secret keys (never prints plaintext values)
    List {
        #[arg(short = 'w', long, default_value = ".")]
        workspace: PathBuf,
        #[arg(long, env = "KESTREL_VAULT_PASSWORD")]
        password: String,
    },
    /// Delete a secret from `.kestrel.vault`
    Delete {
        key: String,
        #[arg(short = 'w', long, default_value = ".")]
        workspace: PathBuf,
        #[arg(long, env = "KESTREL_VAULT_PASSWORD")]
        password: String,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();

    match cli.command {
        Commands::Init { path, name } => {
            FsWorkspaceRepository::init_workspace(&path, &name)?;
            println!(
                "{} Initialized Kestrel workspace '{}' at {}",
                "✓".green().bold(),
                name.bold(),
                path.display()
            );
        }

        Commands::Send {
            method,
            url,
            headers,
            body,
            bearer,
            timeout_ms,
            json,
        } => {
            let parsed_headers = parse_header_args(&headers);
            let req_body = match body {
                Some(b) if b.trim_start().starts_with('{') || b.trim_start().starts_with('[') => {
                    RequestBody::Json { content: b }
                }
                Some(b) => RequestBody::Raw {
                    content: b,
                    content_type: "text/plain".into(),
                },
                None => RequestBody::None,
            };
            let auth = match bearer {
                Some(token) => AuthConfig::Bearer {
                    token,
                    prefix: "Bearer".into(),
                },
                None => AuthConfig::None,
            };

            let mut spec = HttpRequestSpec {
                method: HttpMethod::parse(&method),
                url,
                headers: parsed_headers,
                auth,
                body: req_body,
                ..Default::default()
            };
            spec.settings.timeout_ms = timeout_ms;

            let http = ReqwestHttpExecutor::new();
            let resp = http.execute(&spec).await?;

            if json {
                println!("{}", serde_json::to_string_pretty(&resp)?);
            } else {
                let status_str = format!("{} {}", resp.status, resp.status_text);
                let colored_status = if resp.status < 300 {
                    status_str.green().bold().to_string()
                } else if resp.status < 400 {
                    status_str.yellow().bold().to_string()
                } else {
                    status_str.red().bold().to_string()
                };
                println!(
                    "{} {}  {}  {}ms  {} bytes",
                    resp.http_version.dimmed(),
                    colored_status,
                    resp.final_url.cyan(),
                    resp.timings.total_ms,
                    resp.size.body_bytes
                );
                println!();
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&resp.body_text) {
                    println!("{}", serde_json::to_string_pretty(&val)?);
                } else {
                    println!("{}", resp.body_text);
                }
            }
        }

        Commands::Run {
            collection,
            workspace,
            env,
            vault_password,
            iterations,
            data,
            delay_ms,
            bail: bail_on_failure,
            junit,
            json,
        } => {
            let repo = FsWorkspaceRepository::new(&workspace);
            let ws = repo.load_workspace().await?;
            let col = ws
                .collections
                .iter()
                .find(|c| {
                    c.slug.eq_ignore_ascii_case(&collection)
                        || c.name.eq_ignore_ascii_case(&collection)
                })
                .with_context(|| format!("collection '{collection}' not found in workspace"))?;

            let mut scope = VariableScope::default();
            for g in &ws.manifest.globals {
                if g.enabled && !g.secret {
                    scope.globals.insert(g.key.clone(), g.value.clone());
                }
            }

            let target_env = env.or(ws.manifest.active_environment.clone());
            if let Some(env_name) = target_env {
                if let Some(found_env) = ws
                    .environments
                    .iter()
                    .find(|e| e.name.eq_ignore_ascii_case(&env_name))
                {
                    for v in &found_env.variables {
                        if v.enabled && !v.secret {
                            scope.environment.insert(v.key.clone(), v.value.clone());
                        }
                    }
                }
            }

            if let Some(pw) = vault_password {
                let mut vault = EncryptedFileVault::new(&workspace);
                if vault.exists() {
                    vault.unlock(&pw)?;
                    scope.secrets = vault.get_all()?;
                }
            }

            let data_rows = match data {
                Some(p) => load_data_rows(p)?,
                None => Vec::new(),
            };

            let options = CollectionRunOptions {
                iterations,
                delay_ms,
                bail_on_failure,
                data_rows,
                folder_filter: None,
            };

            let http = ReqwestHttpExecutor::new();
            let scripts = BoaScriptEngine::default();
            let runner = CollectionRunner::new(&http, &scripts);

            let summary = runner
                .run(col, &scope, &options, |step| {
                    if !json {
                        let mark = if step.passed {
                            "PASS".green().bold().to_string()
                        } else {
                            "FAIL".red().bold().to_string()
                        };
                        let meta = step
                            .outcome
                            .as_ref()
                            .map(|o| {
                                format!(
                                    "{} {} ({}ms)",
                                    o.response.status, o.resolved_method, o.response.timings.total_ms
                                )
                            })
                            .unwrap_or_else(|| step.error.clone().unwrap_or_default());
                        println!("  [{mark}] [iter {}] {} — {}", step.iteration, step.request_name, meta);
                    }
                })
                .await?;

            if let Some(junit_path) = junit {
                let xml = render_junit_xml(&summary);
                std::fs::write(&junit_path, xml)?;
            }

            if json {
                println!("{}", serde_json::to_string_pretty(&summary)?);
            } else {
                println!();
                let mut table = Table::new();
                table.load_preset(UTF8_FULL_CONDENSED);
                table.set_header(vec!["Metric", "Passed", "Failed", "Total"]);
                table.add_row(vec![
                    "Requests".to_string(),
                    summary.passed_requests.to_string(),
                    summary.failed_requests.to_string(),
                    summary.total_requests.to_string(),
                ]);
                table.add_row(vec![
                    "Assertions & Tests".to_string(),
                    summary.passed_assertions.to_string(),
                    summary.failed_assertions.to_string(),
                    summary.total_assertions.to_string(),
                ]);
                println!("{table}");
                println!(
                    "Total time: {}ms",
                    summary.total_duration_ms.to_string().bold()
                );
            }

            if !summary.passed {
                std::process::exit(1);
            }
        }

        Commands::Load {
            url,
            method,
            vus,
            duration,
            requests,
            ramp_up,
            headers,
            body,
            json,
        } => {
            let req_body = match body {
                Some(b) => RequestBody::Json { content: b },
                None => RequestBody::None,
            };
            let cfg = LoadTestConfig {
                request: HttpRequestSpec {
                    method: HttpMethod::parse(&method),
                    url: url.clone(),
                    headers: parse_header_args(&headers),
                    body: req_body,
                    ..Default::default()
                },
                virtual_users: vus,
                duration_secs: duration,
                total_requests: requests,
                ramp_up_secs: ramp_up,
            };

            if !json {
                println!(
                    "{} Running load test against {} ({} VUs)...",
                    "⚡".yellow(),
                    url.cyan(),
                    vus
                );
            }

            let http = Arc::new(ReqwestHttpExecutor::new());
            let summary = run_load_test(&cfg, http).await?;

            if json {
                println!("{}", serde_json::to_string_pretty(&summary)?);
            } else {
                let mut table = Table::new();
                table.load_preset(UTF8_FULL_CONDENSED);
                table.set_header(vec!["Metric", "Value"]);
                table.add_row(vec!["Requests".into(), summary.total_requests.to_string()]);
                table.add_row(vec![
                    "RPS".into(),
                    format!("{:.2} req/s", summary.requests_per_sec),
                ]);
                table.add_row(vec![
                    "Error Rate".into(),
                    format!("{:.2}%", summary.error_rate_pct),
                ]);
                table.add_row(vec![
                    "Throughput".into(),
                    format!("{:.2} MB/s", summary.throughput_mb_per_sec),
                ]);
                table.add_row(vec![
                    "Latency p50 / p90 / p95 / p99".into(),
                    format!(
                        "{:.2}ms / {:.2}ms / {:.2}ms / {:.2}ms",
                        summary.latency.p50_ms,
                        summary.latency.p90_ms,
                        summary.latency.p95_ms,
                        summary.latency.p99_ms
                    ),
                ]);
                table.add_row(vec![
                    "Min / Mean / Max".into(),
                    format!(
                        "{:.2}ms / {:.2}ms / {:.2}ms",
                        summary.latency.min_ms, summary.latency.mean_ms, summary.latency.max_ms
                    ),
                ]);
                println!("{table}");
            }
        }

        Commands::Mock { config, port } => {
            let raw = std::fs::read_to_string(&config)
                .with_context(|| format!("failed reading mock config {}", config.display()))?;
            let mut cfg: MockServerConfig = toml::from_str(&raw)?;
            if let Some(p) = port {
                cfg.port = p;
            }
            let route_count = cfg.routes.len();
            let handle = LocalMockServer::start(cfg).await?;
            let mut rx = handle.subscribe_hits();

            println!(
                "{} Kestrel Mock Server listening on {} ({} routes). Press Ctrl+C to stop.",
                "✓".green().bold(),
                handle.base_url().cyan().bold(),
                route_count
            );

            loop {
                tokio::select! {
                    Ok(hit) = rx.recv() => {
                        println!(
                            "{} {} {} -> {} ({}ms) [route: {}]",
                            hit.timestamp.format("%H:%M:%S").to_string().dimmed(),
                            hit.method.bold(),
                            hit.path.cyan(),
                            hit.status,
                            hit.duration_ms,
                            hit.matched_route.as_deref().unwrap_or("404-unmatched")
                        );
                    }
                    _ = tokio::signal::ctrl_c() => {
                        println!("\nStopping Kestrel Mock Server...");
                        handle.stop();
                        break;
                    }
                }
            }
        }

        Commands::Proxy { port, target } => {
            let handle = LocalProxyServer::start(ProxyConfig {
                host: "127.0.0.1".into(),
                port,
                target_base_url: target.clone(),
            })
            .await?;
            let mut rx = handle.subscribe_captures();
            println!(
                "{} Kestrel HTTP Proxy Interceptor listening on {} ({}). Press Ctrl+C to stop.",
                "✓".green().bold(),
                handle.proxy_url().cyan().bold(),
                target
                    .as_deref()
                    .map(|t| format!("reverse -> {t}"))
                    .unwrap_or_else(|| "forward HTTP_PROXY".into())
            );
            loop {
                tokio::select! {
                    Ok(cap) = rx.recv() => {
                        println!(
                            "{} {} {} -> {} ({}ms, {}B)",
                            cap.timestamp.format("%H:%M:%S").to_string().dimmed(),
                            cap.method.bold(),
                            cap.url.cyan(),
                            cap.status,
                            cap.duration_ms,
                            cap.response_size_bytes
                        );
                    }
                    _ = tokio::signal::ctrl_c() => {
                        println!("\nStopping Kestrel Proxy...");
                        handle.stop();
                        break;
                    }
                }
            }
        }

        Commands::OauthPkce {
            auth_url,
            token_url,
            client_id,
            client_secret,
            scope,
            port,
        } => {
            let manager = OAuth2PkceManager::new();
            let start = manager
                .start_flow(OAuth2PkceConfig {
                    auth_url,
                    token_url,
                    client_id,
                    client_secret,
                    scope,
                    audience: None,
                    callback_port: port,
                    timeout_secs: 180,
                })
                .await?;
            println!(
                "🔐 Open this URL in your browser to authorize (callback: {}):\n\n  {}\n",
                start.redirect_uri.dimmed(),
                start.authorization_url.cyan().bold()
            );
            println!("Waiting for OAuth 2.0 PKCE callback...");
            let token = manager.wait_for_token(&start.session_id).await?;
            println!("{}", serde_json::to_string_pretty(&token)?);
        }

        Commands::Import {
            format,
            input,
            workspace,
            collection,
        } => {
            let repo = FsWorkspaceRepository::new(&workspace);
            match format {
                ImportFormat::Postman => {
                    let raw = std::fs::read_to_string(&input)?;
                    let col = import_postman_collection(&raw)?;
                    let count = col.requests.len();
                    repo.save_collection(&col).await?;
                    println!(
                        "{} Imported Postman collection '{}' ({count} requests)",
                        "✓".green().bold(),
                        col.name
                    );
                }
                ImportFormat::PostmanEnv => {
                    let raw = std::fs::read_to_string(&input)?;
                    let env = import_postman_environment(&raw)?;
                    repo.save_environment(&env).await?;
                    println!(
                        "{} Imported Postman environment '{}'",
                        "✓".green().bold(),
                        env.name
                    );
                }
                ImportFormat::Openapi => {
                    let raw = std::fs::read_to_string(&input)?;
                    let col = import_openapi(&raw)?;
                    let count = col.requests.len();
                    repo.save_collection(&col).await?;
                    println!(
                        "{} Imported OpenAPI spec '{}' ({count} endpoints)",
                        "✓".green().bold(),
                        col.name
                    );
                }
                ImportFormat::Curl => {
                    let raw = if Path::new(&input).exists() {
                        std::fs::read_to_string(&input)?
                    } else {
                        input
                    };
                    let req = parse_curl(&raw)?;
                    let saved_path = repo.save_request(&collection, &req).await?;
                    println!(
                        "{} Imported cURL request '{}' -> {}",
                        "✓".green().bold(),
                        req.name,
                        saved_path
                    );
                }
            }
        }

        Commands::Export {
            collection,
            workspace,
            output,
        } => {
            let repo = FsWorkspaceRepository::new(&workspace);
            let ws = repo.load_workspace().await?;
            let col = ws
                .collections
                .iter()
                .find(|c| {
                    c.slug.eq_ignore_ascii_case(&collection)
                        || c.name.eq_ignore_ascii_case(&collection)
                })
                .with_context(|| format!("collection '{collection}' not found"))?;
            let json = export_postman_collection(col)?;
            std::fs::write(&output, json)?;
            println!(
                "{} Exported '{}' to {}",
                "✓".green().bold(),
                col.name,
                output.display()
            );
        }

        Commands::Grpc { action } => match action {
            GrpcSubcommand::Inspect { proto, imports } => {
                let services = inspect_proto_file(&proto, &imports)?;
                println!("{}", serde_json::to_string_pretty(&services)?);
            }
            GrpcSubcommand::Reflect {
                endpoint,
                timeout_ms,
            } => {
                let services = reflect_services(&endpoint, &[], timeout_ms).await?;
                println!("{}", serde_json::to_string_pretty(&services)?);
            }
            GrpcSubcommand::Call {
                proto,
                endpoint,
                service,
                method,
                data,
                stream_messages,
                imports,
            } => {
                let client = DynamicGrpcClient::new();
                let resp = client
                    .invoke(&GrpcRequestSpec {
                        endpoint,
                        service,
                        method,
                        proto_file: proto.map(|p| p.to_string_lossy().to_string()),
                        import_paths: imports,
                        payload_json: data,
                        stream_messages,
                        ..Default::default()
                    })
                    .await?;
                println!(
                    "gRPC {:?} {} ({}) — {}ms ({} msg)",
                    resp.call_kind,
                    resp.status_name.bold(),
                    resp.status_code,
                    resp.duration_ms,
                    resp.messages.len()
                );
                if !resp.status_message.is_empty() {
                    println!("Message: {}", resp.status_message);
                }
                println!("{}", resp.payload_json);
            }
        },

        Commands::Ws { url, message } => {
            let hub = WebSocketHub::new();
            let mut rx = hub.subscribe();
            let sid = hub
                .connect(&WsRequestSpec {
                    url: url.clone(),
                    initial_message: message,
                    ..Default::default()
                })
                .await?;
            println!("Connected WebSocket session {sid} to {url}. Press Ctrl+C to exit.");
            loop {
                tokio::select! {
                    Ok(ev) = rx.recv() => {
                        if ev.session_id == sid {
                            println!("[{:?}] ({}) {}", ev.direction, ev.kind, ev.payload);
                        }
                    }
                    _ = tokio::signal::ctrl_c() => {
                        let _ = hub.disconnect(&sid).await;
                        break;
                    }
                }
            }
        }

        Commands::Sse { url, last_event_id } => {
            let hub = SseHub::new();
            let mut rx = hub.subscribe();
            let sid = hub
                .connect(&SseRequestSpec {
                    url: url.clone(),
                    last_event_id,
                    ..Default::default()
                })
                .await?;
            println!("Subscribed to SSE stream {url} (session {sid}). Press Ctrl+C to exit.");
            loop {
                tokio::select! {
                    Ok(ev) = rx.recv() => {
                        if ev.session_id == sid {
                            println!("event: {} | id: {:?}\n{}", ev.event.cyan(), ev.id, ev.data);
                        }
                    }
                    _ = tokio::signal::ctrl_c() => {
                        let _ = hub.disconnect(&sid).await;
                        break;
                    }
                }
            }
        }

        Commands::Vault { action } => match action {
            VaultSubcommand::Set {
                key,
                value,
                workspace,
                password,
            } => {
                let mut vault = EncryptedFileVault::new(&workspace);
                vault.unlock(&password)?;
                vault.set_secret(&key, &value)?;
                println!("{} Stored encrypted secret '{}'", "✓".green().bold(), key);
            }
            VaultSubcommand::List {
                workspace,
                password,
            } => {
                let mut vault = EncryptedFileVault::new(&workspace);
                vault.unlock(&password)?;
                let keys = vault.list_keys()?;
                if keys.is_empty() {
                    println!("Vault is empty.");
                } else {
                    for k in keys {
                        println!("  • {k}");
                    }
                }
            }
            VaultSubcommand::Delete {
                key,
                workspace,
                password,
            } => {
                let mut vault = EncryptedFileVault::new(&workspace);
                vault.unlock(&password)?;
                vault.delete_secret(&key)?;
                println!("{} Deleted secret '{}'", "✓".green().bold(), key);
            }
        },

        Commands::Diff { left, right } => {
            let a = std::fs::read_to_string(&left)?;
            let b = std::fs::read_to_string(&right)?;
            let report = diff_payloads(&a, &b);
            if report.identical {
                println!("{} Payloads are identical.", "✓".green().bold());
            } else if report.is_json {
                for ch in &report.json_changes {
                    println!(
                        "{:?} {} : {:?} -> {:?}",
                        ch.kind,
                        ch.path.cyan(),
                        ch.left,
                        ch.right
                    );
                }
                bail!("Found {} structural JSON differences", report.json_changes.len());
            } else {
                for line in &report.text_lines {
                    match line.tag.as_str() {
                        "added" => println!("{}", format!("+ {}", line.content).green()),
                        "removed" => println!("{}", format!("- {}", line.content).red()),
                        _ => println!("  {}", line.content),
                    }
                }
                bail!("Payloads differ");
            }
        }
    }

    Ok(())
}

fn parse_header_args(headers: &[String]) -> Vec<KeyValue> {
    headers
        .iter()
        .filter_map(|raw| {
            let (k, v) = raw.split_once(':')?;
            Some(KeyValue::new(k.trim(), v.trim()))
        })
        .collect()
}
