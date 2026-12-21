package auth

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

// fakeForum mimics api.php: it reads the token from the cookie and wraps the
// payload in the legacy envelope.
func fakeForum(t *testing.T, handler func(form url.Values, token string) (int, any)) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseForm(); err != nil {
			t.Errorf("parse form: %v", err)
		}
		token := ""
		if c, err := r.Cookie("token"); err == nil {
			token = c.Value
		}
		code, data := handler(r.PostForm, token)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"code": code, "data": data, "message": "账号服务不可用"})
	}))
}

func TestLoginSuccess(t *testing.T) {
	var got url.Values
	srv := fakeForum(t, func(form url.Values, _ string) (int, any) {
		got = form
		return 0, []map[string]any{{"code": "0", "token": "tok-123"}}
	})
	defer srv.Close()

	token, err := NewForum(srv.URL).Login(context.Background(), "ip", "alice", "hash", "UA/1")
	if err != nil {
		t.Fatal(err)
	}
	if token != "tok-123" {
		t.Fatalf("token %q", token)
	}
	for key, want := range map[string]string{"ask": "login", "username": "alice", "password": "hash", "onlinetype": "web", "browser": "UA/1"} {
		if got.Get(key) != want {
			t.Fatalf("%s = %q, want %q", key, got.Get(key), want)
		}
	}
}

func TestLoginRejections(t *testing.T) {
	cases := []struct {
		name string
		code int
		data any
		want string
	}{
		{"row error", 0, []map[string]any{{"code": "4000", "msg": "密码错误。"}}, "密码错误。"},
		{"numeric row code", 0, []map[string]any{{"code": 4000, "msg": "ID 不存在。"}}, "ID 不存在。"},
		{"missing token", 0, []map[string]any{{"code": "0"}}, "登录未能建立会话"},
		{"envelope error", 1000, nil, "账号服务不可用"},
		{"empty rows", 0, []map[string]any{}, "账号服务暂时不可用"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			srv := fakeForum(t, func(url.Values, string) (int, any) { return c.code, c.data })
			defer srv.Close()
			_, err := NewForum(srv.URL).Login(context.Background(), "ip", "alice", "hash", "")
			var failed *LoginFailed
			if !errors.As(err, &failed) {
				t.Fatalf("err %v", err)
			}
			if failed.Msg != c.want {
				t.Fatalf("msg %q, want %q", failed.Msg, c.want)
			}
		})
	}
}

func TestLoginRateLimited(t *testing.T) {
	srv := fakeForum(t, func(url.Values, string) (int, any) {
		return 0, []map[string]any{{"code": "4000", "msg": "密码错误。"}}
	})
	defer srv.Close()
	f := NewForum(srv.URL)
	for i := 0; i < maxAttempts; i++ {
		if _, err := f.Login(context.Background(), "ip", "alice", "bad", ""); errors.Is(err, ErrRateLimited) {
			t.Fatalf("limited after %d attempts", i)
		}
	}
	if _, err := f.Login(context.Background(), "ip", "alice", "bad", ""); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("not limited: %v", err)
	}
	// A different caller is unaffected.
	if _, err := f.Login(context.Background(), "other", "alice", "bad", ""); errors.Is(err, ErrRateLimited) {
		t.Fatal("other caller limited")
	}
}

func TestLogoutSendsTokenAsCookie(t *testing.T) {
	var gotToken, gotAsk string
	srv := fakeForum(t, func(form url.Values, token string) (int, any) {
		gotToken, gotAsk = token, form.Get("ask")
		return 0, []map[string]any{{"code": "0"}}
	})
	defer srv.Close()
	if err := NewForum(srv.URL).Logout(context.Background(), "tok-123", ""); err != nil {
		t.Fatal(err)
	}
	if gotToken != "tok-123" || gotAsk != "logout" {
		t.Fatalf("token %q ask %q", gotToken, gotAsk)
	}
}

func TestLoginWithoutEndpoint(t *testing.T) {
	if _, err := NewForum("").Login(context.Background(), "ip", "a", "b", ""); !errors.Is(err, ErrNoEndpoint) {
		t.Fatalf("err %v", err)
	}
}
