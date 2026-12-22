// Package auth identifies forum users. The forum itself confirms every session
// through its account API; this service keeps no forum data beyond a short
// in-memory record of who a token belongs to.
package auth

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"sync"
	"time"
)

// TokenLifetime matches the forum's $validtime (7 days).
const TokenLifetime = 7 * 24 * time.Hour

const (
	// A confirmed identity is used as is for freshFor, then re-confirmed in the
	// background while requests carry on, so a slow link to the forum never
	// holds up a match.
	freshFor = time.Minute
	// Past backgroundFor the request waits for the forum's answer.
	backgroundFor = 15 * time.Minute
	// When the forum cannot be reached, a confirmed identity stays usable this long.
	graceFor = 12 * time.Hour
	// A rejected token is not asked about again for this long.
	rejectedFor = 10 * time.Second

	verifyTimeout = 6 * time.Second
)

var tokenPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,256}$`)

var ErrNotLoggedIn = errors.New("未登录")

// Verifier asks the forum whom a token belongs to. It returns ErrNotLoggedIn
// for a token the forum rejects, any other error when it got no answer.
type Verifier interface {
	Identity(ctx context.Context, token string) (string, error)
}

type session struct {
	username  string // "" = rejected
	confirmed time.Time
	checking  bool
}

type Authenticator struct {
	verifier Verifier
	now      func() time.Time
	logf     func(string, ...any)

	mu       sync.Mutex
	sessions map[string]*session
}

func New(v Verifier, logf func(string, ...any)) *Authenticator {
	return &Authenticator{verifier: v, now: time.Now, logf: logf, sessions: map[string]*session{}}
}

// Token returns the forum token cookie, URL-decoded as PHP's $_COOKIE does.
func Token(r *http.Request) string {
	c, err := r.Cookie("token")
	if err != nil {
		return ""
	}
	v, err := url.QueryUnescape(c.Value)
	if err != nil || !tokenPattern.MatchString(v) {
		return ""
	}
	return v
}

// User resolves the signed-in username for the request.
func (a *Authenticator) User(r *http.Request) (string, error) {
	token := Token(r)
	if token == "" {
		return "", ErrNotLoggedIn
	}
	return a.Confirm(r.Context(), token)
}

// Confirm returns the user a token belongs to, asking the forum when needed.
func (a *Authenticator) Confirm(ctx context.Context, token string) (string, error) {
	now := a.now()
	known := ""
	a.mu.Lock()
	if s, ok := a.sessions[token]; ok {
		age := now.Sub(s.confirmed)
		switch {
		case s.username == "" && age < rejectedFor:
			a.mu.Unlock()
			return "", ErrNotLoggedIn
		case s.username == "":
		case age < freshFor:
			a.mu.Unlock()
			return s.username, nil
		case age < backgroundFor:
			if !s.checking {
				s.checking = true
				go a.recheck(token)
			}
			a.mu.Unlock()
			return s.username, nil
		case age < graceFor:
			known = s.username
		}
	}
	a.mu.Unlock()

	username, err := a.verify(ctx, token)
	if err != nil && !errors.Is(err, ErrNotLoggedIn) && known != "" {
		a.logf("auth: forum unreachable, keeping %s signed in: %v", known, err)
		return known, nil
	}
	return username, err
}

func (a *Authenticator) recheck(token string) {
	if _, err := a.verify(context.Background(), token); err != nil && !errors.Is(err, ErrNotLoggedIn) {
		a.logf("auth: recheck: %v", err)
	}
	a.mu.Lock()
	if s, ok := a.sessions[token]; ok {
		s.checking = false
	}
	a.mu.Unlock()
}

func (a *Authenticator) verify(ctx context.Context, token string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, verifyTimeout)
	defer cancel()
	username, err := a.verifier.Identity(ctx, token)
	if err != nil && !errors.Is(err, ErrNotLoggedIn) {
		return "", err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if len(a.sessions) > 10000 {
		a.sessions = map[string]*session{}
	}
	a.sessions[token] = &session{username: username, confirmed: a.now()}
	return username, err
}

// Forget drops a token's record so the next request asks the forum again.
func (a *Authenticator) Forget(token string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.sessions, token)
}
