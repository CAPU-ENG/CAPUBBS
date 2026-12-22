package auth

import (
	"context"
	"regexp"
	"strings"
	"sync"
	"time"
)

// IconSource supplies a user's stored avatar value.
type IconSource interface {
	Icon(ctx context.Context, username string) (string, error)
}

// Avatars resolves forum avatars. The stored value is whatever the forum put
// in userinfo.icon: a path, a legacy numeric id, or empty.
type Avatars struct {
	source IconSource
	ttl    time.Duration

	mu    sync.Mutex
	cache map[string]avatarEntry
}

type avatarEntry struct {
	url     string
	expires time.Time
}

var legacyIconID = regexp.MustCompile(`^u?\d+$`)

func NewAvatars(source IconSource) *Avatars {
	return &Avatars{source: source, ttl: 10 * time.Minute, cache: map[string]avatarEntry{}}
}

// URL returns a site-relative avatar path, or "" when the user has none.
func (a *Avatars) URL(ctx context.Context, username string) string {
	if username == "" {
		return ""
	}
	now := time.Now()
	a.mu.Lock()
	known, ok := a.cache[username]
	a.mu.Unlock()
	if ok && now.Before(known.expires) {
		return known.url
	}

	icon, err := a.source.Icon(ctx, username)
	if err != nil {
		// The last known avatar is better than none.
		return known.url
	}
	url := normalizeAvatar(icon)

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
