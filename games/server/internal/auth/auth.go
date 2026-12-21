// Package auth identifies forum users from the shared `token` cookie. It only
// reads the forum's userinfo table; signing in and out stays with the forum.
package auth

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"sync"
	"time"
)

// TokenLifetime matches the forum's $validtime (7 days).
const TokenLifetime = 7 * 24 * time.Hour

const cacheTTL = 30 * time.Second

var tokenPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,256}$`)

var ErrNotLoggedIn = errors.New("未登录")

type cached struct {
	username string
	expires  time.Time
}

type Authenticator struct {
	db    *sql.DB
	mu    sync.Mutex
	cache map[string]cached
}

func New(db *sql.DB) *Authenticator {
	return &Authenticator{db: db, cache: map[string]cached{}}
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
	now := time.Now()
	a.mu.Lock()
	if c, ok := a.cache[token]; ok && now.Before(c.expires) {
		a.mu.Unlock()
		if c.username == "" {
			return "", ErrNotLoggedIn
		}
		return c.username, nil
	}
	a.mu.Unlock()

	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	var username string
	err := a.db.QueryRowContext(ctx,
		"SELECT username FROM userinfo WHERE token = ? AND ? <= tokentime + ? LIMIT 1",
		token, now.Unix(), int64(TokenLifetime/time.Second),
	).Scan(&username)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}

	a.mu.Lock()
	if len(a.cache) > 10000 {
		a.cache = map[string]cached{}
	}
	a.cache[token] = cached{username: username, expires: now.Add(cacheTTL)}
	a.mu.Unlock()
	if username == "" {
		return "", ErrNotLoggedIn
	}
	return username, nil
}
