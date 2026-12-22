// Package rooms runs 只言片语 rooms: membership, host, phase clocks, pausing,
// per-viewer state and live updates. Each room is guarded by its own mutex;
// lock order is always room before manager.
package rooms

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	mrand "math/rand/v2"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"capubbs/games/internal/cards"
	"capubbs/games/internal/dixit"
	"capubbs/games/internal/store"
)

const GameID = "dixit"

// Error is a user-facing failure with an HTTP status.
type Error struct {
	Status int
	Msg    string
}

func (e *Error) Error() string { return e.Msg }

func errf(status int, format string, args ...any) *Error {
	return &Error{Status: status, Msg: fmt.Sprintf(format, args...)}
}

var (
	errNoRoom   = errf(http.StatusNotFound, "房间不存在")
	errNotIn    = errf(http.StatusForbidden, "你不在该房间中")
	errNotHost  = errf(http.StatusForbidden, "只有房主可以进行此操作")
	errNotSeat  = errf(http.StatusForbidden, "你不是本局玩家")
	errNotLobby = errf(http.StatusConflict, "游戏已开始")
	errNotPlay  = errf(http.StatusConflict, "游戏未在进行中")
)

// AvatarResolver supplies forum avatars; lookups happen outside room locks.
type AvatarResolver interface {
	URL(ctx context.Context, username string) string
}

// Persister is the subset of the store the rooms need.
type Persister interface {
	SaveRoom(code string, state []byte)
	DeleteRoom(code string)
	SaveMatch(ctx context.Context, game, room string, startedAt, finishedAt time.Time, players []store.MatchPlayer, record []byte) error
}

type Manager struct {
	mu       sync.Mutex
	rooms    map[string]*Room
	userRoom map[string]string

	deck      *cards.Catalogue
	avatars   AvatarResolver
	persist   Persister
	idle      time.Duration
	allowBots bool
	logf      func(string, ...any)
}

func NewManager(deck *cards.Catalogue, avatars AvatarResolver, persist Persister, idle time.Duration, allowBots bool, logf func(string, ...any)) *Manager {
	return &Manager{
		rooms:     map[string]*Room{},
		userRoom:  map[string]string{},
		deck:      deck,
		avatars:   avatars,
		persist:   persist,
		idle:      idle,
		allowBots: allowBots,
		logf:      logf,
	}
}

// avatar looks up a forum avatar. Call it before taking a room lock.
func (m *Manager) avatar(user string) string {
	if m.avatars == nil {
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	return m.avatars.URL(ctx, user)
}

// Assets exposes the deck's artwork URLs.
func (m *Manager) Assets() map[string]string { return m.deck.Assets() }

// AllowBots reports whether development bots may be added.
func (m *Manager) AllowBots() bool { return m.allowBots }

func newRng() *mrand.Rand {
	var seed [32]byte
	_, _ = rand.Read(seed[:])
	return mrand.New(mrand.NewChaCha8(seed))
}

const (
	firstCode = 1000
	codeCount = 9000
	// Far above any real load; it keeps finding a free code quick.
	maxRooms = codeCount / 2
)

// freeCode picks an unused 4-digit room code. Call it with m.mu held.
func (m *Manager) freeCode() (string, error) {
	if len(m.rooms) >= maxRooms {
		return "", errf(http.StatusServiceUnavailable, "房间已满，请稍后再试")
	}
	for {
		code := strconv.Itoa(firstCode + mrand.IntN(codeCount))
		if m.rooms[code] == nil {
			return code, nil
		}
	}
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

// CurrentRoom returns the code of the room the user is in, if any.
func (m *Manager) CurrentRoom(user string) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.userRoom[user]
}

func (m *Manager) room(code string) *Room {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.rooms[NormalizeCode(code)]
}

// reserve binds user to code unless they are already in another room.
func (m *Manager) reserve(user, code string) *Error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if cur, ok := m.userRoom[user]; ok && cur != code {
		return errf(http.StatusConflict, "你已在房间 %s 中", cur)
	}
	m.userRoom[user] = code
	return nil
}

func (m *Manager) release(user, code string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.userRoom[user] == code {
		delete(m.userRoom, user)
	}
}

func (m *Manager) Create(user string) (string, error) {
	m.mu.Lock()
	if cur, ok := m.userRoom[user]; ok {
		m.mu.Unlock()
		return "", errf(http.StatusConflict, "你已在房间 %s 中", cur)
	}
	now := time.Now()
	m.mu.Unlock()
	avatar := m.avatar(user)
	m.mu.Lock()
	if cur, ok := m.userRoom[user]; ok {
		m.mu.Unlock()
		return "", errf(http.StatusConflict, "你已在房间 %s 中", cur)
	}
	code, err := m.freeCode()
	if err != nil {
		m.mu.Unlock()
		return "", err
	}
	r := &Room{
		mgr:        m,
		rng:        newRng(),
		subs:       map[*Sub]struct{}{},
		Code:       code,
		Host:       user,
		Status:     StatusLobby,
		Settings:   dixit.DefaultSettings(),
		Members:    []Member{{Username: user, Role: RolePlayer, Avatar: avatar}},
		CreatedAt:  now,
		lastActive: now,
	}
	r.resetHostClock()
	m.rooms[code] = r
	m.userRoom[user] = code
	m.mu.Unlock()

	r.mu.Lock()
	r.Slots[0] = user
	r.save()
	r.mu.Unlock()
	return code, nil
}

// do runs fn on a room under its lock, then settles clocks, saves and
// broadcasts.
// do runs one request by user against a room, then settles, saves and
// broadcasts it.
func (m *Manager) do(user, code string, fn func(r *Room) error) error {
	r := m.room(code)
	if r == nil {
		return errNoRoom
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.dissolved {
		return errNoRoom
	}
	if err := fn(r); err != nil {
		return err
	}
	if r.dissolved {
		return nil
	}
	r.lastActive = time.Now()
	r.applyAutoSettings()
	r.settle()
	r.noteActivity(user)
	r.save()
	r.broadcast()
	return nil
}

func (m *Manager) Join(user, code string) error {
	code = NormalizeCode(code)
	if m.room(code) == nil {
		return errNoRoom
	}
	if err := m.reserve(user, code); err != nil {
		return err
	}
	avatar := m.avatar(user)
	err := m.do(user, code, func(r *Room) error { return r.join(user, avatar) })
	if err != nil {
		m.release(user, code)
	}
	return err
}

func (m *Manager) Leave(user, code string) error {
	return m.do(user, code, func(r *Room) error { return r.leave(user) })
}

func (m *Manager) Dissolve(user, code string) error {
	return m.do(user, code, func(r *Room) error {
		if r.Host != user {
			return errNotHost
		}
		r.dissolve("dissolved")
		return nil
	})
}

func (m *Manager) Transfer(user, code, to string) error {
	return m.do(user, code, func(r *Room) error {
		if r.Host != user {
			return errNotHost
		}
		i := r.member(to)
		if i < 0 || to == user {
			return errf(http.StatusBadRequest, "只能转让给房间内的其他成员")
		}
		if r.Members[i].Role != RolePlayer {
			return errf(http.StatusBadRequest, "只能转让给玩家")
		}
		r.Host = to
		return nil
	})
}

func (m *Manager) UpdateSettings(user, code string, s dixit.Settings) error {
	return m.do(user, code, func(r *Room) error {
		if r.Host != user {
			return errNotHost
		}
		if r.Status != StatusLobby {
			return errNotLobby
		}
		if err := s.Validate(); err != nil {
			return errf(http.StatusBadRequest, "%s", err.Error())
		}
		// Once the host decides about naming two cards, stop overriding it.
		if s.DoubleVote != r.Settings.DoubleVote {
			r.doubleVoteSet = true
		}
		r.Settings = s
		return nil
	})
}

func (m *Manager) AddBot(user, code string) error {
	return m.do(user, code, func(r *Room) error { return r.addBot(user) })
}

func (m *Manager) RemoveBot(user, code, name string) error {
	return m.do(user, code, func(r *Room) error { return r.removeBot(user, name) })
}

// Sit moves a player to a free place at the table.
func (m *Manager) Sit(user, code string, slot int) error {
	return m.do(user, code, func(r *Room) error { return r.sit(user, slot) })
}

func (m *Manager) Start(user, code string) error {
	return m.do(user, code, func(r *Room) error { return r.start(user) })
}

func (m *Manager) Story(user, code, card, clue string) error {
	return m.do(user, code, func(r *Room) error {
		return r.act(user, func(g *dixit.Game, seat int) error { return g.Story(seat, card, clue) })
	})
}

func (m *Manager) Submit(user, code string, cardIDs []string) error {
	return m.do(user, code, func(r *Room) error {
		return r.act(user, func(g *dixit.Game, seat int) error { return g.Submit(seat, cardIDs) })
	})
}

func (m *Manager) Vote(user, code string, cardIDs []string) error {
	return m.do(user, code, func(r *Room) error {
		return r.act(user, func(g *dixit.Game, seat int) error { return g.Vote(seat, cardIDs) })
	})
}

// Next marks a player ready for the next turn; it starts once everyone is.
func (m *Manager) Next(user, code string) error {
	return m.do(user, code, func(r *Room) error {
		return r.act(user, func(g *dixit.Game, seat int) error { return g.ReadyNext(seat) })
	})
}

// Reset returns a finished room to the lobby (host only).
func (m *Manager) Reset(user, code string) error {
	return m.do(user, code, func(r *Room) error {
		if r.Host != user {
			return errNotHost
		}
		if r.Status != StatusFinished {
			return errf(http.StatusConflict, "本局尚未结束")
		}
		r.toLobby()
		return nil
	})
}

func (m *Manager) View(user, code string) (*View, error) {
	r := m.room(code)
	if r == nil {
		return nil, errNoRoom
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.dissolved {
		return nil, errNoRoom
	}
	if r.member(user) < 0 {
		return nil, errNotIn
	}
	return r.view(user), nil
}

// Subscribe registers a live connection for a member.
func (m *Manager) Subscribe(user, code string) (*Sub, error) {
	r := m.room(code)
	if r == nil {
		return nil, errNoRoom
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.dissolved {
		return nil, errNoRoom
	}
	if r.member(user) < 0 {
		return nil, errNotIn
	}
	s := &Sub{room: r, user: user, C: make(chan []byte, 1)}
	r.subs[s] = struct{}{}
	r.lastActive = time.Now()
	r.broadcast()
	return s, nil
}

func (m *Manager) Unsubscribe(s *Sub) {
	r := s.room
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.subs[s]; !ok {
		return
	}
	delete(r.subs, s)
	r.lastActive = time.Now()
	if !r.dissolved {
		r.broadcast()
	}
}

// Restore loads saved rooms after a restart.
func (m *Manager) Restore(rows []store.RoomRow) {
	for _, row := range rows {
		var snap snapshot
		if err := json.Unmarshal(row.State, &snap); err != nil {
			m.logf("restore %s: %v", row.Code, err)
			continue
		}
		r := fromSnapshot(m, snap)
		if len(r.Members) == 0 {
			m.persist.DeleteRoom(r.Code)
			continue
		}
		m.mu.Lock()
		renamed := false
		if NormalizeCode(r.Code) == "" {
			// Rooms from before 4-digit codes get a new one.
			code, err := m.freeCode()
			if err != nil {
				m.mu.Unlock()
				m.logf("restore %s: %v", r.Code, err)
				continue
			}
			m.logf("restore: room %s is now %s", r.Code, code)
			m.persist.DeleteRoom(r.Code)
			r.Code, renamed = code, true
		}
		m.rooms[r.Code] = r
		for _, mem := range r.Members {
			if !mem.Bot {
				m.userRoom[mem.Username] = r.Code
			}
		}
		m.mu.Unlock()
		r.mu.Lock()
		r.resumeClock()
		if renamed {
			r.save()
		}
		r.mu.Unlock()
	}
}

// RunJanitor closes rooms nobody has had open for the idle period, and
// waiting rooms whose host has done nothing for HostIdleLimit.
func (m *Manager) RunJanitor(ctx context.Context) {
	t := time.NewTicker(15 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		m.sweep(time.Now())
	}
}

func (m *Manager) sweep(now time.Time) {
	m.mu.Lock()
	rooms := make([]*Room, 0, len(m.rooms))
	for _, r := range m.rooms {
		rooms = append(rooms, r)
	}
	m.mu.Unlock()
	for _, r := range rooms {
		r.mu.Lock()
		switch {
		case r.dissolved:
		case r.hostIdle(now):
			r.dissolve("hostIdle")
		case len(r.subs) == 0 && now.Sub(r.lastActive) > m.idle:
			r.dissolve("idle")
		}
		r.mu.Unlock()
	}
}

// Stop halts every room clock (used on shutdown after the final save).
func (m *Manager) Stop() {
	m.mu.Lock()
	rooms := slices.Collect(func(yield func(*Room) bool) {
		for _, r := range m.rooms {
			if !yield(r) {
				return
			}
		}
	})
	m.mu.Unlock()
	for _, r := range rooms {
		r.mu.Lock()
		r.stopTimer()
		r.mu.Unlock()
	}
}
