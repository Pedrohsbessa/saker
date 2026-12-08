<div align="center">
  <img src="apps/desktop/src/assets/kestrel-mark.png" alt="Kestrel Logo" width="88" height="88" />
  <h1>Kestrel</h1>
  <p><strong>Local-First, Git-Friendly API Studio & CLI in Rust (modern replacement for Postman & Insomnia)</strong></p>
  <p>
    HTTP/REST · GraphQL · WebSocket · SSE · Dynamic gRPC · OAuth 2.0 PKCE · <code>pm.*</code> Scripts · Mock Server · Proxy Interceptor · Load Testing · AES-256-GCM Vault
  </p>
  <p>
    <strong>English</strong> · <a href="README.pt-BR.md">Português (BR)</a>
  </p>
  <br />
  <img src="docs/kestrel-banner-en.png" alt="Kestrel — Local-First API Studio in Rust" width="100%" />
</div>

---

## Table of Contents

1. [Why Kestrel over Postman & Insomnia?](#why-kestrel-over-postman--insomnia)
2. [Download & Install (macOS, Windows, Linux)](#download--install-macos-windows-linux)
3. [Desktop Studio Guide (`Kestrel.app`)](#desktop-studio-guide-kestrelapp)
   - [Git-Friendly Workspaces](#1-git-friendly-workspaces)
   - [Groups (Collections) & Nested Folders](#2-groups-collections--nested-folders)
   - [HTTP/REST & GraphQL Requests](#3-httprest--graphql-requests)
   - [Environments, Variables & Encrypted Local Vault](#4-environments-variables--encrypted-local-vault)
   - [Declarative Assertions & JavaScript (`pm.*`) Scripts](#5-declarative-assertions--javascript-pm-scripts)
   - [WebSocket & Server-Sent Events (SSE)](#6-websocket--server-sent-events-sse)
   - [Dynamic gRPC (Zero `protoc`)](#7-dynamic-grpc-zero-protoc)
   - [Local Mock Server & HTTP Proxy Interceptor](#8-local-mock-server--http-proxy-interceptor)
   - [Collection Runner, Load Testing & Structural Diff](#9-collection-runner-load-testing--structural-diff)
   - [Import, Export & Code Generation](#10-import-export--code-generation)
   - [Keyboard Shortcuts](#11-keyboard-shortcuts)
4. [CLI Reference (`kestrel`)](#cli-reference-kestrel)
5. [CI/CD Integration (GitHub Actions + JUnit XML)](#cicd-integration-github-actions--junit-xml)
6. [Git-Friendly Workspace Layout](#git-friendly-workspace-layout)
7. [Local Development, Tests & Docker E2E Lab](#local-development-tests--docker-e2e-lab)
8. [Rust Crate Architecture](#rust-crate-architecture)
9. [Publishing New Releases](#publishing-new-releases)

---

## Why Kestrel over Postman & Insomnia?

| Feature | Postman / Insomnia | Kestrel |
| :--- | :--- | :--- |
| **Memory Footprint** | Electron (~500 MB – 1.5 GB RAM) | **Native Rust + Tauri v2 (~30–60 MB RAM)** |
| **Storage & Git** | Mandatory account, cloud sync, monolithic JSON | **100% local-first**: 1 readable `.toml` file per request — clean `git diff` & PR reviews |
| **Secrets** | Cloud-synced / risky workspace exports | **Encrypted `.kestrel.vault`** (`AES-256-GCM` + `Argon2id`, `0600` perms, auto-gitignored & redacted) |
| **Tests & Scripts** | JS scripts required even for basic checks | **Zero-code declarative assertions** (Status, Latency, JSONPath, JSON Schema, Regex) **+ pure-Rust Boa ES2023 engine** compatible with `pm.*` |
| **gRPC** | Heavy setup / external tooling | **gRPC Server Reflection (`v1` & `v1alpha`)** + pure-Rust `.proto` (`protox`, **zero `protoc`**) + **Unary, Server, Client & Bidi Streaming** |
| **OAuth 2.0 & Proxy** | Limited proxy / cloud-coupled auth | **OAuth 2.0 Authorization Code + PKCE (`S256`)** with anti-CSRF loopback callback + **HTTP Proxy Interceptor** (Reverse & Forward with 1-click capture) |
| **Editor & UX** | Heavy Electron tabs | **CodeMirror 6** with `{{variable}}` + `pm.*` autocomplete, live JSON lint, **Multi-Tabs**, and **Command Palette (`⌘K`)** |
| **Load Testing** | Paid / plan-limited | **Built-in multi-threaded Rust load generator** with HDR Histogram percentiles (`p50`, `p90`, `p95`, `p99`) |
| **Mock Server** | Cloud call quotas | **Instant local Axum Mock Server** with `{param}` routes, simulated latency, and SSTI protection |
| **Response Diff** | Not built in | **Structural JSON semantic diff** + line-by-line diff |
| **CI/CD** | Separate Newman / proprietary CLI | Single native `kestrel` binary with JSON & **JUnit XML** reports |

---

## Download & Install (macOS, Windows, Linux)

Pre-built native Desktop installers and standalone CLI binaries for **macOS, Windows, and Linux** are published on [**GitHub Releases**](https://github.com/Pedrohsbessa/kestrel/releases) (built via [release.yml](.github/workflows/release.yml)).

You only need to download **one installer** for your OS:

| Operating System | Desktop Installer | CLI Binary (`kestrel`) |
| :--- | :--- | :--- |
| **macOS (Apple Silicon M1–M4)** | `Kestrel_<ver>_aarch64.dmg` | `kestrel-cli-macos-arm64.tar.gz` |
| **macOS (Intel x64)** | `Kestrel_<ver>_x64.dmg` | `kestrel-cli-macos-x64.tar.gz` |
| **Windows (64-bit)** | `Kestrel_<ver>_x64-setup.exe` (NSIS) or `Kestrel_<ver>_x64_en-US.msi` | `kestrel-cli-windows-x64.zip` |
| **Linux (x64)** | `Kestrel_<ver>_amd64.AppImage`, `.deb` (Ubuntu/Debian), or `.rpm` (Fedora/RHEL) | `kestrel-cli-linux-x64.tar.gz` |

### Optional: Verify Integrity (`SHA256SUMS.txt`)

```bash
# macOS / Linux
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
```

### Installing the CLI on `PATH`

```bash
# macOS / Linux (Apple Silicon example)
tar -xzf kestrel-cli-macos-arm64.tar.gz
sudo mv kestrel /usr/local/bin/kestrel
kestrel --version
```

### Unsigned Community Builds Note

Until commercial Apple Developer / Windows Authenticode signing certificates are configured:

- **macOS (Gatekeeper)**: drag `Kestrel.app` into `/Applications`, right-click → **Open**, or run once in Terminal:
  ```bash
  xattr -cr /Applications/Kestrel.app
  ```
- **Windows (SmartScreen)**: click **More info → Run anyway**.
- **Linux (`.AppImage`)**: mark executable with `chmod +x Kestrel_*.AppImage && ./Kestrel_*.AppImage`.

---

## Desktop Studio Guide (`Kestrel.app`)

### 1. Git-Friendly Workspaces

- On launch, Kestrel opens your local default workspace automatically.
- To open any Git repository or local folder, click **`<Workspace Name> · Open`** in the top-right header (or press **`⌘K` → `Open Workspace Folder`**) to pick a directory via the native OS dialog.
- Every collection, folder, environment, and request is stored as clean human-readable `.toml` files ready for `git diff` and code reviews.

### 2. Groups (Collections) & Nested Folders

Organize requests cleanly by project, microservice, or domain (e.g., `proj1`, `proj2`, `proj3`):

- **Create Group (Collection)**: click **`+ New Group`** in the left sidebar.
- **Create Nested Folders**: hover any group or folder and click the **new folder** icon (e.g., `proj1/auth`, `proj1/crud`, `proj1/uploads`). Empty folders are preserved in Git via `.gitkeep`.
- **Create Request**: click **`+ New Request`** in the sidebar or the `+` button on any group/folder.
- **Drag-and-Drop**: drag any request into another folder or collection; Kestrel moves the `.toml` file on disk and keeps open tabs in sync.
- **Rename, Export, or Delete**: hover actions on any group, folder, or request (with confirmation dialogs for destructive actions).

### 3. HTTP/REST & GraphQL Requests

In the central **Studio** workbench:

1. Select the method/protocol (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`, or **GraphQL**).
2. Enter the URL with live syntax highlighting and autocomplete for `{{base_url}}/api/orders`.
3. Configure sub-tabs:
   - **Params**: toggleable query parameters.
   - **Headers**: custom request headers.
   - **Auth**: `None`, `Bearer Token`, `Basic Auth`, `API Key` (Header or Query), `OAuth 2.0 Client Credentials`, and `OAuth 2.0 Authorization Code + PKCE (S256)` with one-click browser login.
   - **Body**: `None`, `JSON` (CodeMirror 6 with live variable-aware JSON validation), `Raw`, `GraphQL` (query + JSON variables + operation name), `Form URL-Encoded`, `Multipart Form-Data` (text fields + file uploads), and `Binary` file uploads.
   - **Assertions / Scripts**: declarative checks + `Pre-request` and `Post-response` JavaScript scripts.
   - **Settings**: timeout (ms), redirect behavior, TLS verification, and cookie jar persistence.
4. Click **Send** (or press **`⌘Enter` / `Ctrl+Enter`**) to inspect status, latency (total + TTFB), payload size, formatted response body, headers, cookies, checks, console logs, and structural diff against the previous response.

### 4. Environments, Variables & Encrypted Local Vault

#### Environments (`environments/*.toml`)
- Switch active environments from the **`Env: ...`** selector in the header.
- Click the **sliders icon** next to it (or `⌘K → Manage Environments & Variables`) to create, rename, edit, or delete environments (`local`, `staging`, `prod`).
- Variables marked as **Secret** are never written in plaintext to `.toml` files committed to Git.

#### Variable Syntax & Precedence

Use `{{name}}` in URLs, headers, query params, auth, and bodies. Precedence from highest to lowest:

1. **Data File** (current CSV/JSON row during Collection Runner execution)
2. **Runtime / Script** (`pm.environment.set(...)`)
3. **Active Environment** (`environments/<env>.toml`)
4. **Workspace Globals** (`kestrel.toml`)

Built-in dynamic helpers:

| Expression | Description |
| :--- | :--- |
| `{{$vault:API_TOKEN}}` | Reads a decrypted secret from local `.kestrel.vault` |
| `{{$env:GITHUB_TOKEN}}` | Reads an OS environment variable |
| `{{$uuid}}` | Generates a random UUID v4 |
| `{{$timestamp}}` | Current Unix timestamp in seconds |
| `{{$isoTimestamp}}` | Current UTC ISO-8601 timestamp |
| `{{$randomInt}}` | Random integer for test payloads |

#### Encrypted Local Vault (`.kestrel.vault`)
- Click **`Vault`** in the top header to initialize or unlock your passphrase-protected local vault.
- Uses **`AES-256-GCM`** encryption with **`Argon2id`** key derivation, atomic writes with strict `0600` permissions, and automatic `.gitignore` protection.
- Values loaded from the Vault are **automatically redacted** from outputs, logs, JSON summaries, and JUnit XML reports.

### 5. Declarative Assertions & JavaScript (`pm.*`) Scripts

#### Zero-Code Declarative Assertions
Validate responses visually without writing scripts:
- `status` (`eq`, `neq`, `lt`, `lte`, `gt`, `gte`)
- `response_time_ms` / latency SLAs
- `header` (exists / eq / contains / regex)
- `json_path` (e.g., `$.data.user.id`, `$.items[0].price`)
- `body_contains` / `regex`
- `json_schema` (full JSON Schema validation)

#### Sandboxed Postman-Compatible `pm.*` Scripts (Pure-Rust Boa ES2023)
Runs inside a pure-Rust sandbox with anti-infinite-loop protection and automatic persistence of `pm.environment.set()`:

```javascript
// Post-response script
pm.test("Status is 201 Created", () => {
  pm.expect(pm.response.code).to.eql(201);
});

const data = pm.response.json();
pm.expect(data.orderId).to.be.a("string");

// Automatically persisted to active environment for chaining
pm.environment.set("order_id", data.orderId);
console.log("Created order:", data.orderId);
```

### 6. WebSocket & Server-Sent Events (SSE)

Switch to **Realtime** in the left navigation rail:
- **WebSocket (`ws://` / `wss://`)**: connect with custom headers, send text/JSON frames, and inspect bidirectional traffic live with timestamps.
- **SSE (`text/event-stream`)**: subscribe with optional `Last-Event-ID`, viewing `event`, `id`, and `data` frames in real time (with 1 MiB line-length safety caps).

### 7. Dynamic gRPC (Zero `protoc`)

Switch to **gRPC** in the left navigation rail:
- **Server Reflection (`v1` & `v1alpha`)**: enter an endpoint (e.g., `http://127.0.0.1:19090`) and click **Reflect** — Kestrel discovers services, methods, and generates sample JSON request payloads automatically with zero `.proto` files required.
- **Local `.proto` files**: pick a `.proto` file natively — compiled in pure Rust via `protox` (**no `protoc` installation required**).
- **All 4 streaming modes**: Unary, Server Streaming, Client Streaming, and Bidirectional Streaming.

### 8. Local Mock Server & HTTP Proxy Interceptor

- **Local Mock Server (Axum)**: define routes with dynamic path parameters (`/api/users/{id}`), status codes, headers, templates (`{{param.id}}`, `{{$uuid}}`), and simulated latency (`delay_ms`). Protected against SSTI (`{{$env:...}}` expansion is blocked).
- **HTTP Proxy Interceptor**:
  - **Reverse Proxy**: forwards `http://127.0.0.1:<port>` to a target base URL while recording traffic.
  - **Forward Proxy (`HTTP_PROXY`)**: point your app or shell (`HTTP_PROXY=http://127.0.0.1:8888`) at Kestrel to intercept requests automatically (guarded with `508 Loop Detected`).
  - Save any captured request into a collection with **1 click**.

### 9. Collection Runner, Load Testing & Structural Diff

- **Collection Runner**: run entire collections (including nested folders) with custom iterations, delays, `--bail` on first failure, and **CSV/JSON** data-driven testing.
- **Native Rust Load Tester**: launch multi-threaded Virtual Users (VUs) for a fixed duration or request count, reporting RPS, error rate, and **HDR Histogram latency percentiles (`min`, `p50`, `p90`, `p95`, `p99`, `max`)**.
- **Structural JSON Diff**: compare responses semantically against previous runs to spot added, removed, and changed JSON fields instantly.

### 10. Import, Export & Code Generation

- **Import** (`Import` button or `⌘K → Import`):
  - **Postman Collection v2.1** (`.json`) — preserves folders, variables, and `pm.*` scripts.
  - **Postman Environment** (`.json`).
  - **OpenAPI 3.x** (`.json` or `.yaml`) — synthesizes endpoints and sample bodies.
  - **cURL** — paste multi-line `curl` commands directly.
- **Export**: export any collection back to **Postman v2.1 JSON**.
- **Codegen**: generate injection-safe request snippets in **cURL**, **JavaScript (`fetch`)**, **Python (`requests`)**, **Rust (`reqwest`)**, and **Go (`net/http`)**.

### 11. Keyboard Shortcuts

| Shortcut (macOS / Win-Linux) | Action |
| :--- | :--- |
| `⌘K` / `Ctrl+K` | Open Command Palette (jump to requests, switch envs/modes, run actions) |
| `⌘Enter` / `Ctrl+Enter` | Send active request |
| `⌘S` / `Ctrl+S` | Save active request to `.toml` |
| `⌘T` / `Ctrl+T` | Open new request tab |
| `⌘W` / `Ctrl+W` | Close active tab (warns on unsaved changes) |
| `Esc` | Close active modal or Command Palette |

---

## CLI Reference (`kestrel`)

The standalone `kestrel` CLI uses the exact same Rust core as the Desktop Studio — built for terminal workflows and CI/CD pipelines.

### Workspace & Encrypted Vault

```bash
# Initialize a new Git-friendly workspace
kestrel init ./api-tests --name "Payments API"

# Store a secret in .kestrel.vault (AES-256-GCM + Argon2id)
kestrel vault set API_TOKEN "sk_live_..." -w ./api-tests --password "$KESTREL_VAULT_PASSWORD"

# List stored secret keys (never prints plaintext values)
kestrel vault list -w ./api-tests --password "$KESTREL_VAULT_PASSWORD"

# Delete a secret
kestrel vault delete API_TOKEN -w ./api-tests --password "$KESTREL_VAULT_PASSWORD"
```

### Ad-hoc Requests (`send`)

```bash
kestrel send GET https://api.example.com/health --json

kestrel send POST https://api.example.com/items \
  -H "Content-Type: application/json" \
  --bearer "my-token" \
  -d '{"name":"Kestrel","price":42}'
```

### Collection Runner, CSV Data-Driven & JUnit XML (`run`)

```bash
# Run collection with environment & Vault secrets
kestrel run proj1 -w ./api-tests -e staging --vault-password "$KESTREL_VAULT_PASSWORD"

# Data-driven CSV run + JUnit XML output + fail fast
kestrel run proj1 -w ./api-tests -e prod \
  --data ./fixtures/users.csv \
  --bail \
  --junit ./reports/kestrel-junit.xml \
  --json
```

### Native Rust Load Tester (`load`)

```bash
# 20 virtual users for 10 seconds with 2s ramp-up
kestrel load http://127.0.0.1:4010/api/health -c 20 -d 10 --ramp-up 2

# Fixed 500 JSON POST requests across 16 concurrent VUs
kestrel load http://127.0.0.1:4010/api/items -X POST -c 16 -n 500 \
  -H "Content-Type: application/json" \
  --body '{"name":"bench"}' --json
```

### Dynamic gRPC (`grpc`)

```bash
# Discover services remotely via Server Reflection (zero .proto!)
kestrel grpc reflect --endpoint http://127.0.0.1:19090

# Unary RPC via Server Reflection
kestrel grpc call --endpoint http://127.0.0.1:19090 \
  --service kestrel.e2e.EchoService --method Echo \
  -d '{"message":"hello","count":1}'

# Server / Client / Bidirectional Streaming
kestrel grpc call --endpoint http://127.0.0.1:19090 \
  --service kestrel.e2e.EchoService --method BidiStream \
  --stream-msg '{"message":"frame-1"}' \
  --stream-msg '{"message":"frame-2"}'

# Inspect and invoke using a local .proto file (no protoc needed)
kestrel grpc inspect ./e2e/proto/echo.proto
kestrel grpc call --proto ./e2e/proto/echo.proto --endpoint http://127.0.0.1:19090 \
  --service kestrel.e2e.EchoService --method Echo -d '{"message":"via-proto","count":2}'
```

### WebSocket, SSE, OAuth 2.0 PKCE, Mock, Proxy, Import/Export & Diff

```bash
# WebSocket
kestrel ws ws://127.0.0.1:18080/ws -m "hello-ws"

# Server-Sent Events (SSE)
kestrel sse http://127.0.0.1:18080/events --last-event-id 1

# OAuth 2.0 Authorization Code + PKCE (S256)
kestrel oauth-pkce \
  --auth-url https://auth.example.com/authorize \
  --token-url https://auth.example.com/token \
  --client-id "kestrel-desktop" \
  --scope "openid profile" \
  --port 8914

# Local Axum Mock Server
kestrel mock --config examples/demo-workspace/mocks/demo-mock.toml -p 4010

# HTTP Proxy Interceptor (Reverse or Forward)
kestrel proxy -p 8881 --target http://127.0.0.1:18080   # Reverse Proxy
kestrel proxy -p 8882                                   # Forward HTTP_PROXY

# Import & Export
kestrel import postman ./collection.postman_collection.json -w ./api-tests
kestrel import postman-env ./prod.postman_environment.json -w ./api-tests
kestrel import openapi ./openapi.yaml -w ./api-tests
kestrel import curl "curl -X POST https://api.example.com/ping -H 'Accept: application/json'" -w ./api-tests --collection imported
kestrel export proj1 -w ./api-tests -o ./proj1.postman_collection.json

# Structural JSON Diff (exits non-zero when payloads differ)
kestrel diff ./before.json ./after.json
```

---

## CI/CD Integration (GitHub Actions + JUnit XML)

```yaml
name: API Contract Tests
on: [push, pull_request]

jobs:
  api-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Download Kestrel CLI
        run: |
          curl -sSL https://github.com/Pedrohsbessa/kestrel/releases/latest/download/kestrel-cli-linux-x64.tar.gz \
            | tar -xz -C /usr/local/bin

      - name: Run API collection with JUnit report
        env:
          KESTREL_VAULT_PASSWORD: ${{ secrets.KESTREL_VAULT_PASSWORD }}
        run: |
          kestrel run core-api \
            --workspace ./api-workspace \
            --env staging \
            --junit ./kestrel-results.xml

      - name: Upload JUnit report
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: kestrel-junit
          path: kestrel-results.xml
```

---

## Git-Friendly Workspace Layout

```text
my-workspace/
├── .gitignore                 # Automatically ignores .kestrel.vault & local history
├── kestrel.toml               # Workspace manifest, global variables & active environment
├── environments/
│   ├── local.toml             # Local environment variables
│   └── staging.toml           # Staging variables (secrets are never written here)
├── collections/
│   ├── proj1/
│   │   ├── collection.toml    # Collection metadata
│   │   ├── auth/
│   │   │   └── 01-login.toml
│   │   └── crud/
│   │       ├── 01-create-item.toml
│   │       └── 02-get-item.toml
│   └── proj2/
│       └── 01-health.toml
├── mocks/
│   └── demo-mock.toml         # Local Mock Server routes
└── .kestrel.vault             # (Gitignored) AES-256-GCM + Argon2id encrypted vault (0600)
```

Example request `.toml`:

```toml
version = 1
id = "create-item"
name = "Create Item"
protocol = "http"
sort_order = 10

[http]
method = "POST"
url = "{{base_url}}/api/items"

[http.auth]
type = "bearer"
token = "{{$vault:API_TOKEN}}"

[http.body]
type = "json"
content = '{"name": "Kestrel", "price": 99}'

[[assertions]]
target = "status"
operator = "eq"
expected = 201

[[assertions]]
target = "json_path"
path = "$.name"
operator = "eq"
expected = "Kestrel"
```

---

## Local Development, Tests & Docker E2E Lab

### Prerequisites
- **Rust** (`stable` + `clippy`)
- **Node.js 22+** and **npm**
- **Docker** (optional, for the full E2E lab)
- **Linux**: `libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf libxdo-dev libssl-dev`

### Run Desktop Studio in Development Mode

```bash
cd apps/desktop
npm install
npm run tauri -- dev
```

### Build a Local Native Installer

```bash
cd apps/desktop
npx tauri build
```

### Run Unit, Integration & Frontend Test Suites

```bash
# 1. Rust: strict Clippy + unit & integration tests (25 tests)
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# 2. Frontend: Vitest + TypeScript + Vite build + npm audit (29 tests)
cd apps/desktop && npm test && npm run build && npm audit --audit-level=moderate
```

### Dockerized E2E Test Lab (17 Suites, 46 Assertions)

The [`e2e/`](e2e/) directory provides two hardened Alpine Docker services (`read_only`, `cap_drop: ALL`, `no-new-privileges`) exercising REST CRUD, GraphQL, Auth/OAuth2 PKCE `S256`, Cookies, Multipart/Binary `SHA-256`, SSE, RFC 6455 WebSocket, OpenAPI 3.0, and gRPC Server Reflection + all 4 streaming modes:

```bash
# Run the full automated E2E suite (starts containers, verifies 46 assertions, cleans up)
./e2e/run-e2e.sh

# Or spin up the containers manually to explore them from Kestrel Desktop:
#   HTTP/GraphQL/WS/SSE/OAuth2 -> http://127.0.0.1:18080
#   gRPC (Server Reflection)   -> http://127.0.0.1:19090
docker compose -f e2e/docker-compose.yml up -d
docker compose -f e2e/docker-compose.yml down -v
```

---

## Rust Crate Architecture

Every crate enforces `#![forbid(unsafe_code)]` with hexagonal separation (Domain → Application → Adapters):

```text
kestrel/
├── crates/
│   ├── kestrel-core/       # Pure domain models, interpolation, assertions, structural diff & ports
│   ├── kestrel-storage/    # Git-friendly TOML workspace repo, AES-256-GCM vault & JSONL history
│   ├── kestrel-script/     # Sandboxed pure-Rust Boa ES2023 engine with Postman pm.* compatibility
│   ├── kestrel-http/       # HTTP/REST & GraphQL client (reqwest + rustls, OAuth2 PKCE, multipart)
│   ├── kestrel-realtime/   # Bidirectional WebSocket hub + WHATWG SSE streaming client
│   ├── kestrel-grpc/       # Dynamic gRPC client via protox + prost-reflect + tonic (zero protoc!)
│   ├── kestrel-import/     # Postman v2.1 import/export, OpenAPI 3.x YAML/JSON, cURL & 5-lang Codegen
│   ├── kestrel-runner/     # Request pipeline, Collection Runner (CSV/JUnit), Load Tester, Mock & Proxy
│   └── kestrel-cli/        # Standalone native `kestrel` CLI binary
├── apps/
│   └── desktop/            # Tauri v2 + React 19 + TypeScript + Tailwind CSS v4 + CodeMirror 6
├── e2e/                    # Dockerized multi-protocol API + gRPC E2E test lab
└── examples/
    └── demo-workspace/     # Ready-to-run Git-friendly demo workspace + mock config
```

---

## Publishing New Releases

1. Bump the version in `Cargo.toml`, `apps/desktop/package.json`, and `apps/desktop/src-tauri/tauri.conf.json`.
2. Commit to `main`, tag, and push:
   ```bash
   git tag -a v0.2.0 -m "Kestrel v0.2.0"
   git push origin main
   git push origin v0.2.0
   ```
3. The [Release Installers](.github/workflows/release.yml) GitHub Actions workflow runs the quality gate, builds installers for macOS (ARM64/Intel), Windows (NSIS/MSI), and Linux (AppImage/DEB/RPM) plus CLI binaries, generates `SHA256SUMS.txt`, and publishes the GitHub Release.
