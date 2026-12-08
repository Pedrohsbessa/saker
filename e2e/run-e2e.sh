#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
E2E_DIR="$ROOT_DIR/e2e"
WORK_TMP="$(mktemp -d "${TMPDIR:-/tmp}/kestrel-e2e.XXXXXX")"
BG_PIDS=()
PASSED=0
FAILED=0

cleanup() {
  for pid in "${BG_PIDS[@]:-}"; do
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  done
  rm -rf "$WORK_TMP"
  if [[ "${KEEP_DOCKER:-0}" != "1" ]]; then
    docker compose -f "$E2E_DIR/docker-compose.yml" down -v --remove-orphans >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

pass() {
  PASSED=$((PASSED + 1))
  printf "\033[32m  [PASS]\033[0m %s\n" "$1"
}

fail() {
  FAILED=$((FAILED + 1))
  printf "\033[31m  [FAIL]\033[0m %s\n" "$1"
  exit 1
}

assert_contains() {
  local haystack="$1"
  local needle="$2"
  local label="$3"
  if grep -Fq -- "$needle" <<<"$haystack"; then
    pass "$label"
  else
    printf "Expected to find: %s\nActual output:\n%s\n" "$needle" "$haystack" >&2
    fail "$label"
  fi
}

assert_not_contains() {
  local haystack="$1"
  local needle="$2"
  local label="$3"
  if ! grep -Fq -- "$needle" <<<"$haystack"; then
    pass "$label"
  else
    printf "Expected NOT to find: %s\nActual output:\n%s\n" "$needle" "$haystack" >&2
    fail "$label"
  fi
}

echo "==> Building Kestrel CLI (release)..."
cargo build --manifest-path "$ROOT_DIR/Cargo.toml" --release -p kestrel-cli --offline >/dev/null
KESTREL="$ROOT_DIR/target/release/kestrel"
[[ -x "$KESTREL" ]] || fail "kestrel binary missing at $KESTREL"

echo "==> Starting Dockerized E2E microservices (HTTP/GraphQL/WS/SSE/OAuth2 + gRPC Reflection)..."
docker compose -f "$E2E_DIR/docker-compose.yml" up -d --build --wait

API_URL="http://127.0.0.1:18080"
GRPC_URL="http://127.0.0.1:19090"

echo ""
echo "==> [1/17] Workspace Init & Git Protection"
WS="$WORK_TMP/ws-main"
"$KESTREL" init "$WS" --name "Docker E2E Workspace" >/dev/null
[[ -f "$WS/kestrel.toml" && -f "$WS/.gitignore" ]] || fail "workspace init files missing"
grep -Fq ".kestrel.vault" "$WS/.gitignore" || fail ".gitignore missing .kestrel.vault"
pass "Workspace initialized with Git-safe .gitignore"

echo "==> [2/17] Encrypted Local Vault (AES-256-GCM + Argon2id)"
VAULT_PASS="kestrel-e2e-master-pass"
"$KESTREL" vault set bearer_secret "kestrel-secret-token-2026" -w "$WS" --password "$VAULT_PASS" >/dev/null
"$KESTREL" vault set api_key_secret "kestrel-api-key-999" -w "$WS" --password "$VAULT_PASS" >/dev/null
"$KESTREL" vault set oauth_client_secret "svc-secret-123" -w "$WS" --password "$VAULT_PASS" >/dev/null
VAULT_KEYS=$("$KESTREL" vault list -w "$WS" --password "$VAULT_PASS")
assert_contains "$VAULT_KEYS" "bearer_secret" "Vault lists stored secret keys without plaintext"
assert_not_contains "$VAULT_KEYS" "kestrel-secret-token-2026" "Vault list never prints plaintext secret"
VAULT_DISK=$(cat "$WS/.kestrel.vault")
assert_not_contains "$VAULT_DISK" "kestrel-secret-token-2026" ".kestrel.vault on disk is encrypted"
if "$KESTREL" vault list -w "$WS" --password "wrong-password" >/dev/null 2>&1; then
  fail "Vault accepted wrong passphrase"
fi
pass "Vault rejects wrong passphrase"
if [[ "$(uname -s)" == "Darwin" ]]; then
  PERMS=$(stat -f "%Lp" "$WS/.kestrel.vault")
else
  PERMS=$(stat -c "%a" "$WS/.kestrel.vault")
fi
[[ "$PERMS" == "600" ]] || fail "Vault permissions expected 600, got $PERMS"
pass "Vault file permissions strictly 0600"

echo "==> [3/17] Ad-hoc HTTP Send & Auth Verification"
SEND_OK=$("$KESTREL" send GET "$API_URL/api/health?probe=cli" -H "X-Client: kestrel-e2e" --json)
assert_contains "$SEND_OK" '"status": 200' "Ad-hoc GET /api/health returns 200"
assert_contains "$SEND_OK" 'kestrel-e2e-api' "Ad-hoc GET reaches Docker container"
SEND_AUTH=$("$KESTREL" send GET "$API_URL/api/auth/bearer" --bearer "kestrel-secret-token-2026" --json)
assert_contains "$SEND_AUTH" '\"authenticated\":true' "Ad-hoc Bearer auth succeeds"
SEND_UNAUTH=$("$KESTREL" send GET "$API_URL/api/auth/bearer" --bearer "bad-token" --json)
assert_contains "$SEND_UNAUTH" '"status": 401' "Invalid Bearer token returns 401"

echo "==> [4/17] Nested Folders Collection Runner (Auth, CRUD, Boa JS Chaining, GraphQL, Cookies, Multipart & Binary)"
cat >"$WS/environments/docker.toml" <<'EOF'
version = 1
name = "docker"
color = "#10B981"

[[variables]]
key = "base_url"
value = "http://127.0.0.1:18080"
enabled = true
secret = false
EOF

UPLOAD_FILE="$WORK_TMP/sample-upload.bin"
printf "KESTREL-DOCKER-BINARY-PAYLOAD-2026\n" >"$UPLOAD_FILE"
if command -v shasum >/dev/null 2>&1; then
  EXPECTED_SHA=$(shasum -a 256 "$UPLOAD_FILE" | awk '{print $1}')
else
  EXPECTED_SHA=$(sha256sum "$UPLOAD_FILE" | awk '{print $1}')
fi

mkdir -p "$WS/collections/proj1/auth" "$WS/collections/proj1/crud" "$WS/collections/proj1/graphql" "$WS/collections/proj1/uploads"
cat >"$WS/collections/proj1/collection.toml" <<'EOF'
version = 1
id = "col-proj1"
name = "Project 1 Docker Suite"
slug = "proj1"

[auth]
type = "none"

[scripts]
EOF

cat >"$WS/collections/proj1/auth/01-bearer-vault.toml" <<'EOF'
version = 1
id = "p1-auth-1"
name = "Bearer from Encrypted Vault"
protocol = "http"
sort_order = 1

[http]
method = "GET"
url = "{{base_url}}/api/auth/bearer"
[http.auth]
type = "bearer"
token = "{{bearer_secret}}"
prefix = "Bearer"
[http.body]
type = "none"

[[assertions]]
name = "200 OK"
target = "status"
operator = "eq"
expected = 200

[[assertions]]
name = "Authenticated true"
target = "json_path"
path = "$.authenticated"
operator = "eq"
expected = true
EOF

cat >"$WS/collections/proj1/auth/02-basic.toml" <<'EOF'
version = 1
id = "p1-auth-2"
name = "HTTP Basic Auth"
protocol = "http"
sort_order = 2

[http]
method = "GET"
url = "{{base_url}}/api/auth/basic"
[http.auth]
type = "basic"
username = "admin"
password = "kestrel-pass"
[http.body]
type = "none"

[[assertions]]
target = "status"
operator = "eq"
expected = 200
[[assertions]]
target = "json_path"
path = "$.user"
operator = "eq"
expected = "admin"
EOF

cat >"$WS/collections/proj1/auth/03-apikey-header.toml" <<'EOF'
version = 1
id = "p1-auth-3"
name = "API Key Header"
protocol = "http"
sort_order = 3

[http]
method = "GET"
url = "{{base_url}}/api/auth/apikey"
[http.auth]
type = "api_key"
key = "X-API-Key"
value = "{{api_key_secret}}"
location = "header"
[http.body]
type = "none"

[[assertions]]
target = "status"
operator = "eq"
expected = 200
[[assertions]]
target = "json_path"
path = "$.location"
operator = "eq"
expected = "header"
EOF

cat >"$WS/collections/proj1/auth/04-apikey-query.toml" <<'EOF'
version = 1
id = "p1-auth-4"
name = "API Key Query"
protocol = "http"
sort_order = 4

[http]
method = "GET"
url = "{{base_url}}/api/auth/apikey"
[http.auth]
type = "api_key"
key = "api_key"
value = "{{api_key_secret}}"
location = "query"
[http.body]
type = "none"

[[assertions]]
target = "status"
operator = "eq"
expected = 200
[[assertions]]
target = "json_path"
path = "$.location"
operator = "eq"
expected = "query"
EOF

cat >"$WS/collections/proj1/auth/05-oauth2-cc.toml" <<'EOF'
version = 1
id = "p1-auth-5"
name = "OAuth2 Client Credentials"
protocol = "http"
sort_order = 5

[http]
method = "GET"
url = "{{base_url}}/api/auth/bearer"
[http.auth]
type = "o_auth2_client_credentials"
token_url = "{{base_url}}/oauth/token"
client_id = "kestrel-svc"
client_secret = "{{oauth_client_secret}}"
scope = "items:read"
[http.body]
type = "none"

[[assertions]]
target = "status"
operator = "eq"
expected = 200
[[assertions]]
target = "json_path"
path = "$.authenticated"
operator = "eq"
expected = true
EOF

cat >"$WS/collections/proj1/crud/01-create.toml" <<'EOF'
version = 1
id = "p1-crud-1"
name = "Create Item & Chain ID via Boa JS"
protocol = "http"
sort_order = 10

[http]
method = "POST"
url = "{{base_url}}/api/items"
[[http.headers]]
key = "X-Request-Id"
value = "{{$uuid}}"
enabled = true
[http.auth]
type = "none"
[http.body]
type = "json"
content = '{"name":"Docker Widget","price":499,"category":"e2e"}'

[[assertions]]
name = "Created 201"
target = "status"
operator = "eq"
expected = 201
[[assertions]]
name = "Fast response"
target = "response_time_ms"
operator = "lt"
expected = 1000
[[assertions]]
name = "Valid JSON Schema"
target = "json_schema"
operator = "valid_schema"
expected = '{"type":"object","required":["item","request_id"],"properties":{"item":{"type":"object","required":["id","name","price"]}}}'

[scripts]
pre_request = "pm.request.headers.add({ key: 'X-Pre-Script', value: 'boa-ok' });"
post_response = """
pm.test('Captures created item ID into env', function () {
  pm.response.to.have.status(201);
  const body = pm.response.json();
  pm.expect(body.item.name).to.equal('Docker Widget');
  pm.environment.set('created_id', body.item.id);
});
"""
EOF

cat >"$WS/collections/proj1/crud/02-get-chained.toml" <<'EOF'
version = 1
id = "p1-crud-2"
name = "Get Chained Item"
protocol = "http"
sort_order = 11

[http]
method = "GET"
url = "{{base_url}}/api/items/{{created_id}}"
[http.auth]
type = "none"
[http.body]
type = "none"

[[assertions]]
target = "status"
operator = "eq"
expected = 200
[[assertions]]
target = "json_path"
path = "$.item.price"
operator = "eq"
expected = 499
EOF

cat >"$WS/collections/proj1/crud/03-patch.toml" <<'EOF'
version = 1
id = "p1-crud-3"
name = "Patch Chained Item"
protocol = "http"
sort_order = 12

[http]
method = "PATCH"
url = "{{base_url}}/api/items/{{created_id}}"
[http.auth]
type = "none"
[http.body]
type = "json"
content = '{"price":777}'

[[assertions]]
target = "status"
operator = "eq"
expected = 200
[[assertions]]
target = "json_path"
path = "$.item.price"
operator = "eq"
expected = 777
EOF

cat >"$WS/collections/proj1/crud/04-delete.toml" <<'EOF'
version = 1
id = "p1-crud-4"
name = "Delete Chained Item"
protocol = "http"
sort_order = 13

[http]
method = "DELETE"
url = "{{base_url}}/api/items/{{created_id}}"
[http.auth]
type = "none"
[http.body]
type = "none"

[[assertions]]
target = "status"
operator = "eq"
expected = 200
[[assertions]]
target = "regex"
operator = "matches"
expected = '"deleted":true'
EOF

cat >"$WS/collections/proj1/crud/05-cookie-set.toml" <<'EOF'
version = 1
id = "p1-crud-5"
name = "Set Session Cookie"
protocol = "http"
sort_order = 14

[http]
method = "GET"
url = "{{base_url}}/api/cookies/set"
[http.auth]
type = "none"
[http.body]
type = "none"

[[assertions]]
target = "status"
operator = "eq"
expected = 200
EOF

cat >"$WS/collections/proj1/crud/06-cookie-verify.toml" <<'EOF'
version = 1
id = "p1-crud-6"
name = "Verify Persisted Cookie"
protocol = "http"
sort_order = 15

[http]
method = "GET"
url = "{{base_url}}/api/cookies/verify"
[http.auth]
type = "none"
[http.body]
type = "none"

[[assertions]]
target = "status"
operator = "eq"
expected = 200
[[assertions]]
target = "json_path"
path = "$.session"
operator = "eq"
expected = "sess_docker_42"
EOF

cat >"$WS/collections/proj1/graphql/01-query.toml" <<'EOF'
version = 1
id = "p1-gql-1"
name = "GraphQL GetItem Query"
protocol = "graphql"
sort_order = 20

[http]
method = "POST"
url = "{{base_url}}/graphql"
[http.auth]
type = "none"
[http.body]
type = "graph_ql"
query = "query GetItem($id: ID!) { item(id: $id) { id name price } }"
variables = '{"id":"item-1"}'
operation_name = "GetItem"

[[assertions]]
target = "status"
operator = "eq"
expected = 200
[[assertions]]
target = "json_path"
path = "$.data.item.name"
operator = "eq"
expected = "Starter Item"
EOF

cat >"$WS/collections/proj1/uploads/01-form.toml" <<'EOF'
version = 1
id = "p1-up-1"
name = "Form URL-Encoded"
protocol = "http"
sort_order = 30

[http]
method = "POST"
url = "{{base_url}}/api/echo/form"
[http.auth]
type = "none"
[http.body]
type = "form_url_encoded"
[[http.body.fields]]
key = "env"
value = "docker"
enabled = true
[[http.body.fields]]
key = "tool"
value = "kestrel"
enabled = true

[[assertions]]
target = "status"
operator = "eq"
expected = 200
[[assertions]]
target = "json_path"
path = "$.fields.tool"
operator = "eq"
expected = "kestrel"
EOF

cat >"$WS/collections/proj1/uploads/02-multipart.toml" <<EOF
version = 1
id = "p1-up-2"
name = "Multipart File Upload"
protocol = "http"
sort_order = 31

[http]
method = "POST"
url = "{{base_url}}/api/echo/multipart"
[http.auth]
type = "none"
[http.body]
type = "multipart"
[[http.body.fields]]
name = "tag"
value = "e2e-upload"
enabled = true
[[http.body.fields]]
name = "attachment"
value = ""
file_path = "$UPLOAD_FILE"
enabled = true

[[assertions]]
target = "status"
operator = "eq"
expected = 200
[[assertions]]
target = "json_path"
path = "$.files.attachment.sha256"
operator = "eq"
expected = "$EXPECTED_SHA"
EOF

cat >"$WS/collections/proj1/uploads/03-binary.toml" <<EOF
version = 1
id = "p1-up-3"
name = "Binary File Upload"
protocol = "http"
sort_order = 32

[http]
method = "POST"
url = "{{base_url}}/api/echo/binary"
[http.auth]
type = "none"
[http.body]
type = "binary"
file_path = "$UPLOAD_FILE"

[[assertions]]
target = "status"
operator = "eq"
expected = 200
[[assertions]]
target = "json_path"
path = "$.sha256"
operator = "eq"
expected = "$EXPECTED_SHA"
EOF

JUNIT_OUT="$WORK_TMP/junit-report.xml"
RUN_OUT=$("$KESTREL" run proj1 -w "$WS" -e docker --vault-password "$VAULT_PASS" --junit "$JUNIT_OUT" --json)
assert_contains "$RUN_OUT" '"passed": true' "15-request nested folder collection passed 100%"
assert_contains "$RUN_OUT" '"total_requests": 15' "All 15 nested-folder requests executed"
assert_contains "$RUN_OUT" '"failed_requests": 0' "Zero failed requests in collection run"
assert_not_contains "$RUN_OUT" "kestrel-secret-token-2026" "Vault secret redacted from runner JSON output"
JUNIT_CONTENT=$(cat "$JUNIT_OUT")
assert_contains "$JUNIT_CONTENT" 'tests="15" failures="0"' "JUnit XML report generated with 15 tests, 0 failures"
assert_not_contains "$JUNIT_CONTENT" "kestrel-secret-token-2026" "Vault secret never appears in JUnit XML"

echo "==> [5/17] Data-Driven CSV Runner"
mkdir -p "$WS/collections/csv-suite"
cat >"$WS/collections/csv-suite/01-create-csv.toml" <<'EOF'
version = 1
id = "csv-1"
name = "Create CSV Item"
protocol = "http"
sort_order = 1
[http]
method = "POST"
url = "{{base_url}}/api/items"
[http.auth]
type = "none"
[http.body]
type = "json"
content = '{"name":"{{item_name}}","price":{{item_price}},"category":"csv"}'
[[assertions]]
target = "status"
operator = "eq"
expected = 201
EOF
cat >"$WORK_TMP/rows.csv" <<'EOF'
item_name,item_price
Alpha,10
Beta,20
Gamma,30
EOF
CSV_OUT=$("$KESTREL" run csv-suite -w "$WS" -e docker --data "$WORK_TMP/rows.csv" --json)
assert_contains "$CSV_OUT" '"iterations": 3' "CSV data-driven runner executed 3 iterations"
assert_contains "$CSV_OUT" '"passed_requests": 3' "All 3 CSV iterations passed"

echo "==> [6/17] OpenAPI 3.0 Import directly from Docker Service"
curl -sS --noproxy '*' "$API_URL/openapi.json" >"$WORK_TMP/openapi.json"
"$KESTREL" import openapi "$WORK_TMP/openapi.json" -w "$WS" >/dev/null
OAPI_RUN=$("$KESTREL" run kestrel-docker-e2e-api -w "$WS" --json)
assert_contains "$OAPI_RUN" '"passed": true' "Imported OpenAPI 3.0 collection executed cleanly"

echo "==> [7/17] cURL Import & Execution"
"$KESTREL" import curl "curl -X POST '$API_URL/api/items' -H 'Content-Type: application/json' -d '{\"name\":\"From cURL\",\"price\":88}'" -w "$WS" --collection curl-imported >/dev/null
CURL_RUN=$("$KESTREL" run curl-imported -w "$WS" --json)
assert_contains "$CURL_RUN" '"passed": true' "Imported cURL request executed cleanly"

echo "==> [8/17] Postman v2.1 Export -> Re-Import Roundtrip"
"$KESTREL" export proj1 -w "$WS" -o "$WORK_TMP/proj1.postman.json" >/dev/null
WS2="$WORK_TMP/ws-roundtrip"
"$KESTREL" init "$WS2" --name "Roundtrip Workspace" >/dev/null
"$KESTREL" import postman "$WORK_TMP/proj1.postman.json" -w "$WS2" >/dev/null
COUNT_RT=$(find "$WS2/collections" -name "*.toml" ! -name "collection.toml" | wc -l | tr -d ' ')
[[ "$COUNT_RT" -eq 15 ]] || fail "Expected 15 roundtripped requests, got $COUNT_RT"
pass "Postman v2.1 export -> re-import preserved all 15 requests"

echo "==> [9/17] Live OAuth 2.0 Authorization Code + PKCE (S256) against Docker IdP"
PKCE_LOG="$WORK_TMP/pkce.log"
"$KESTREL" oauth-pkce \
  --auth-url "$API_URL/oauth/authorize" \
  --token-url "$API_URL/oauth/token" \
  --client-id "kestrel-desktop" \
  --scope "openid profile" \
  --port 18914 >"$PKCE_LOG" 2>&1 &
PKCE_PID=$!
BG_PIDS+=("$PKCE_PID")

AUTH_URL=""
for _ in $(seq 1 30); do
  if grep -q "http://127.0.0.1:18080/oauth/authorize" "$PKCE_LOG" 2>/dev/null; then
    AUTH_URL=$(perl -pe 's/\e\[[0-9;]*[a-zA-Z]//g' "$PKCE_LOG" | grep -Eo 'http://127\.0\.0\.1:18080/oauth/authorize[^[:space:]]+' | head -n 1)
    break
  fi
  sleep 0.1
done
[[ -n "$AUTH_URL" ]] || fail "PKCE did not emit authorization URL: $(cat "$PKCE_LOG")"
curl -sS -g -L --noproxy '*' "$AUTH_URL" >/dev/null
wait "$PKCE_PID"
PKCE_OUT=$(cat "$PKCE_LOG")
assert_contains "$PKCE_OUT" "oauth_access_pkce_s256_verified" "OAuth 2.0 PKCE S256 token exchange verified against Docker IdP"

echo "==> [10/17] Native Rust Load Tester (HDR Histogram) against Docker"
LOAD_OUT=$("$KESTREL" load "$API_URL/api/health" -c 12 -n 120 --json)
assert_contains "$LOAD_OUT" '"total_requests": 120' "Load tester dispatched 120 requests"
assert_contains "$LOAD_OUT" '"successful_requests": 120' "Load tester achieved 120/120 success"
assert_contains "$LOAD_OUT" '"failed_requests": 0' "Load tester achieved 0% errors"
assert_contains "$LOAD_OUT" '"p99_ms":' "HDR Histogram latency percentiles computed"

echo "==> [11/17] Live WebSocket against Docker RFC 6455 Server"
WS_LOG="$WORK_TMP/ws.log"
"$KESTREL" ws "ws://127.0.0.1:18080/ws" -m "hello-docker-ws" >"$WS_LOG" 2>&1 &
WS_PID=$!
sleep 0.8
kill "$WS_PID" 2>/dev/null || true
wait "$WS_PID" 2>/dev/null || true
WS_OUT=$(cat "$WS_LOG")
assert_contains "$WS_OUT" "welcome" "WebSocket received welcome frame from Docker"
assert_contains "$WS_OUT" "hello-docker-ws" "WebSocket received echoed frame from Docker"

echo "==> [12/17] Live Server-Sent Events (SSE) against Docker"
SSE_LOG="$WORK_TMP/sse.log"
"$KESTREL" sse "$API_URL/events" --last-event-id 1 >"$SSE_LOG" 2>&1 &
SSE_PID=$!
sleep 0.8
kill "$SSE_PID" 2>/dev/null || true
wait "$SSE_PID" 2>/dev/null || true
SSE_OUT=$(cat "$SSE_LOG")
assert_contains "$SSE_OUT" '"seq":2' "SSE honored Last-Event-ID=1 and streamed seq 2"
assert_contains "$SSE_OUT" '"seq":4' "SSE streamed all events from Docker"

echo "==> [13/17] Dynamic gRPC Server Reflection (Zero .proto) + All 4 Streaming Modes against Docker"
REFLECT_OUT=$("$KESTREL" grpc reflect --endpoint "$GRPC_URL")
assert_contains "$REFLECT_OUT" "kestrel.e2e.EchoService" "gRPC Reflection discovered EchoService on Docker"

GRPC_UNARY=$("$KESTREL" grpc call --endpoint "$GRPC_URL" --service kestrel.e2e.EchoService --method Echo -d '{"message":"hello-docker","count":7}')
assert_contains "$GRPC_UNARY" "docker-grpc-unary: hello-docker" "gRPC Unary via Reflection succeeded"

GRPC_SSTREAM=$("$KESTREL" grpc call --endpoint "$GRPC_URL" --service kestrel.e2e.EchoService --method ServerStream -d '{"message":"stream","count":3}')
assert_contains "$GRPC_SSTREAM" "stream #1" "gRPC Server Streaming received frame #1"
assert_contains "$GRPC_SSTREAM" "stream #3" "gRPC Server Streaming received frame #3"

GRPC_CSTREAM=$("$KESTREL" grpc call --endpoint "$GRPC_URL" --service kestrel.e2e.EchoService --method ClientStream --stream-msg '{"message":"a"}' --stream-msg '{"message":"b"}' --stream-msg '{"message":"c"}')
assert_contains "$GRPC_CSTREAM" "aggregated: a,b,c" "gRPC Client Streaming aggregated 3 frames"

GRPC_BIDI=$("$KESTREL" grpc call --endpoint "$GRPC_URL" --service kestrel.e2e.EchoService --method BidiStream --stream-msg '{"message":"first"}' --stream-msg '{"message":"second"}')
assert_contains "$GRPC_BIDI" "bidi-echo: first" "gRPC Bidirectional Streaming echoed frame 1"
assert_contains "$GRPC_BIDI" "bidi-echo: second" "gRPC Bidirectional Streaming echoed frame 2"

echo "==> [14/17] Local .proto Compilation (Zero protoc) against Docker gRPC"
INSPECT_OUT=$("$KESTREL" grpc inspect "$E2E_DIR/proto/echo.proto")
assert_contains "$INSPECT_OUT" "kestrel.e2e.EchoService" "protox compiled local echo.proto without protoc"
GRPC_PROTO=$("$KESTREL" grpc call --proto "$E2E_DIR/proto/echo.proto" --endpoint "$GRPC_URL" --service kestrel.e2e.EchoService --method Echo -d '{"message":"via-proto","count":2}')
assert_contains "$GRPC_PROTO" "docker-grpc-unary: via-proto" "gRPC call using local .proto succeeded"

echo "==> [15/17] Local Axum Mock Server + SSTI Security Verification"
cat >"$WORK_TMP/mock.toml" <<'EOF'
host = "127.0.0.1"
port = 14019
cors = true

[[routes]]
id = "r1"
name = "Dynamic User"
method = "GET"
path = "/api/users/{id}"
status = 200
body = '{"userId":"{{param.id}}","trace":"{{$uuid}}"}'
delay_ms = 0
enabled = true
EOF
"$KESTREL" mock --config "$WORK_TMP/mock.toml" >"$WORK_TMP/mock.log" 2>&1 &
MOCK_PID=$!
BG_PIDS+=("$MOCK_PID")
for _ in $(seq 1 30); do
  if curl -sS --noproxy '*' "http://127.0.0.1:14019/api/users/42" >/dev/null 2>&1; then break; fi
  sleep 0.1
done
MOCK_OK=$(curl -sS --noproxy '*' "http://127.0.0.1:14019/api/users/42")
assert_contains "$MOCK_OK" '"userId":"42"' "Mock Server interpolated {id} param"
MOCK_SSTI=$(curl -sS --noproxy '*' "http://127.0.0.1:14019/api/users/%7B%7B%24env%3APATH%7D%7D")
assert_not_contains "$MOCK_SSTI" "/usr/bin" "Mock Server blocked SSTI \$env:PATH expansion"
kill "$MOCK_PID" 2>/dev/null || true
wait "$MOCK_PID" 2>/dev/null || true

echo "==> [16/17] Local HTTP Proxy Interceptor (Reverse + Forward + 508 Loop Guard)"
"$KESTREL" proxy -p 18881 --target "$API_URL" >"$WORK_TMP/rproxy.log" 2>&1 &
RPROXY_PID=$!
BG_PIDS+=("$RPROXY_PID")
"$KESTREL" proxy -p 18882 >"$WORK_TMP/fproxy.log" 2>&1 &
FPROXY_PID=$!
BG_PIDS+=("$FPROXY_PID")
for _ in $(seq 1 30); do
  if curl -sS --noproxy '*' "http://127.0.0.1:18881/api/health" >/dev/null 2>&1; then break; fi
  sleep 0.1
done
RPROXY_RESP=$(curl -sS --noproxy '*' "http://127.0.0.1:18881/api/health")
assert_contains "$RPROXY_RESP" "kestrel-e2e-api" "Reverse Proxy forwarded request to Docker API"
FPROXY_RESP=$(curl -sS --proxy "http://127.0.0.1:18882" "$API_URL/api/health")
assert_contains "$FPROXY_RESP" "kestrel-e2e-api" "Forward HTTP_PROXY forwarded request to Docker API"
LOOP_STATUS=$(curl -sS -o /dev/null -w "%{http_code}" --noproxy '*' "http://127.0.0.1:18882/self-loop")
[[ "$LOOP_STATUS" == "508" ]] || fail "Expected 508 Loop Detected on proxy self-loop, got $LOOP_STATUS"
pass "Forward Proxy blocked infinite self-loop with HTTP 508"

echo "==> [17/17] Structural JSON Diff on Live Docker Responses"
curl -sS --noproxy '*' "$API_URL/api/items/item-1" >"$WORK_TMP/left.json"
curl -sS --noproxy '*' -X PATCH -H "Content-Type: application/json" -d '{"price":123}' "$API_URL/api/items/item-1" >"$WORK_TMP/right.json"
DIFF_EXIT=0
DIFF_OUT=$("$KESTREL" diff "$WORK_TMP/left.json" "$WORK_TMP/right.json" 2>&1) || DIFF_EXIT=$?
[[ "$DIFF_EXIT" -ne 0 ]] || fail "Expected non-zero exit code when JSON responses differ"
assert_contains "$DIFF_OUT" "price" "Structural JSON diff detected changed price field"
IDENT_OUT=$("$KESTREL" diff "$WORK_TMP/left.json" "$WORK_TMP/left.json")
assert_contains "$IDENT_OUT" "identical" "Structural JSON diff reports identical responses with exit 0"

echo ""
printf "\033[32m========================================================\033[0m\n"
printf "\033[32m ALL DOCKER E2E CHECKS PASSED (%d assertions, 0 failed) \033[0m\n" "$PASSED"
printf "\033[32m========================================================\033[0m\n"
