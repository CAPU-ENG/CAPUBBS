// Package platform holds what every game shares: user-facing errors, and the
// registry that keeps room codes unique and accounts out of a second room.
package platform

import (
	"encoding/json"
	"errors"
	"fmt"
	mrand "math/rand/v2"
	"net/http"
	"slices"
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

// Registry records which game owns each room code and which rooms each account
// is in: one among the games played live, and one in each game set apart. It
// never calls out, so any lock may be held while using it.
type Registry struct {
	mu    sync.Mutex
	apart []string
	games map[string]string // code -> game
	users map[place]string  // -> code
}

// place is what an account can fill with one room. The game is "" for all
// games that share a place.
type place struct{ user, game string }

// Room is a room code together with its game.
type Room struct {
	Code string `json:"code"`
	Game string `json:"game"`
}

// NewRegistry makes an empty registry. Rooms of the games set apart may stay
// open for long and leave their players free to join another game.
func NewRegistry(apart ...string) *Registry {
	return &Registry{apart: apart, games: map[string]string{}, users: map[place]string{}}
}

func (g *Registry) place(user, game string) place {
	if slices.Contains(g.apart, game) {
		return place{user, game}
	}
	return place{user, ""}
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
	at := g.place(user, game)
	if cur, ok := g.users[at]; ok {
		return "", inRoom(cur)
	}
	code, err := g.newCode(game)
	if err != nil {
		return "", err
	}
	g.users[at] = code
	return code, nil
}

// Restore records a saved room and its members after a restart.
func (g *Registry) Restore(game, code string, users []string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.games[code] = game
	for _, u := range users {
		g.users[g.place(u, game)] = code
	}
}

// Claim puts user in a room unless another one already fills that place.
func (g *Registry) Claim(user, code string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	at := g.place(user, g.games[code])
	if cur, ok := g.users[at]; ok && cur != code {
		return inRoom(cur)
	}
	g.users[at] = code
	return nil
}

func (g *Registry) Release(user, code string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if at := g.place(user, g.games[code]); g.users[at] == code {
		delete(g.users, at)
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

// Current lists the rooms the user is in, those of games set apart last.
func (g *Registry) Current(user string) []Room {
	g.mu.Lock()
	defer g.mu.Unlock()
	rooms := []Room{}
	for _, game := range append([]string{""}, g.apart...) {
		if code, ok := g.users[place{user, game}]; ok {
			rooms = append(rooms, Room{code, g.games[code]})
		}
	}
	return rooms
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
