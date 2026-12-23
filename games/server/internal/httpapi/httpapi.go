// Package httpapi exposes the game platform under /games: JSON actions,
// a WebSocket per room for live state, and the single-page frontend.
package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/coder/websocket"

	"capubbs/games/internal/angel"
	"capubbs/games/internal/auth"
	"capubbs/games/internal/cards"
	"capubbs/games/internal/dixit"
	"capubbs/games/internal/platform"
	"capubbs/games/internal/rooms"
)

type Server struct {
	Auth           *auth.Authenticator
	Forum          *auth.Forum
	AssetBase      string // origin serving /bbsimg avatars; "" = same site
	ForumBase      string // origin of the forum pages (registration); "" = same site
	Registry       *platform.Registry
	Rooms          *rooms.Manager
	Angels         *angel.Manager
	CardDir        string
	WebDir         string
	CookieDomain   string // shared cookie domain, e.g. chexie.net; "" = host only
	OriginPatterns []string
	Placeholders   bool
	Logf           func(string, ...any)
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, "ok") })
	mux.HandleFunc("GET /games/api/me", s.me)
	mux.HandleFunc("GET /games/api/dixit/info", s.gameInfo)
	mux.HandleFunc("POST /games/api/login", s.login)
	mux.HandleFunc("POST /games/api/logout", s.logout)
	mux.HandleFunc("POST /games/api/dixit/rooms", s.user(s.createRoom))
	mux.HandleFunc("GET /games/api/dixit/rooms/{code}", s.user(s.getRoom))
	mux.HandleFunc("POST /games/api/dixit/rooms/{code}/{action}", s.user(s.roomAction))
	mux.HandleFunc("GET /games/ws/dixit/{code}", s.user(s.dixitSocket))
	mux.HandleFunc("POST /games/api/angel/rooms", s.user(s.createAngelRoom))
	mux.HandleFunc("GET /games/api/angel/rooms/{code}", s.user(s.getAngelRoom))
	mux.HandleFunc("GET /games/api/angel/rooms/{code}/wishes.csv", s.user(s.angelCSV))
	mux.HandleFunc("POST /games/api/angel/rooms/{code}/{action}", s.user(s.angelAction))
	mux.HandleFunc("GET /games/ws/angel/{code}", s.user(s.angelSocket))
	if s.CardDir != "" {
		mux.Handle("GET /games/cards/", http.StripPrefix("/games/cards/", cardFileServer(s.CardDir)))
	}
	if s.Placeholders {
		mux.HandleFunc("GET /games/api/dixit/placeholder/{name}", cards.PlaceholderHandler)
	}
	mux.HandleFunc("GET /games/api/", func(w http.ResponseWriter, r *http.Request) { writeError(w, http.StatusNotFound, "接口不存在") })
	mux.HandleFunc("GET /games", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/games/", http.StatusPermanentRedirect)
	})
	mux.HandleFunc("GET /games/", s.static)
	return mux
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func (s *Server) fail(w http.ResponseWriter, err error) {
	if e, ok := platform.AsError(err); ok {
		writeError(w, e.Status, e.Msg)
		return
	}
	s.Logf("internal error: %v", err)
	writeError(w, http.StatusInternalServerError, "服务器错误")
}

// sameOrigin rejects cross-site writes. Browsers always send Origin on POST.
func sameOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	host := r.Host
	if fwd := r.Header.Get("X-Forwarded-Host"); fwd != "" {
		host = strings.TrimSpace(strings.Split(fwd, ",")[0])
	}
	return strings.EqualFold(u.Host, host)
}

type userHandler func(w http.ResponseWriter, r *http.Request, user string)

func (s *Server) user(h userHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && !sameOrigin(r) {
			writeError(w, http.StatusForbidden, "来源不受信任")
			return
		}
		user, err := s.Auth.User(r)
		if errors.Is(err, auth.ErrNotLoggedIn) {
			writeError(w, http.StatusUnauthorized, "请先登录论坛账号")
			return
		}
		if err != nil {
			s.Logf("auth: %v", err)
			writeError(w, http.StatusServiceUnavailable, "暂时无法验证登录状态")
			return
		}
		h(w, r, user)
	}
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	resp := map[string]any{"username": nil, "room": nil, "canLogin": s.Forum.Configured()}
	user, err := s.Auth.User(r)
	if err != nil && !errors.Is(err, auth.ErrNotLoggedIn) {
		s.Logf("auth: %v", err)
		writeError(w, http.StatusServiceUnavailable, "暂时无法验证登录状态")
		return
	}
	if user != "" {
		resp["username"] = user
		if code, game := s.Registry.Current(user); code != "" {
			resp["room"] = map[string]string{"code": code, "game": game}
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

type loginBody struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

// clientKey identifies the caller for login throttling.
func clientKey(r *http.Request) string {
	if fwd := r.Header.Get("X-Forwarded-For"); fwd != "" {
		return strings.TrimSpace(strings.Split(fwd, ",")[0])
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// login signs in against the forum account service and sets the shared token
// cookie on this origin, so the game platform never sends users to the forum.
func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	if !sameOrigin(r) {
		writeError(w, http.StatusForbidden, "来源不受信任")
		return
	}
	var body loginBody
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "请求格式错误")
		return
	}
	body.Username = strings.TrimSpace(body.Username)
	if body.Username == "" || body.Password == "" {
		writeError(w, http.StatusBadRequest, "请输入 ID 和密码")
		return
	}
	token, err := s.Forum.Login(r.Context(), clientKey(r), body.Username, body.Password, r.UserAgent())
	switch {
	case err == nil:
	case errors.Is(err, auth.ErrRateLimited):
		writeError(w, http.StatusTooManyRequests, err.Error())
		return
	case errors.Is(err, auth.ErrNoEndpoint):
		writeError(w, http.StatusServiceUnavailable, "未配置账号服务")
		return
	default:
		var failed *auth.LoginFailed
		if errors.As(err, &failed) {
			writeError(w, http.StatusUnauthorized, failed.Msg)
			return
		}
		s.Logf("login: %v", err)
		writeError(w, http.StatusServiceUnavailable, "暂时无法连接账号服务")
		return
	}
	// The forum matches IDs loosely; take the stored spelling from the forum.
	username, err := s.Auth.Confirm(r.Context(), token)
	if err != nil {
		s.Logf("login: confirm: %v", err)
		writeError(w, http.StatusServiceUnavailable, "暂时无法连接账号服务")
		return
	}
	http.SetCookie(w, s.tokenCookie(r, token, int(auth.TokenLifetime/time.Second)))
	writeJSON(w, http.StatusOK, map[string]string{"username": username})
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	if !sameOrigin(r) {
		writeError(w, http.StatusForbidden, "来源不受信任")
		return
	}
	if token := auth.Token(r); token != "" {
		if err := s.Forum.Logout(r.Context(), token, r.UserAgent()); err != nil {
			s.Logf("logout: %v", err)
		}
		s.Auth.Forget(token)
	}
	http.SetCookie(w, s.tokenCookie(r, "", -1))
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// tokenCookie mirrors the attributes the forum uses for its session cookie so
// both front ends share one session where they share a domain. On a domain of
// its own no script needs the token, so it is kept from scripts.
func (s *Server) tokenCookie(r *http.Request, token string, maxAge int) *http.Cookie {
	secure := r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
	c := &http.Cookie{
		Name:     "token",
		Value:    token,
		Path:     "/",
		MaxAge:   maxAge,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
		HttpOnly: secure && s.CookieDomain == "",
	}
	if s.CookieDomain != "" {
		host := r.Host
		if h, _, err := net.SplitHostPort(host); err == nil {
			host = h
		}
		host = strings.ToLower(host)
		if host == s.CookieDomain || strings.HasSuffix(host, "."+s.CookieDomain) {
			c.Domain = s.CookieDomain
		}
	}
	return c
}

// cardFileServer serves converted card images when no CDN base is configured.
func cardFileServer(dir string) http.Handler {
	fs := http.FileServer(http.Dir(dir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Serve files only: never a directory listing.
		if r.URL.Path == "" || strings.HasSuffix(r.URL.Path, "/") || path.Ext(r.URL.Path) == "" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		fs.ServeHTTP(w, r)
	})
}

// gameInfo carries the artwork and asset base the client needs before it
// enters a room.
func (s *Server) gameInfo(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"assets":     s.Rooms.Assets(),
		"assetBase":  s.AssetBase,
		"forumBase":  s.ForumBase,
		"minPlayers": dixit.MinPlayers,
		"maxPlayers": dixit.MaxPlayers,
	})
}

func (s *Server) createRoom(w http.ResponseWriter, r *http.Request, user string) {
	code, err := s.Rooms.Create(user)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"code": code})
}

func (s *Server) getRoom(w http.ResponseWriter, r *http.Request, user string) {
	v, err := s.Rooms.View(user, r.PathValue("code"))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

type actionBody struct {
	To       string          `json:"to"`
	Slot     *int            `json:"slot"`
	Card     string          `json:"card"`
	Cards    []string        `json:"cards"`
	Clue     string          `json:"clue"`
	Agree    *bool           `json:"agree"`
	Settings *dixit.Settings `json:"settings"`
}

func (s *Server) roomAction(w http.ResponseWriter, r *http.Request, user string) {
	var body actionBody
	if r.ContentLength != 0 {
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
			writeError(w, http.StatusBadRequest, "请求格式错误")
			return
		}
	}
	code := r.PathValue("code")
	m := s.Rooms
	var err error
	switch r.PathValue("action") {
	case "join":
		err = m.Join(user, code)
	case "leave":
		err = m.Leave(user, code)
	case "dissolve":
		err = m.Dissolve(user, code)
	case "transfer":
		err = m.Transfer(user, code, body.To)
	case "kick":
		err = m.Kick(user, code, body.To)
	case "settings":
		if body.Settings == nil {
			writeError(w, http.StatusBadRequest, "缺少设置")
			return
		}
		err = m.UpdateSettings(user, code, *body.Settings)
	case "addbot":
		err = m.AddBot(user, code)
	case "removebot":
		err = m.RemoveBot(user, code, body.To)
	case "sit":
		if body.Slot == nil {
			writeError(w, http.StatusBadRequest, "缺少座位")
			return
		}
		err = m.Sit(user, code, *body.Slot)
	case "start":
		err = m.Start(user, code)
	case "story":
		err = m.Story(user, code, body.Card, body.Clue)
	case "submit":
		err = m.Submit(user, code, body.Cards)
	case "vote":
		err = m.Vote(user, code, body.Cards)
	case "next":
		err = m.Next(user, code)
	case "encore":
		err = m.Encore(user, code)
	case "encorevote":
		if body.Agree == nil {
			writeError(w, http.StatusBadRequest, "缺少表决")
			return
		}
		err = m.VoteEncore(user, code, *body.Agree)
	case "reset":
		err = m.Reset(user, code)
	default:
		writeError(w, http.StatusNotFound, "接口不存在")
		return
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

const (
	// Browsers hide protocol pings from scripts, so each beat also sends a small
	// message; the client reconnects when the beats stop.
	beatEvery  = 10 * time.Second
	beatWait   = 10 * time.Second
	writeWait  = 10 * time.Second
	beatNotice = `{"type":"beat"}`
)

func (s *Server) dixitSocket(w http.ResponseWriter, r *http.Request, user string) {
	sub, err := s.Rooms.Subscribe(user, r.PathValue("code"))
	if err != nil {
		s.fail(w, err)
		return
	}
	defer s.Rooms.Unsubscribe(sub)
	s.serveSocket(w, r, user, sub.C)
}

// serveSocket upgrades the request and forwards one member's room messages.
func (s *Server) serveSocket(w http.ResponseWriter, r *http.Request, user string, messages <-chan []byte) {
	code := r.PathValue("code")
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: s.OriginPatterns})
	if err != nil {
		s.Logf("ws: room %s user %q: handshake: %v", code, user, err)
		return
	}
	defer conn.CloseNow()

	start := time.Now()
	s.Logf("ws: room %s user %q connected from %s", code, user, clientKey(r))
	reason := s.pump(r.Context(), conn, messages)
	s.Logf("ws: room %s user %q disconnected after %s: %s", code, user, time.Since(start).Round(time.Second), reason)
}

// pump forwards room messages until the connection ends and says why it did.
func (s *Server) pump(parent context.Context, conn *websocket.Conn, messages <-chan []byte) string {
	ctx := conn.CloseRead(parent)
	write := func(msg []byte) error {
		wctx, cancel := context.WithTimeout(ctx, writeWait)
		defer cancel()
		return conn.Write(wctx, websocket.MessageText, msg)
	}
	// Pings wait for their answer, so they run beside the writes: a player on a
	// slow link still gets every move at once.
	lost := make(chan struct{})
	go func() {
		tick := time.NewTicker(beatEvery)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			}
			pctx, cancel := context.WithTimeout(ctx, beatWait)
			err := conn.Ping(pctx)
			cancel()
			if err != nil {
				if ctx.Err() == nil {
					close(lost)
				}
				return
			}
		}
	}()
	beat := time.NewTicker(beatEvery)
	defer beat.Stop()
	for {
		select {
		case <-ctx.Done():
			return "closed by the client or network"
		case <-lost:
			return "no answer to heartbeat"
		case <-beat.C:
			if err := write([]byte(beatNotice)); err != nil {
				return "write failed: " + err.Error()
			}
		case msg, ok := <-messages:
			if !ok {
				conn.Close(websocket.StatusNormalClosure, "")
				return "room closed"
			}
			if err := write(msg); err != nil {
				return "write failed: " + err.Error()
			}
		}
	}
}

// static serves the built frontend with an index.html fallback for client
// routes. Hashed assets are cached forever.
func (s *Server) static(w http.ResponseWriter, r *http.Request) {
	rel := strings.TrimPrefix(path.Clean(r.URL.Path), "/games")
	rel = strings.TrimPrefix(rel, "/")
	if rel != "" {
		file := filepath.Join(s.WebDir, filepath.FromSlash(rel))
		if info, err := os.Stat(file); err == nil && !info.IsDir() {
			if strings.HasPrefix(rel, "assets/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			}
			http.ServeFile(w, r, file)
			return
		}
		if path.Ext(rel) != "" {
			http.NotFound(w, r)
			return
		}
	}
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeFile(w, r, filepath.Join(s.WebDir, "index.html"))
}
