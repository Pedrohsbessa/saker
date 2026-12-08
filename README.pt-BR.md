<div align="center">
  <img src="apps/desktop/src/assets/kestrel-mark.png" alt="Kestrel Logo" width="88" height="88" />
  <h1>Kestrel</h1>
  <p><strong>Estúdio de APIs Local-First, Git-Friendly e Nativo em Rust (substituto moderno para o Postman e Insomnia)</strong></p>
  <p>
    HTTP/REST · GraphQL · WebSocket · SSE · gRPC Dinâmico · OAuth 2.0 PKCE · Scripts <code>pm.*</code> · Mock Server · Proxy Interceptor · Load Testing · Vault AES-256-GCM
  </p>
  <p>
    <a href="README.md">English</a> · <strong>Português (BR)</strong>
  </p>
  <br />
  <img src="docs/kestrel-linkedin-banner.png" alt="Kestrel — Estúdio de APIs Local-First em Rust" width="100%" />
</div>

---

## Sumário

1. [Por que Kestrel em vez do Postman?](#por-que-kestrel-em-vez-do-postman)
2. [Download e Instalação (macOS, Windows e Linux)](#download-e-instalação-macos-windows-e-linux)
3. [Guia do Desktop Studio (`Kestrel.app`)](#guia-do-desktop-studio-kestrelapp)
   - [Workspaces Git-Friendly](#1-workspaces-git-friendly)
   - [Grupos (Coleções) e Pastas Aninhadas](#2-grupos-coleções-e-pastas-aninhadas)
   - [Requisições HTTP/REST e GraphQL](#3-requisições-httprest-e-graphql)
   - [Ambientes, Variáveis e Cofre Criptografado (Vault)](#4-ambientes-variáveis-e-cofre-criptografado-vault)
   - [Asserções Declarativas e Scripts JavaScript (`pm.*`)](#5-asserções-declarativas-e-scripts-javascript-pm)
   - [WebSocket e Server-Sent Events (SSE)](#6-websocket-e-server-sent-events-sse)
   - [gRPC Dinâmico (Zero `protoc`)](#7-grpc-dinâmico-zero-protoc)
   - [Mock Server Local e HTTP Proxy Interceptor](#8-mock-server-local-e-http-proxy-interceptor)
   - [Collection Runner, Load Testing e Diff Estrutural](#9-collection-runner-load-testing-e-diff-estrutural)
   - [Importação, Exportação e Geração de Código](#10-importação-exportação-e-geração-de-código)
   - [Atalhos de Teclado](#11-atalhos-de-teclado)
4. [Guia Completo da CLI (`kestrel`)](#guia-completo-da-cli-kestrel)
5. [Integração com CI/CD (GitHub Actions + JUnit XML)](#integração-com-cicd-github-actions--junit-xml)
6. [Estrutura de Arquivos Git-Friendly](#estrutura-de-arquivos-git-friendly)
7. [Desenvolvimento Local, Testes e Laboratório Docker E2E](#desenvolvimento-local-testes-e-laboratório-docker-e2e)
8. [Arquitetura dos Crates Rust](#arquitetura-dos-crates-rust)
9. [Publicando Novas Versões (Releases)](#publicando-novas-versões-releases)

---

## Por que Kestrel em vez do Postman?

| Recurso | Postman | Kestrel |
| :--- | :--- | :--- |
| **Consumo de Memória** | Electron (~500 MB – 1,5 GB RAM) | **Rust nativo + Tauri v2 (~30–60 MB RAM)** |
| **Armazenamento e Git** | Conta obrigatória, nuvem e JSON monolítico | **100% local-first**: 1 arquivo `.toml` por requisição — `git diff` limpo e revisão em PR |
| **Segredos e Credenciais** | Sincronizados em nuvem / risco de vazamento | **Cofre local `.kestrel.vault`** (`AES-256-GCM` + `Argon2id`, permissão `0600`, `.gitignore` automático e redação em logs/JUnit) |
| **Testes e Scripts** | Exige JS até para checks simples | **Asserções declarativas zero-code** (Status, Latência, JSONPath, JSON Schema, Regex) **+ motor ES2023 puro em Rust (Boa)** compatível com `pm.*` |
| **gRPC** | Configuração pesada / depende de `protoc` | **gRPC Server Reflection (`v1` e `v1alpha`)** + compilação `.proto` nativa (`protox`, **sem `protoc`**) + **Unary, Server, Client e Bidi Streaming** |
| **OAuth 2.0 e Proxy** | Proxy limitado / OAuth acoplado à nuvem | **OAuth 2.0 Authorization Code + PKCE (`S256`)** com callback loopback anti-CSRF + **HTTP Proxy Interceptor** (Reverse & Forward com captura em 1 clique) |
| **Editor e Produtividade** | Abas pesadas em Electron | **CodeMirror 6** com autocomplete de `{{variáveis}}` e `pm.*`, lint JSON ao vivo, **Multi-Tabs** e **Command Palette (`⌘K`)** |
| **Teste de Carga** | Pago / limitado por plano | **Load Tester nativo multi-thread em Rust** com percentis HDR Histogram (`p50`, `p90`, `p95`, `p99`) |
| **Mock Server** | Cotas de chamadas em nuvem | **Servidor Axum local instantâneo** com rotas `{param}`, simulação de latência e proteção anti-SSTI |
| **Diff de Respostas** | Não integrado | **Diff estrutural semântico de JSON** + diff linha a linha |
| **CI/CD** | Newman / CLI separada | Binário único `kestrel` nativo com saída JSON e **relatórios JUnit XML** |

---

## Download e Instalação (macOS, Windows e Linux)

Os instaladores nativos do Desktop Studio e os binários da CLI são compilados automaticamente para **macOS, Windows e Linux** na página de [**GitHub Releases**](https://github.com/Pedrohsbessa/kestrel/releases) (via [release.yml](.github/workflows/release.yml)):

| Sistema Operacional | Instalador Desktop | Binário CLI (`kestrel`) |
| :--- | :--- | :--- |
| **macOS (Apple Silicon M1–M4)** | `Kestrel_<versão>_aarch64.dmg` | `kestrel-cli-macos-arm64.tar.gz` |
| **macOS (Intel x64)** | `Kestrel_<versão>_x64.dmg` | `kestrel-cli-macos-x64.tar.gz` |
| **Windows (64-bit)** | `Kestrel_<versão>_x64-setup.exe` (NSIS) ou `Kestrel_<versão>_x64_en-US.msi` | `kestrel-cli-windows-x64.zip` |
| **Linux (x64)** | `Kestrel_<versão>_amd64.AppImage`, `.deb` (Ubuntu/Debian) ou `.rpm` (Fedora/RHEL) | `kestrel-cli-linux-x64.tar.gz` |

### Verificando integridade dos arquivos (`SHA256SUMS.txt`)

```bash
# macOS / Linux
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
```

### Instalando a CLI no `PATH`

```bash
# macOS / Linux (exemplo Apple Silicon)
tar -xzf kestrel-cli-macos-arm64.tar.gz
sudo mv kestrel /usr/local/bin/kestrel
kestrel --version
```

### Aviso sobre builds comunitários (sem certificado pago)

Enquanto certificados comerciais Apple Developer / Windows Authenticode não estiverem configurados nos secrets do repositório:

- **macOS (Gatekeeper)**: arraste `Kestrel.app` para `/Applications`, clique com o botão direito → **Abrir**, ou execute uma vez no Terminal:
  ```bash
  xattr -cr /Applications/Kestrel.app
  ```
- **Windows (SmartScreen)**: clique em **Mais informações → Executar assim mesmo**.
- **Linux (`.AppImage`)**: torne o arquivo executável com `chmod +x Kestrel_*.AppImage && ./Kestrel_*.AppImage`.

---

## Guia do Desktop Studio (`Kestrel.app`)

### 1. Workspaces Git-Friendly

- Ao abrir o **Kestrel**, ele carrega automaticamente seu workspace padrão local (em `~/Documents/Kestrel Workspace` ou diretório de dados do usuário).
- Para abrir qualquer repositório Git ou pasta local de APIs, clique no botão **`<Nome do Workspace> · Open`** no canto superior direito (ou pressione **`⌘K` → `Open Workspace Folder`**) para escolher a pasta pelo **Finder / Explorer / File Picker** nativo do sistema.
- Tudo é salvo em arquivos `.toml` legíveis por humanos, prontos para `git add`, `git diff` e Pull Requests.

### 2. Grupos (Coleções) e Pastas Aninhadas

Organize suas requisições por projeto, serviço ou domínio (ex.: `proj1`, `proj2`, `proj3`):

- **Criar Grupo (Coleção)**: clique em **`+ New Group`** na barra lateral esquerda.
- **Criar Subpastas Aninhadas**: passe o mouse sobre qualquer grupo ou pasta e clique no ícone de **nova pasta** (ex.: `proj1/auth`, `proj1/crud`, `proj1/uploads`). Pastas vazias são preservadas no Git via `.gitkeep`.
- **Criar Requisição**: clique em **`+ New Request`** na barra lateral ou no botão `+` ao lado de qualquer grupo/pasta.
- **Mover por Drag-and-Drop**: arraste qualquer requisição para outra pasta ou grupo; o Kestrel move o arquivo `.toml` no disco preservando o histórico de abas.
- **Renomear, Exportar ou Excluir**: use os botões de ação no hover de cada grupo, pasta ou requisição (com confirmação para exclusões destrutivas).

### 3. Requisições HTTP/REST e GraphQL

No painel central **Studio**:

1. Escolha o protocolo/método (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS` ou modo **GraphQL**).
2. Digite a URL com suporte a destaque visual e autocomplete de variáveis `{{base_url}}/api/items`.
3. Configure as sub-abas da requisição:
   - **Params**: query parameters ativáveis/desativáveis com sincronização limpa.
   - **Headers**: cabeçalhos customizados.
   - **Auth**: `None`, `Bearer Token`, `Basic Auth`, `API Key` (Header ou Query), `OAuth 2.0 Client Credentials` e `OAuth 2.0 Authorization Code + PKCE (S256)` com botão para iniciar o fluxo no navegador padrão.
   - **Body**: `None`, `JSON` (CodeMirror 6 com lint ao vivo que entende `{{variáveis}}`), `Raw`, `GraphQL` (query + JSON variables + operation name), `Form URL-Encoded`, `Multipart Form-Data` (campos de texto + upload de arquivos) e `Binary` (upload de arquivo bruto).
   - **Tests**: asserções declarativas (zero-code) e scripts JavaScript (`Pre-request` e `Post-response`).
   - **Settings**: timeout em ms, redirecionamento, validação TLS e persistência de cookies.
4. Clique em **Send** (ou pressione **`⌘Enter` / `Ctrl+Enter`**) para visualizar status, latência, tamanho, corpo formatado, cabeçalhos, cookies, resultado das asserções, logs do script e diff contra a resposta anterior.

### 4. Ambientes, Variáveis e Cofre Criptografado (Vault)

#### Ambientes (`environments/*.toml`)
- Selecione o ambiente ativo no seletor **`Env: ...`** no topo da janela.
- Clique no ícone de **engrenagem/sliders** ao lado do seletor (ou `⌘K → Manage Environments & Variables`) para criar, renomear, editar ou excluir ambientes (`local`, `staging`, `prod`) e suas variáveis.
- Variáveis marcadas como **Secret** nunca são gravadas em texto puro nos arquivos `.toml` do Git.

#### Sintaxe e Precedência de Variáveis

Use `{{nome}}` em URLs, headers, query params, auth e body. A ordem de precedência (do mais forte ao mais fraco) é:

1. **Data File** (linha atual do CSV/JSON no Collection Runner)
2. **Runtime / Script** (`pm.environment.set(...)`)
3. **Environment ativo** (`environments/<env>.toml`)
4. **Globais do Workspace** (`kestrel.toml`)

Variáveis especiais built-in:

| Expressão | Descrição |
| :--- | :--- |
| `{{$vault:API_TOKEN}}` | Lê segredo descriptografado do `.kestrel.vault` local |
| `{{$env:GITHUB_TOKEN}}` | Lê variável de ambiente do sistema operacional |
| `{{$uuid}}` | Gera um UUID v4 aleatório |
| `{{$timestamp}}` | Unix timestamp atual em segundos |
| `{{$isoTimestamp}}` | Data/hora ISO-8601 UTC |
| `{{$randomInt}}` | Inteiro aleatório para dados de teste |

#### Local Encrypted Vault (`.kestrel.vault`)
- Clique em **`Vault`** no cabeçalho superior para desbloquear/criar o cofre local protegido por senha.
- Criptografia **`AES-256-GCM`** com derivação de chave **`Argon2id`**, gravação atômica com permissão estrita `0600` e entrada automática no `.gitignore`.
- Qualquer valor oriundo do Vault é **automaticamente mascarado** em respostas, logs, JSON e relatórios JUnit XML.

### 5. Asserções Declarativas e Scripts JavaScript (`pm.*`)

#### Asserções Zero-Code
Adicione validações visuais sem escrever código:
- `status` (`eq`, `neq`, `lt`, `lte`, `gt`, `gte`)
- `latency_ms` (SLA de resposta)
- `header` (existência/igualdade/contains/regex)
- `json_path` (ex.: `$.data.user.id`, `$.items[0].price`)
- `body_contains` / `regex`
- `json_schema` (validação completa contra JSON Schema)

#### Scripts JavaScript (`pm.*`) em Rust (Boa ES2023)
Compatível com a API do Postman, rodando em sandbox puro em Rust com limite contra loops infinitos:

```javascript
// Post-response script
pm.test("Status is 201 Created", () => {
  pm.expect(pm.response.code).to.eql(201);
});

const data = pm.response.json();
pm.expect(data.id).to.be.a("string");

// Persiste automaticamente no ambiente ativo e encadeia na próxima requisição
pm.environment.set("created_item_id", data.id);
console.log("Created item:", data.id);
```

### 6. WebSocket e Server-Sent Events (SSE)

Acesse o modo **Realtime** na barra lateral de navegação:
- **WebSocket (`ws://` / `wss://`)**: conecte com cabeçalhos customizados, envie frames de texto/JSON e inspecione mensagens enviadas e recebidas em tempo real com timestamps.
- **SSE (`text/event-stream`)**: conecte a streams HTTP com suporte a `Last-Event-ID`, visualização de `event`, `id` e `data` frame a frame (com proteção contra linhas gigantes > 1 MiB).

### 7. gRPC Dinâmico (Zero `protoc`)

Acesse o modo **gRPC** na barra lateral:
- **Server Reflection (`v1` e `v1alpha`)**: informe apenas o endpoint (ex.: `http://127.0.0.1:19090`) e clique em **Reflect** — o Kestrel descobre serviços, métodos e gera payloads JSON de exemplo automaticamente, sem precisar de arquivo `.proto`.
- **Arquivo `.proto` local**: selecione um `.proto` via seletor nativo — compilado internamente em Rust puro via `protox` (**não requer `protoc` instalado**).
- **Todos os 4 modos de streaming**: Unary, Server Streaming, Client Streaming e Bidirectional Streaming.

### 8. Mock Server Local e HTTP Proxy Interceptor

- **Mock Server (Axum)**: defina rotas locais com path params dinâmicos (`/api/users/{id}`), status HTTP, headers, corpo com templates (`{{param.id}}`, `{{$uuid}}`) e latência simulada (`delay_ms`). Protegido contra SSTI (`{{$env:...}}` bloqueado em respostas mock).
- **HTTP Proxy Interceptor**:
  - **Reverse Proxy**: redireciona `http://127.0.0.1:<porta>` para uma URL destino gravando todo o tráfego.
  - **Forward Proxy (`HTTP_PROXY`)**: configure `HTTP_PROXY=http://127.0.0.1:8888` no seu app/terminal para capturar requisições automaticamente (com proteção `508 Loop Detected` contra loops).
  - Salve qualquer requisição capturada diretamente em uma coleção com **1 clique**.

### 9. Collection Runner, Load Testing e Diff Estrutural

- **Collection Runner**: execute coleções inteiras (incluindo todas as subpastas aninhadas), configure múltiplas iterações, delay entre chamadas, modo `bail` (parar na primeira falha) e arquivos de dados **CSV/JSON** (*Data-Driven Testing*).
- **Load Tester Nativo**: dispare dezenas/centenas de Virtual Users (VUs) concorrentes em Rust nativo por duração fixa ou número total de requisições, com métricas em tempo real de RPS, taxa de erro e **percentis HDR Histogram (`min`, `p50`, `p90`, `p95`, `p99`, `max`)**.
- **Structural JSON Diff**: compare automaticamente a resposta atual com a execução anterior destacando campos adicionados, removidos e alterados.

### 10. Importação, Exportação e Geração de Código

- **Importar** (`Import` no cabeçalho ou `⌘K → Import`):
  - **Postman Collection v2.1** (`.json`) — preserva pastas, variáveis e scripts `pm.*`.
  - **Postman Environment** (`.json`).
  - **OpenAPI 3.x** (`.json` ou `.yaml`) — gera requisições e bodies de exemplo automaticamente.
  - **cURL** — cole comandos `curl` multi-linha direto do DevTools ou documentação.
- **Exportar**: exporte qualquer coleção de volta para **Postman v2.1 JSON**.
- **Codegen**: gere snippets seguros (com escape contra injeção) em **cURL**, **JavaScript (`fetch`)**, **Python (`requests`)**, **Rust (`reqwest`)** e **Go (`net/http`)**.

### 11. Atalhos de Teclado

| Atalho (macOS / Win-Linux) | Ação |
| :--- | :--- |
| `⌘K` / `Ctrl+K` | Abrir Command Palette (buscar requisições, trocar ambiente/modo, executar ações) |
| `⌘Enter` / `Ctrl+Enter` | Enviar requisição ativa |
| `⌘S` / `Ctrl+S` | Salvar requisição atual em `.toml` |
| `⌘T` / `Ctrl+T` | Abrir nova aba de requisição |
| `⌘W` / `Ctrl+W` | Fechar aba atual (com aviso se houver alterações não salvas) |
| `Esc` | Fechar modal ou Command Palette |

---

## Guia Completo da CLI (`kestrel`)

A CLI nativa `kestrel` compartilha exatamente o mesmo motor Rust do Desktop Studio — ideal para terminal, scripts e pipelines de CI/CD.

### Inicializar Workspace e Gerenciar Segredos (Vault)

```bash
# Criar novo workspace Git-friendly
kestrel init ./api-tests --name "Payments API"

# Armazenar segredo criptografado localmente (.kestrel.vault)
kestrel vault set API_TOKEN "sk_live_..." -w ./api-tests --password "$KESTREL_VAULT_PASSWORD"

# Listar chaves cadastradas (nunca imprime valores em texto puro)
kestrel vault list -w ./api-tests --password "$KESTREL_VAULT_PASSWORD"

# Remover segredo
kestrel vault delete API_TOKEN -w ./api-tests --password "$KESTREL_VAULT_PASSWORD"
```

### Requisição Ad-hoc (`send`)

```bash
kestrel send GET https://api.example.com/health --json

kestrel send POST https://api.example.com/items \
  -H "Content-Type: application/json" \
  --bearer "meu-token" \
  -d '{"name":"Kestrel","price":42}'
```

### Executar Coleções, Data-Driven CSV e JUnit XML (`run`)

```bash
# Executar coleção com ambiente e Vault
kestrel run proj1 -w ./api-tests -e staging --vault-password "$KESTREL_VAULT_PASSWORD"

# Data-driven com CSV + relatório JUnit XML + parar na 1ª falha
kestrel run proj1 -w ./api-tests -e prod \
  --data ./fixtures/users.csv \
  --bail \
  --junit ./reports/kestrel-junit.xml \
  --json
```

### Teste de Carga Nativo (`load`)

```bash
# 20 usuários virtuais durante 10 segundos (com ramp-up de 2s)
kestrel load http://127.0.0.1:4010/api/health -c 20 -d 10 --ramp-up 2

# Número fixo de 500 requisições POST em JSON
kestrel load http://127.0.0.1:4010/api/items -X POST -c 16 -n 500 \
  -H "Content-Type: application/json" \
  --body '{"name":"bench"}' --json
```

### gRPC Dinâmico (`grpc`)

```bash
# Descobrir serviços remotamente via Server Reflection (zero .proto!)
kestrel grpc reflect --endpoint http://127.0.0.1:19090

# Chamada Unary via Server Reflection
kestrel grpc call --endpoint http://127.0.0.1:19090 \
  --service kestrel.e2e.EchoService --method Echo \
  -d '{"message":"olá","count":1}'

# Server / Client / Bidi Streaming
kestrel grpc call --endpoint http://127.0.0.1:19090 \
  --service kestrel.e2e.EchoService --method BidiStream \
  --stream-msg '{"message":"frame-1"}' \
  --stream-msg '{"message":"frame-2"}'

# Inspecionar e chamar usando um arquivo .proto local (sem protoc)
kestrel grpc inspect ./e2e/proto/echo.proto
kestrel grpc call --proto ./e2e/proto/echo.proto --endpoint http://127.0.0.1:19090 \
  --service kestrel.e2e.EchoService --method Echo -d '{"message":"via-proto","count":2}'
```

### WebSocket, SSE, OAuth 2.0 PKCE, Mock, Proxy, Import/Export e Diff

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

# Mock Server local
kestrel mock --config examples/demo-workspace/mocks/demo-mock.toml -p 4010

# HTTP Proxy Interceptor (Reverse ou Forward)
kestrel proxy -p 8881 --target http://127.0.0.1:18080   # Reverse Proxy
kestrel proxy -p 8882                                   # Forward HTTP_PROXY

# Importação e Exportação
kestrel import postman ./collection.postman_collection.json -w ./api-tests
kestrel import postman-env ./prod.postman_environment.json -w ./api-tests
kestrel import openapi ./openapi.yaml -w ./api-tests
kestrel import curl "curl -X POST https://api.example.com/ping -H 'Accept: application/json'" -w ./api-tests --collection imported
kestrel export proj1 -w ./api-tests -o ./proj1.postman_collection.json

# Diff Estrutural JSON (retorna exit code != 0 se houver diferenças)
kestrel diff ./before.json ./after.json
```

---

## Integração com CI/CD (GitHub Actions + JUnit XML)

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

## Estrutura de Arquivos Git-Friendly

```text
meu-workspace/
├── .gitignore                 # Ignora automaticamente .kestrel.vault e histórico local
├── kestrel.toml               # Manifesto do workspace, variáveis globais e ambiente ativo
├── environments/
│   ├── local.toml             # Variáveis do ambiente local
│   └── staging.toml           # Variáveis de staging (segredos nunca são gravados aqui)
├── collections/
│   ├── proj1/
│   │   ├── collection.toml    # Metadados do grupo proj1
│   │   ├── auth/
│   │   │   └── 01-login.toml
│   │   └── crud/
│   │       ├── 01-create-item.toml
│   │       └── 02-get-item.toml
│   └── proj2/
│       └── 01-health.toml
├── mocks/
│   └── demo-mock.toml         # Rotas do Mock Server local
└── .kestrel.vault             # (NÃO versionado) Cofre AES-256-GCM + Argon2id, permissão 0600
```

Exemplo de requisição salva em `.toml`:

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

## Desenvolvimento Local, Testes e Laboratório Docker E2E

### Pré-requisitos
- **Rust** (`stable` + `clippy`)
- **Node.js 22+** e **npm**
- **Docker** (opcional, para a suíte E2E completa)
- **Linux**: `libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf libxdo-dev libssl-dev`

### Rodando o Desktop Studio em modo desenvolvimento

```bash
cd apps/desktop
npm install
npm run tauri -- dev
```

### Gerando o instalador local para sua máquina

```bash
cd apps/desktop
npx tauri build
```

### Executando todas as suítes de testes

```bash
# 1. Rust: Clippy estrito + testes unitários e de integração (25 testes)
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# 2. Frontend: Vitest + TypeScript + Vite build + npm audit (29 testes)
cd apps/desktop && npm test && npm run build && npm audit --audit-level=moderate
```

### Laboratório E2E em Docker (17 suítes, 46 asserções)

O diretório [`e2e/`](e2e/) inclui dois microserviços Alpine endurecidos (`read_only`, `cap_drop: ALL`, `no-new-privileges`) em Docker cobrindo REST CRUD, GraphQL, Auth/OAuth2 PKCE `S256`, Cookies, Multipart/Binary `SHA-256`, SSE, WebSocket RFC 6455, OpenAPI 3.0 e gRPC Server Reflection + 4 modos de streaming:

```bash
# Executar a bateria E2E automatizada completa (sobe os containers, testa e limpa ao final)
./e2e/run-e2e.sh

# Ou subir os containers manualmente para testar pela interface do Kestrel.app:
#   HTTP/GraphQL/WS/SSE/OAuth2 -> http://127.0.0.1:18080
#   gRPC (Server Reflection)   -> http://127.0.0.1:19090
docker compose -f e2e/docker-compose.yml up -d
docker compose -f e2e/docker-compose.yml down -v
```

---

## Arquitetura dos Crates Rust

Todos os crates aplicam `#![forbid(unsafe_code)]` e separação hexagonal (Domínio → Aplicação → Adaptadores):

```text
kestrel/
├── crates/
│   ├── kestrel-core/       # Domínio puro, interpolação, asserções, structural diff e ports
│   ├── kestrel-storage/    # Repositório TOML Git-friendly, Vault AES-256-GCM, histórico JSONL
│   ├── kestrel-script/     # Motor sandboxed Boa ES2023 com compatibilidade Postman pm.*
│   ├── kestrel-http/       # Cliente HTTP/REST & GraphQL (reqwest + rustls, OAuth2 PKCE, multipart)
│   ├── kestrel-realtime/   # Hub WebSocket bidirecional + cliente WHATWG SSE
│   ├── kestrel-grpc/       # Cliente gRPC dinâmico via protox + prost-reflect + tonic (sem protoc)
│   ├── kestrel-import/     # Import/Export Postman v2.1, OpenAPI 3.x, cURL e Codegen (5 linguagens)
│   ├── kestrel-runner/     # Pipeline de execução, Collection Runner (CSV/JUnit), Load Tester, Mock & Proxy
│   └── kestrel-cli/        # Binário CLI nativo `kestrel`
├── apps/
│   └── desktop/            # Tauri v2 + React 19 + TypeScript + Tailwind CSS v4 + CodeMirror 6
├── e2e/                    # Laboratório Docker multi-protocolo (REST/GraphQL/WS/SSE/OAuth2 + gRPC)
└── examples/
    └── demo-workspace/     # Workspace de demonstração pronto para rodar
```

---

## Publicando Novas Versões (Releases)

1. Atualize a versão em `Cargo.toml`, `apps/desktop/package.json` e `apps/desktop/src-tauri/tauri.conf.json`.
2. Faça o commit na `main` e envie uma tag semver:
   ```bash
   git tag v0.1.0
   git push origin main
   git push origin v0.1.0
   ```
3. O workflow [Release Installers](.github/workflows/release.yml) executará automaticamente:
   - Gate de qualidade (`npm test`, `vite build`, `cargo clippy -D warnings`, `cargo test --workspace`);
   - Build paralelo dos instaladores nativos (**macOS ARM64/Intel**, **Windows NSIS/MSI**, **Linux AppImage/DEB/RPM**) e binários da CLI (`kestrel`);
   - Cálculo de `SHA256SUMS.txt` e publicação da página na aba **Releases** do GitHub.
