# Kestrel — Local-First, Git-Friendly API Studio in Rust

**Kestrel** is a high-performance, local-first replacement for Postman built in Rust (Core + CLI + Tauri v2 Desktop Studio).

## Why Kestrel over Postman?

| Feature | Postman | Kestrel |
| :--- | :--- | :--- |
| **Footprint** | Electron (~500 MB–1.5 GB RAM) | Native Rust + Tauri v2 (~30–60 MB RAM) |
| **Storage & Sync** | Cloud lock-in, mandatory account, monolithic JSON | **100% Local-first `.toml` files** per request — clean `git diff` and PR reviews |
| **Secrets** | Synced to cloud / risky exports | **Local encrypted `.kestrel.vault`** (`AES-256-GCM` + `Argon2id`) automatically gitignored & redacted |
| **Assertions & Scripts** | JS scripts required even for simple checks | **Zero-code declarative assertions** (Status, Latency, JSONPath, JSON Schema, Regex) **+ embedded pure-Rust ES2023 `pm.*` engine (Boa)** with anti-infinite-loop limits |
| **gRPC** | Heavy setup | **gRPC Server Reflection (`v1` & `v1alpha`)** + pure-Rust `.proto` (`protox`, **zero `protoc`**) + **Unary, Server, Client & Bidi Streaming** |
| **Auth & Proxy** | Limited proxy / cloud OAuth | **OAuth 2.0 Authorization Code + PKCE (`S256`)** with anti-CSRF loopback callback + **HTTP Proxy Interceptor** (Forward & Reverse proxy with 1-click collection save) |
| **Editor & UX** | Heavy Electron tabs | **CodeMirror 6** with `{{variable}}` + `pm.*` autocomplete, live JSON lint, **Multi-Tabs**, and **`⌘K` Command Palette** |
| **Load Testing** | Paid / plan-limited | **Built-in multi-threaded Rust load generator** with HDR Histogram percentiles (`p50/p90/p95/p99`) |
| **Mock Server** | Cloud quota-limited | **Instant local Axum Mock Server** with `{param}` templates, latency simulation, and live traffic inspector |
| **Response Diff** | Not built in | **Structural JSON semantic diff** + line-by-line diff |
| **CI/CD CLI** | Separate Newman / proprietary CLI | Single native `kestrel` binary with JSON & **JUnit XML** reports |

## Workspace Structure

```text
kestrel/
├── crates/
│   ├── kestrel-core/       # Pure domain models, interpolation, assertions, structural diff, hexagonal ports
│   ├── kestrel-storage/    # Git-friendly TOML workspace repo, AES-256-GCM vault, JSONL history
│   ├── kestrel-script/     # Sandboxed pure-Rust Boa ES2023 engine with Postman pm.* compatibility
│   ├── kestrel-http/       # HTTP/REST & GraphQL client (reqwest + rustls, cookies, OAuth2, multipart)
│   ├── kestrel-realtime/   # Bidirectional WebSocket hub + WHATWG SSE streaming client
│   ├── kestrel-grpc/       # Dynamic gRPC client via protox + prost-reflect + tonic (no protoc!)
│   ├── kestrel-import/     # Postman v2.1 import/export, OpenAPI 3.x YAML/JSON, cURL parser, 5-lang Codegen
│   ├── kestrel-runner/     # Request pipeline, Collection Runner (CSV/JSON/JUnit), Load Tester, Mock Server
│   └── kestrel-cli/        # Native `kestrel` CLI binary
├── apps/
│   └── desktop/            # Tauri v2 + React 19 + TypeScript + Tailwind CSS v4 Desktop Studio
└── examples/
    └── demo-workspace/     # Ready-to-run Git-friendly demo workspace + mock config
```

## Quick Start

### 1. Run Tests Across the Entire Rust Workspace
```bash
cargo test --workspace
```

### 2. Try the Demo Workspace with the CLI
Terminal 1 — Start the local Mock Server:
```bash
cargo run -p kestrel-cli -- mock --config examples/demo-workspace/mocks/demo-mock.toml
```

Terminal 2 — Run the Collection with declarative assertions & Boa `pm.*` scripts:
```bash
cargo run -p kestrel-cli -- run demo-store --workspace examples/demo-workspace --env local
```

Run a Native Rust Load Test (20 concurrent VUs for 5 seconds):
```bash
cargo run -p kestrel-cli -- load http://127.0.0.1:4010/api/health -c 20 -d 5
```

Import a Postman v2.1 Collection or OpenAPI 3.x spec into Git-friendly `.toml` files:
```bash
cargo run -p kestrel-cli -- import postman ./my-collection.postman_collection.json --workspace examples/demo-workspace
cargo run -p kestrel-cli -- import openapi ./openapi.yaml --workspace examples/demo-workspace
```

### 3. Launch the Desktop Studio (Tauri v2 + React)
```bash
cd apps/desktop
npm install
npm run tauri -- dev
```

### 4. Run Automated Tests (Rust + Frontend)
```bash
# Rust unit & integration tests (HTTP/2 gRPC Reflection + Streaming, OAuth2 PKCE S256, Proxy, Mock Server, Load Test, Vault)
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings

# Desktop frontend Vitest suite
cd apps/desktop && npm test
```

## Download & Install (macOS, Windows, Linux)

Pre-built native installers and CLI binaries are published automatically on **GitHub Releases** via [release.yml](.github/workflows/release.yml):

| Platform | Desktop Installer | CLI Binary |
| :--- | :--- | :--- |
| **macOS (Apple Silicon M1–M4)** | `Kestrel_*_aarch64.dmg` | `kestrel-cli-macos-arm64.tar.gz` |
| **macOS (Intel)** | `Kestrel_*_x64.dmg` | `kestrel-cli-macos-x64.tar.gz` |
| **Windows (64-bit)** | `Kestrel_*_x64-setup.exe` / `.msi` | `kestrel-cli-windows-x64.zip` |
| **Linux (x64)** | `Kestrel_*_amd64.AppImage` / `.deb` / `.rpm` | `kestrel-cli-linux-x64.tar.gz` |

> **Unsigned community builds note**: If you download an unsigned build before code-signing certificates are configured:
> - **macOS**: right-click `Kestrel.app` → **Open**, or run `xattr -cr /Applications/Kestrel.app`.
> - **Windows**: click **More info → Run anyway** in SmartScreen.

## Publishing a New Release on GitHub

1. Push this repository to GitHub (branch `main`).
2. Bump the version in `Cargo.toml`, `apps/desktop/package.json`, and `apps/desktop/src-tauri/tauri.conf.json`.
3. Create and push a semver tag:
   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```
4. GitHub Actions automatically verifies all Rust & Vitest tests, compiles native installers for macOS (ARM64 + Intel), Windows (x64), and Linux (x64), builds the `kestrel` CLI binaries, computes `SHA256SUMS.txt`, and publishes everything on the GitHub **Releases** page.

