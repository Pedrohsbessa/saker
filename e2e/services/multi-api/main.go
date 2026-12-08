package main

import (
	"bufio"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Item struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Price     int    `json:"price"`
	Category  string `json:"category"`
	UpdatedAt string `json:"updated_at"`
}

type AuthCodeEntry struct {
	ClientID      string
	RedirectURI   string
	CodeChallenge string
	Scope         string
	CreatedAt     time.Time
}

var (
	startTime = time.Now()
	itemsMu   sync.RWMutex
	itemsSeq  = 1
	items     = map[string]Item{
		"item-1": {
			ID:        "item-1",
			Name:      "Starter Item",
			Price:     100,
			Category:  "core",
			UpdatedAt: time.Now().UTC().Format(time.RFC3339),
		},
	}

	oauthMu   sync.Mutex
	authCodes = map[string]AuthCodeEntry{}
)

const (
	validBearerToken = "kestrel-secret-token-2026"
	validBasicUser   = "admin"
	validBasicPass   = "kestrel-pass"
	validAPIKey      = "kestrel-api-key-999"
)

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Kestrel-E2E", "docker-multi-api")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "18080"
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/api/health", handleHealth)
	mux.HandleFunc("/api/items", handleItems)
	mux.HandleFunc("/api/items/", handleItemByID)
	mux.HandleFunc("/graphql", handleGraphQL)
	mux.HandleFunc("/api/auth/bearer", handleBearerAuth)
	mux.HandleFunc("/api/auth/basic", handleBasicAuth)
	mux.HandleFunc("/api/auth/apikey", handleAPIKeyAuth)
	mux.HandleFunc("/oauth/authorize", handleOAuthAuthorize)
	mux.HandleFunc("/oauth/token", handleOAuthToken)
	mux.HandleFunc("/api/cookies/set", handleCookieSet)
	mux.HandleFunc("/api/cookies/verify", handleCookieVerify)
	mux.HandleFunc("/api/echo/form", handleEchoForm)
	mux.HandleFunc("/api/echo/multipart", handleEchoMultipart)
	mux.HandleFunc("/api/echo/binary", handleEchoBinary)
	mux.HandleFunc("/api/status/", handleStatus)
	mux.HandleFunc("/api/delay/", handleDelay)
	mux.HandleFunc("/events", handleSSE)
	mux.HandleFunc("/ws", handleWebSocket)
	mux.HandleFunc("/openapi.json", handleOpenAPI)

	addr := ":" + port
	log.Printf("kestrel-e2e-api listening on %s", addr)
	if err := http.ListenAndServe(addr, mux); err != nil {
		log.Fatal(err)
	}
}

func handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status":    "ok",
		"service":   "kestrel-e2e-api",
		"container": true,
		"uptime_ms": time.Since(startTime).Milliseconds(),
		"client":    r.Header.Get("X-Client"),
		"query":     r.URL.Query().Get("probe"),
	})
}

func handleItems(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		itemsMu.RLock()
		list := make([]Item, 0, len(items))
		for _, it := range items {
			list = append(list, it)
		}
		itemsMu.RUnlock()
		writeJSON(w, http.StatusOK, map[string]any{
			"items": list,
			"count": len(list),
		})
	case http.MethodPost:
		var payload struct {
			Name     string `json:"name"`
			Price    int    `json:"price"`
			Category string `json:"category"`
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
			return
		}
		if payload.Name == "" {
			payload.Name = "Unnamed Item"
		}
		if payload.Category == "" {
			payload.Category = "general"
		}
		itemsMu.Lock()
		itemsSeq++
		id := fmt.Sprintf("item-%d", itemsSeq)
		it := Item{
			ID:        id,
			Name:      payload.Name,
			Price:     payload.Price,
			Category:  payload.Category,
			UpdatedAt: time.Now().UTC().Format(time.RFC3339),
		}
		items[id] = it
		itemsMu.Unlock()
		writeJSON(w, http.StatusCreated, map[string]any{
			"item":       it,
			"request_id": r.Header.Get("X-Request-Id"),
		})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
	}
}

func handleItemByID(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimPrefix(r.URL.Path, "/api/items/")
	if id == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "missing id"})
		return
	}
	switch r.Method {
	case http.MethodGet:
		itemsMu.RLock()
		it, ok := items[id]
		itemsMu.RUnlock()
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]any{"error": "not found", "id": id})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"item": it})
	case http.MethodPut, http.MethodPatch:
		var patch struct {
			Name     *string `json:"name"`
			Price    *int    `json:"price"`
			Category *string `json:"category"`
		}
		if err := json.NewDecoder(r.Body).Decode(&patch); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
			return
		}
		itemsMu.Lock()
		it, ok := items[id]
		if !ok {
			itemsMu.Unlock()
			writeJSON(w, http.StatusNotFound, map[string]any{"error": "not found"})
			return
		}
		if patch.Name != nil {
			it.Name = *patch.Name
		}
		if patch.Price != nil {
			it.Price = *patch.Price
		}
		if patch.Category != nil {
			it.Category = *patch.Category
		}
		it.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
		items[id] = it
		itemsMu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"item": it, "method": r.Method})
	case http.MethodDelete:
		itemsMu.Lock()
		_, ok := items[id]
		if ok {
			delete(items, id)
		}
		itemsMu.Unlock()
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]any{"error": "not found"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"deleted": true, "id": id})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
	}
}

func handleGraphQL(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Query         string         `json:"query"`
		Variables     map[string]any `json:"variables"`
		OperationName string         `json:"operationName"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"errors": []map[string]string{{"message": err.Error()}}})
		return
	}
	q := strings.ToLower(body.Query)
	if strings.Contains(q, "getitem") {
		id, _ := body.Variables["id"].(string)
		if id == "" {
			id = "item-1"
		}
		itemsMu.RLock()
		it, ok := items[id]
		itemsMu.RUnlock()
		if !ok {
			writeJSON(w, http.StatusOK, map[string]any{
				"data":   map[string]any{"item": nil},
				"errors": []map[string]string{{"message": "item not found"}},
			})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"data": map[string]any{"item": it},
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"health":        "ok",
			"operationName": body.OperationName,
			"variables":     body.Variables,
		},
	})
}

func handleBearerAuth(w http.ResponseWriter, r *http.Request) {
	auth := r.Header.Get("Authorization")
	if auth == "Bearer "+validBearerToken || strings.HasPrefix(auth, "Bearer oauth_access_") {
		writeJSON(w, http.StatusOK, map[string]any{"authenticated": true, "scheme": "bearer"})
		return
	}
	writeJSON(w, http.StatusUnauthorized, map[string]any{"authenticated": false, "error": "invalid bearer token"})
}

func handleBasicAuth(w http.ResponseWriter, r *http.Request) {
	user, pass, ok := r.BasicAuth()
	if !ok || user != validBasicUser || pass != validBasicPass {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"authenticated": false, "error": "invalid basic auth"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"authenticated": true, "scheme": "basic", "user": user})
}

func handleAPIKeyAuth(w http.ResponseWriter, r *http.Request) {
	key := r.Header.Get("X-API-Key")
	loc := "header"
	if key == "" {
		key = r.URL.Query().Get("api_key")
		loc = "query"
	}
	if key != validAPIKey {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"authenticated": false, "error": "invalid api key"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"authenticated": true, "scheme": "api_key", "location": loc})
}

func handleOAuthAuthorize(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	clientID := q.Get("client_id")
	redirectURI := q.Get("redirect_uri")
	state := q.Get("state")
	challenge := q.Get("code_challenge")
	method := q.Get("code_challenge_method")
	if clientID == "" || redirectURI == "" || challenge == "" || method != "S256" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_request"})
		return
	}
	code := fmt.Sprintf("code_%d", time.Now().UnixNano())
	oauthMu.Lock()
	authCodes[code] = AuthCodeEntry{
		ClientID:      clientID,
		RedirectURI:   redirectURI,
		CodeChallenge: challenge,
		Scope:         q.Get("scope"),
		CreatedAt:     time.Now(),
	}
	oauthMu.Unlock()

	target, err := url.Parse(redirectURI)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_redirect_uri"})
		return
	}
	tq := target.Query()
	tq.Set("code", code)
	if state != "" {
		tq.Set("state", state)
	}
	target.RawQuery = tq.Encode()
	http.Redirect(w, r, target.String(), http.StatusFound)
}

func handleOAuthToken(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_form"})
		return
	}
	grant := r.FormValue("grant_type")
	switch grant {
	case "client_credentials":
		cid := r.FormValue("client_id")
		csec := r.FormValue("client_secret")
		if cid == "" {
			cid, csec, _ = r.BasicAuth()
		}
		if cid != "kestrel-svc" || csec != "svc-secret-123" {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "invalid_client"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"access_token": "oauth_access_cc_valid_2026",
			"token_type":   "Bearer",
			"expires_in":   3600,
			"scope":        r.FormValue("scope"),
		})
	case "authorization_code":
		code := r.FormValue("code")
		verifier := r.FormValue("code_verifier")
		clientID := r.FormValue("client_id")

		oauthMu.Lock()
		entry, ok := authCodes[code]
		if ok {
			delete(authCodes, code)
		}
		oauthMu.Unlock()

		if !ok || entry.ClientID != clientID {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_grant"})
			return
		}
		digest := sha256.Sum256([]byte(verifier))
		computed := base64.RawURLEncoding.EncodeToString(digest[:])
		if computed != entry.CodeChallenge {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_pkce_verifier"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"access_token":  "oauth_access_pkce_s256_verified",
			"refresh_token": "oauth_refresh_token_2026",
			"token_type":    "Bearer",
			"expires_in":    3600,
			"scope":         entry.Scope,
		})
	case "refresh_token":
		if r.FormValue("refresh_token") != "oauth_refresh_token_2026" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid_refresh_token"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"access_token":  "oauth_access_refreshed_2026",
			"refresh_token": "oauth_refresh_token_2026",
			"token_type":    "Bearer",
			"expires_in":    3600,
		})
	default:
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "unsupported_grant_type"})
	}
}

func handleCookieSet(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     "kestrel_session",
		Value:    "sess_docker_42",
		Path:     "/",
		HttpOnly: true,
	})
	writeJSON(w, http.StatusOK, map[string]any{"cookie_set": true})
}

func handleCookieVerify(w http.ResponseWriter, r *http.Request) {
	c, err := r.Cookie("kestrel_session")
	if err != nil || c.Value != "sess_docker_42" {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"cookie_valid": false})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"cookie_valid": true, "session": c.Value})
}

func handleEchoForm(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseForm(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
		return
	}
	fields := map[string]string{}
	for k, vals := range r.PostForm {
		if len(vals) > 0 {
			fields[k] = vals[0]
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"fields": fields})
}

func handleEchoMultipart(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(10 << 20); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
		return
	}
	fields := map[string]string{}
	for k, vals := range r.MultipartForm.Value {
		if len(vals) > 0 {
			fields[k] = vals[0]
		}
	}
	files := map[string]any{}
	for k, fhs := range r.MultipartForm.File {
		if len(fhs) == 0 {
			continue
		}
		f, err := fhs[0].Open()
		if err != nil {
			continue
		}
		data, _ := io.ReadAll(f)
		_ = f.Close()
		sum := sha256.Sum256(data)
		files[k] = map[string]any{
			"filename": fhs[0].Filename,
			"size":     len(data),
			"sha256":   hex.EncodeToString(sum[:]),
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"fields": fields, "files": files})
}

func handleEchoBinary(w http.ResponseWriter, r *http.Request) {
	data, err := io.ReadAll(io.LimitReader(r.Body, 10<<20))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
		return
	}
	sum := sha256.Sum256(data)
	writeJSON(w, http.StatusOK, map[string]any{
		"size":   len(data),
		"sha256": hex.EncodeToString(sum[:]),
	})
}

func handleStatus(w http.ResponseWriter, r *http.Request) {
	codeStr := strings.TrimPrefix(r.URL.Path, "/api/status/")
	code, err := strconv.Atoi(codeStr)
	if err != nil || code < 100 || code > 599 {
		code = 400
	}
	writeJSON(w, code, map[string]any{"status": code})
}

func handleDelay(w http.ResponseWriter, r *http.Request) {
	msStr := strings.TrimPrefix(r.URL.Path, "/api/delay/")
	ms, err := strconv.Atoi(msStr)
	if err != nil || ms < 0 || ms > 5000 {
		ms = 50
	}
	time.Sleep(time.Duration(ms) * time.Millisecond)
	writeJSON(w, http.StatusOK, map[string]any{"delayed_ms": ms})
}

func handleSSE(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	startID := 1
	if last := r.Header.Get("Last-Event-ID"); last != "" {
		if n, err := strconv.Atoi(last); err == nil && n >= 0 {
			startID = n + 1
		}
	}
	for i := 0; i < 3; i++ {
		id := startID + i
		fmt.Fprintf(w, "id: %d\nevent: tick\nretry: 1000\ndata: {\"seq\":%d,\"source\":\"docker-sse\"}\n\n", id, id)
		flusher.Flush()
		time.Sleep(40 * time.Millisecond)
	}
}

// Pure RFC 6455 WebSocket handler (zero external dependencies)
func handleWebSocket(w http.ResponseWriter, r *http.Request) {
	key := r.Header.Get("Sec-WebSocket-Key")
	if key == "" {
		http.Error(w, "missing Sec-WebSocket-Key", http.StatusBadRequest)
		return
	}
	h := sha1.New()
	_, _ = h.Write([]byte(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
	accept := base64.StdEncoding.EncodeToString(h.Sum(nil))

	hj, ok := w.(http.Hijacker)
	if !ok {
		http.Error(w, "hijack unsupported", http.StatusInternalServerError)
		return
	}
	conn, rw, err := hj.Hijack()
	if err != nil {
		return
	}
	defer conn.Close()

	_, _ = rw.WriteString(
		"HTTP/1.1 101 Switching Protocols\r\n" +
			"Upgrade: websocket\r\n" +
			"Connection: Upgrade\r\n" +
			"Sec-WebSocket-Accept: " + accept + "\r\n\r\n",
	)
	_ = rw.Flush()

	_ = writeWSFrame(rw.Writer, 0x1, []byte(`{"event":"welcome","server":"kestrel-e2e-ws"}`))
	_ = rw.Flush()

	for {
		opcode, payload, err := readWSFrame(rw.Reader)
		if err != nil {
			return
		}
		switch opcode {
		case 0x8: // close
			_ = writeWSFrame(rw.Writer, 0x8, nil)
			_ = rw.Flush()
			return
		case 0x9: // ping -> pong
			_ = writeWSFrame(rw.Writer, 0xA, payload)
			_ = rw.Flush()
		case 0x1: // text -> echo JSON
			resp, _ := json.Marshal(map[string]any{
				"echo":   string(payload),
				"server": "kestrel-e2e-ws",
			})
			_ = writeWSFrame(rw.Writer, 0x1, resp)
			_ = rw.Flush()
		}
	}
}

func readWSFrame(r *bufio.Reader) (byte, []byte, error) {
	hdr := make([]byte, 2)
	if _, err := io.ReadFull(r, hdr); err != nil {
		return 0, nil, err
	}
	opcode := hdr[0] & 0x0F
	masked := (hdr[1] & 0x80) != 0
	length := uint64(hdr[1] & 0x7F)
	switch length {
	case 126:
		ext := make([]byte, 2)
		if _, err := io.ReadFull(r, ext); err != nil {
			return 0, nil, err
		}
		length = uint64(binary.BigEndian.Uint16(ext))
	case 127:
		ext := make([]byte, 8)
		if _, err := io.ReadFull(r, ext); err != nil {
			return 0, nil, err
		}
		length = binary.BigEndian.Uint64(ext)
	}
	var maskKey [4]byte
	if masked {
		if _, err := io.ReadFull(r, maskKey[:]); err != nil {
			return 0, nil, err
		}
	}
	payload := make([]byte, length)
	if _, err := io.ReadFull(r, payload); err != nil {
		return 0, nil, err
	}
	if masked {
		for i := range payload {
			payload[i] ^= maskKey[i%4]
		}
	}
	return opcode, payload, nil
}

func writeWSFrame(w *bufio.Writer, opcode byte, payload []byte) error {
	if err := w.WriteByte(0x80 | opcode); err != nil {
		return err
	}
	n := len(payload)
	switch {
	case n < 126:
		if err := w.WriteByte(byte(n)); err != nil {
			return err
		}
	case n <= 65535:
		if err := w.WriteByte(126); err != nil {
			return err
		}
		var b [2]byte
		binary.BigEndian.PutUint16(b[:], uint16(n))
		if _, err := w.Write(b[:]); err != nil {
			return err
		}
	default:
		if err := w.WriteByte(127); err != nil {
			return err
		}
		var b [8]byte
		binary.BigEndian.PutUint64(b[:], uint64(n))
		if _, err := w.Write(b[:]); err != nil {
			return err
		}
	}
	_, err := w.Write(payload)
	return err
}

func handleOpenAPI(w http.ResponseWriter, r *http.Request) {
	spec := map[string]any{
		"openapi": "3.0.3",
		"info": map[string]any{
			"title":   "Kestrel Docker E2E API",
			"version": "1.0.0",
		},
		"servers": []map[string]string{
			{"url": "http://127.0.0.1:18080"},
		},
		"paths": map[string]any{
			"/api/health": map[string]any{
				"get": map[string]any{
					"summary": "Health Check",
					"tags":    []string{"system"},
				},
			},
			"/api/items": map[string]any{
				"get": map[string]any{
					"summary": "List Items",
					"tags":    []string{"items"},
				},
				"post": map[string]any{
					"summary": "Create Item",
					"tags":    []string{"items"},
					"requestBody": map[string]any{
						"content": map[string]any{
							"application/json": map[string]any{
								"schema": map[string]any{
									"type": "object",
									"properties": map[string]any{
										"name":     map[string]any{"type": "string", "example": "Imported Item"},
										"price":    map[string]any{"type": "integer", "example": 250},
										"category": map[string]any{"type": "string", "example": "openapi"},
									},
								},
							},
						},
					},
				},
			},
		},
	}
	writeJSON(w, http.StatusOK, spec)
}
