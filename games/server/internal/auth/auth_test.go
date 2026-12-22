package auth

import (
	"context"
	"errors"
	"net/url"
	"sync"
	"testing"
	"time"
)

type fakeVerifier struct {
	mu    sync.Mutex
	name  string
	err   error
	calls int
}

func (f *fakeVerifier) Identity(context.Context, string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	return f.name, f.err
}

func (f *fakeVerifier) set(name string, err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.name, f.err = name, err
}

func (f *fakeVerifier) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls
}

func newTest(v Verifier) (*Authenticator, func(time.Duration)) {
	var mu sync.Mutex
	now := time.Unix(1_800_000_000, 0)
	a := New(v, func(string, ...any) {})
	a.now = func() time.Time { mu.Lock(); defer mu.Unlock(); return now }
	return a, func(d time.Duration) { mu.Lock(); defer mu.Unlock(); now = now.Add(d) }
}

func TestConfirmSurvivesForumOutage(t *testing.T) {
	v := &fakeVerifier{name: "alice"}
	a, advance := newTest(v)
	ctx := context.Background()
	if u, err := a.Confirm(ctx, "t"); u != "alice" || err != nil {
		t.Fatalf("%q %v", u, err)
	}
	v.set("", errors.New("timeout"))
	for _, d := range []time.Duration{2 * time.Minute, time.Hour, 10 * time.Hour} {
		advance(d)
		if u, err := a.Confirm(ctx, "t"); u != "alice" || err != nil {
			t.Fatalf("after %s: %q %v", d, u, err)
		}
	}
	advance(2 * time.Hour)
	if u, err := a.Confirm(ctx, "t"); u != "" || err == nil || errors.Is(err, ErrNotLoggedIn) {
		t.Fatalf("past the grace period: %q %v", u, err)
	}
	// A token never confirmed gets no benefit of the doubt.
	if u, err := a.Confirm(ctx, "other"); u != "" || err == nil {
		t.Fatalf("unknown token: %q %v", u, err)
	}
}

func TestConfirmDropsRejectedToken(t *testing.T) {
	v := &fakeVerifier{name: "alice"}
	a, advance := newTest(v)
	ctx := context.Background()
	_, _ = a.Confirm(ctx, "t")
	v.set("", ErrNotLoggedIn)
	advance(2 * time.Minute)
	// The answer in hand is used once while the forum is asked again.
	if u, _ := a.Confirm(ctx, "t"); u != "alice" {
		t.Fatalf("user %q", u)
	}
	deadline := time.Now().Add(2 * time.Second)
	for {
		if _, err := a.Confirm(ctx, "t"); errors.Is(err, ErrNotLoggedIn) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("rejected token still accepted")
		}
		time.Sleep(5 * time.Millisecond)
	}
	calls := v.count()
	_, _ = a.Confirm(ctx, "t")
	if v.count() != calls {
		t.Fatal("rejection not remembered")
	}
}

func TestIdentity(t *testing.T) {
	cases := []struct {
		name     string
		code     int
		data     any
		user     string
		rejected bool
		failed   bool
	}{
		{"object", 0, map[string]any{"username": "alice", "rights": "0"}, "alice", false, false},
		{"list", 0, []map[string]any{{"username": "alice"}}, "alice", false, false},
		{"empty name", 0, map[string]any{"username": "", "rights": "0"}, "", true, false},
		{"session expired", 1001, nil, "", true, false},
		{"forum error", 5000, nil, "", false, true},
		{"unexpected data", 0, map[string]any{"foo": "bar"}, "", false, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			srv := fakeForum(t, func(form url.Values, token string) (int, any) {
				if form.Get("ask") != "getuser" || token != "tok" {
					t.Errorf("ask %q token %q", form.Get("ask"), token)
				}
				return c.code, c.data
			})
			defer srv.Close()
			user, err := NewForum(srv.URL).Identity(context.Background(), "tok")
			if user != c.user || errors.Is(err, ErrNotLoggedIn) != c.rejected || (err != nil) != (c.rejected || c.failed) {
				t.Fatalf("%q %v", user, err)
			}
		})
	}
}

func TestAvatarFromProfile(t *testing.T) {
	fail := false
	srv := fakeForum(t, func(form url.Values, _ string) (int, any) {
		if fail {
			return 5000, nil
		}
		return 0, map[string]any{"username": form.Get("username"), "icon": "a.png"}
	})
	defer srv.Close()
	av := NewAvatars(NewForum(srv.URL))
	av.ttl = 0
	for range 2 {
		if u := av.URL(context.Background(), "alice"); u != "/bbsimg/icons/a.png" {
			t.Fatalf("avatar %q", u)
		}
		fail = true // the second round keeps the known avatar
	}
}
