// Package platform holds what every game shares: user-facing errors, and the
// registry that keeps room codes unique and accounts in one room at a time.
package platform

import (
	"encoding/json"
	"errors"
	"fmt"
	mrand "math/rand/v2"
	"net/http"
	"strconv"
	"strings"
	"sync"
)

// Error is a user-facing failure with an HTTP status.
type Error struct {
	Status int
	Msg    string
}

func (e *Error) Error() string { return e.Msg }

func Errorf(status int, format string, args ...any) *Error {
	return &Error{Status: status, Msg: fmt.Sprintf(format, args...)}
}

// AsError unwraps a user-facing error for HTTP responses.
func AsError(err error) (*Error, bool) {
	var e *Error
	ok := errors.As(err, &e)
	return e, ok
}

const (
	firstCode = 1000
	codeCount = 9000
	// Far above any real load; it keeps finding a free code quick.
	maxRooms = codeCount / 2
)

// Registry records which game owns each room code and which room each account
// is in. It never calls out, so any lock may be held while using it.
type Registry struct {
	mu    sync.Mutex
	games map[string]string // code -> game
	users map[string]string // username -> code
}

func NewRegistry() *Registry {
	return &Registry{games: map[string]string{}, users: map[string]string{}}
}

func inRoom(code string) *Error {
	return Errorf(http.StatusConflict, "你已在房间 %s 中", code)
}

// NewCode reserves an unused 4-digit room code for a game.
func (g *Registry) NewCode(game string) (string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.newCode(game)
}

func (g *Registry) newCode(game string) (string, error) {
	if len(g.games) >= maxRooms {
		return "", Errorf(http.StatusServiceUnavailable, "房间已满，请稍后再试")
	}
	for {
		code := strconv.Itoa(firstCode + mrand.IntN(codeCount))
		if _, taken := g.games[code]; !taken {
			g.games[code] = game
			return code, nil
		}
	}
}

// Open reserves a new code and puts its creator in the room.
func (g *Registry) Open(game, user string) (string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if cur, ok := g.users[user]; ok {
		return "", inRoom(cur)
	}
	code, err := g.newCode(game)
	if err != nil {
		return "", err
	}
	g.users[user] = code
	return code, nil
}

// Restore records a saved room and its members after a restart.
func (g *Registry) Restore(game, code string, users []string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.games[code] = game
	for _, u := range users {
		g.users[u] = code
	}
}

// Claim puts user in a room unless they are already in another one.
func (g *Registry) Claim(user, code string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	if cur, ok := g.users[user]; ok && cur != code {
		return inRoom(cur)
	}
	g.users[user] = code
	return nil
}

func (g *Registry) Release(user, code string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.users[user] == code {
		delete(g.users, user)
	}
}

// Close frees a code and everyone still in the room. Drop every other record
// of the room first: the code may be handed out again at once.
func (g *Registry) Close(code string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	delete(g.games, code)
	for u, c := range g.users {
		if c == code {
			delete(g.users, u)
		}
	}
}

// Current returns the room the user is in and its game, or two empty strings.
func (g *Registry) Current(user string) (code, game string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	code = g.users[user]
	return code, g.games[code]
}

// NormalizeCode trims a room code; it returns "" when malformed.
func NormalizeCode(code string) string {
	code = strings.TrimSpace(code)
	if len(code) != 4 {
		return ""
	}
	for _, c := range code {
		if c < '0' || c > '9' {
			return ""
		}
	}
	return code
}

// Send puts msg in a one-message mailbox, replacing an unread older message.
func Send(c chan []byte, msg []byte) {
	select {
	case <-c:
	default:
	}
	select {
	case c <- msg:
	default:
	}
}

// GoneMessage tells a client that the room is no longer open to it.
func GoneMessage(reason string) []byte {
	b, _ := json.Marshal(map[string]string{"type": "gone", "reason": reason})
	return b
}

// StateMessage carries a viewer's room state.
func StateMessage(room any) []byte {
	b, _ := json.Marshal(map[string]any{"type": "state", "room": room})
	return b
}
