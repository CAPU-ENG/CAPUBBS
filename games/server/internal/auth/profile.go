package auth

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Avatars resolves forum avatars. The stored value is whatever the forum put
// in userinfo.icon: a path, a legacy numeric id, or empty.
type Avatars struct {
	db  *sql.DB
	ttl time.Duration

	mu    sync.Mutex
	cache map[string]avatarEntry
}

type avatarEntry struct {
	url     string
	expires time.Time
}

var legacyIconID = regexp.MustCompile(`^u?\d+$`)

func NewAvatars(db *sql.DB) *Avatars {
	return &Avatars{db: db, ttl: 5 * time.Minute, cache: map[string]avatarEntry{}}
}

// URL returns a site-relative avatar path, or "" when the user has none.
func (a *Avatars) URL(ctx context.Context, username string) string {
	if username == "" {
		return ""
	}
	now := time.Now()
	a.mu.Lock()
	if e, ok := a.cache[username]; ok && now.Before(e.expires) {
		a.mu.Unlock()
		return e.url
	}
	a.mu.Unlock()

	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	var icon sql.NullString
	err := a.db.QueryRowContext(ctx, "SELECT icon FROM userinfo WHERE username = ? LIMIT 1", username).Scan(&icon)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return ""
	}
	url := normalizeAvatar(icon.String)

	a.mu.Lock()
	if len(a.cache) > 5000 {
		a.cache = map[string]avatarEntry{}
	}
	a.cache[username] = avatarEntry{url: url, expires: now.Add(a.ttl)}
	a.mu.Unlock()
	return url
}

// normalizeAvatar mirrors the forum's own rules for turning userinfo.icon
// into a path under /bbsimg.
func normalizeAvatar(icon string) string {
	icon = strings.TrimSpace(icon)
	if icon == "" {
		return ""
	}
	if strings.HasPrefix(icon, "data:image/") {
		return ""
	}
	if i := strings.Index(icon, "//"); i == 0 || (i > 0 && strings.HasPrefix(icon, "http")) {
		// Absolute URLs are kept only for their path, as the forum does.
		if j := strings.Index(icon[i+2:], "/"); j >= 0 {
			return icon[i+2+j:]
		}
		return ""
	}
	if strings.HasPrefix(icon, "/bbsimg/") {
		return icon
	}
	if legacyIconID.MatchString(icon) {
		return "/bbsimg/i/" + icon + ".gif"
	}
	relative := strings.TrimPrefix(strings.TrimPrefix(icon, "."), "/")
	if strings.HasPrefix(relative, "bbsimg/") {
		return "/" + relative
	}
	if strings.HasPrefix(relative, "icons/") {
		return "/bbsimg/" + relative
	}
	return "/bbsimg/icons/" + relative
}
