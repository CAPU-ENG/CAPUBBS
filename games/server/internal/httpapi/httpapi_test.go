package httpapi

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestPumpBeatsAndForwards(t *testing.T) {
	messages := make(chan []byte, 1)
	reason := make(chan string, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.CloseNow()
		reason <- (&Server{}).pump(r.Context(), conn, messages)
	}))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 3*beatEvery)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, strings.Replace(srv.URL, "http", "ws", 1), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	messages <- []byte("hello")
	if _, msg, err := conn.Read(ctx); err != nil || string(msg) != "hello" {
		t.Fatalf("%q %v", msg, err)
	}
	if _, msg, err := conn.Read(ctx); err != nil || string(msg) != beatNotice {
		t.Fatalf("beat: %q %v", msg, err)
	}
	close(messages)
	_, _, _ = conn.Read(ctx)
	select {
	case got := <-reason:
		if got != "room closed" {
			t.Fatalf("reason %q", got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("pump did not return")
	}
}

func TestTokenCookieOnOwnDomain(t *testing.T) {
	r := httptest.NewRequest("POST", "https://chexiecdn.top/games/api/login", nil)
	r.Header.Set("X-Forwarded-Proto", "https")
	c := (&Server{}).tokenCookie(r, "tok", 60)
	if !c.HttpOnly || !c.Secure || c.Domain != "" {
		t.Fatalf("%+v", c)
	}
	shared := (&Server{CookieDomain: "chexie.net"}).tokenCookie(httptest.NewRequest("POST", "https://chexie.net/games/api/login", nil), "tok", 60)
	if shared.HttpOnly || shared.Domain != "chexie.net" {
		t.Fatalf("%+v", shared)
	}
}
