package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// Forum talks to the forum's own account API so the game platform can sign
// users in without sending them to the forum pages. The forum API owns every
// write to userinfo; this only forwards the request.
type Forum struct {
	Endpoint string
	Client   *http.Client

	mu       sync.Mutex
	attempts map[string][]time.Time
}

const (
	maxAttempts    = 10
	attemptWindow  = 5 * time.Minute
	requestTimeout = 10 * time.Second
)

var (
	ErrNoEndpoint  = errors.New("未配置论坛账号服务地址")
	ErrRateLimited = errors.New("尝试过于频繁，请稍后再试")
)

// LoginFailed is a rejection reported by the forum API, shown to the user.
type LoginFailed struct{ Msg string }

func (e *LoginFailed) Error() string { return e.Msg }

func NewForum(endpoint string) *Forum {
	return &Forum{
		Endpoint: strings.TrimSpace(endpoint),
		Client:   &http.Client{Timeout: requestTimeout},
		attempts: map[string][]time.Time{},
	}
}

func (f *Forum) Configured() bool { return f.Endpoint != "" }

// allow applies a per-key sliding window so the proxy cannot be used to
// brute-force forum passwords.
func (f *Forum) allow(key string) bool {
	now := time.Now()
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.attempts) > 10000 {
		f.attempts = map[string][]time.Time{}
	}
	var kept []time.Time
	for _, t := range f.attempts[key] {
		if now.Sub(t) < attemptWindow {
			kept = append(kept, t)
		}
	}
	if len(kept) >= maxAttempts {
		f.attempts[key] = kept
		return false
	}
	f.attempts[key] = append(kept, now)
	return true
}

type apiEnvelope struct {
	Code    int             `json:"code"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data"`
}

type loginRow struct {
	Code  json.RawMessage `json:"code"`
	Msg   string          `json:"msg"`
	Token string          `json:"token"`
}

func (f *Forum) post(ctx context.Context, params url.Values, userAgent, token string) (*apiEnvelope, error) {
	if !f.Configured() {
		return nil, ErrNoEndpoint
	}
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, f.Endpoint, strings.NewReader(params.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
	req.Header.Set("Accept", "application/json")
	// api.php always reads the session token from the cookie, never from a field.
	if token != "" {
		req.AddCookie(&http.Cookie{Name: "token", Value: token})
	}
	if userAgent != "" {
		req.Header.Set("User-Agent", userAgent)
	}
	resp, err := f.Client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	var env apiEnvelope
	if err := json.Unmarshal(body, &env); err != nil {
		return nil, fmt.Errorf("账号服务返回了无法识别的数据")
	}
	return &env, nil
}

// firstRow pulls the single row the legacy API wraps in data.
func firstRow(data json.RawMessage) (loginRow, bool) {
	var rows []loginRow
	if err := json.Unmarshal(data, &rows); err == nil {
		if len(rows) == 0 {
			return loginRow{}, false
		}
		return rows[0], true
	}
	var row loginRow
	if err := json.Unmarshal(data, &row); err != nil {
		return loginRow{}, false
	}
	return row, true
}

// Login exchanges a username and an MD5 password hash for a forum token.
// rateKey separates callers, normally the client address.
func (f *Forum) Login(ctx context.Context, rateKey, username, passwordHash, userAgent string) (string, error) {
	if !f.allow(rateKey) {
		return "", ErrRateLimited
	}
	env, err := f.post(ctx, url.Values{
		"ask":        {"login"},
		"username":   {username},
		"password":   {passwordHash},
		"onlinetype": {"web"},
		"browser":    {userAgent},
	}, userAgent, "")
	if err != nil {
		return "", err
	}
	if env.Code != 0 {
		msg := strings.TrimSpace(env.Message)
		if msg == "" {
			msg = "账号服务暂时不可用"
		}
		return "", &LoginFailed{Msg: msg}
	}
	row, ok := firstRow(env.Data)
	if !ok {
		return "", &LoginFailed{Msg: "账号服务暂时不可用"}
	}
	if code := strings.Trim(string(row.Code), `"`); code != "" && code != "0" {
		msg := strings.TrimSpace(row.Msg)
		if msg == "" {
			msg = "ID 或密码不正确"
		}
		return "", &LoginFailed{Msg: msg}
	}
	if row.Token == "" {
		return "", &LoginFailed{Msg: "登录未能建立会话"}
	}
	return row.Token, nil
}

// Logout invalidates the token on the forum side; failures are not fatal
// because the caller clears the cookie regardless.
func (f *Forum) Logout(ctx context.Context, token, userAgent string) error {
	_, err := f.post(ctx, url.Values{"ask": {"logout"}}, userAgent, token)
	return err
}

// Forget drops a cached token so a sign-out takes effect immediately.
func (a *Authenticator) Forget(token string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.cache, token)
}
