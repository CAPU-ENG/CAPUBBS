// Package angel runs 国王与天使 rooms: everyone writes a wish, the host deals
// them out so that nobody gets their own, and the room closes shortly after
// the last player has confirmed receiving theirs.
package angel

import (
	"context"
	"crypto/rand"
	"encoding/csv"
	"encoding/json"
	"io"
	mrand "math/rand/v2"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"capubbs/games/internal/platform"
	"capubbs/games/internal/store"
)

const (
	GameID     = "angel"
	MinPlayers = 3
	MaxPlayers = 20
	// MaxWish is the longest wish, in characters.
	MaxWish = 200

	// WaitLimit closes a room whose wishes were not dealt in time, counted from
	// its creation whatever happens in it.
	WaitLimit = 24 * time.Hour
	// OpenAfterConfirm is how long the dealt wishes stay available once every
	// player has confirmed the one they received.
	OpenAfterConfirm = 10 * time.Minute
)

var (
	errNoRoom  = platform.Errorf(http.StatusNotFound, "房间不存在")
	errNotIn   = platform.Errorf(http.StatusForbidden, "你不在该房间中")
	errNotHost = platform.Errorf(http.StatusForbidden, "只有房主可以进行此操作")
	errDrawn   = platform.Errorf(http.StatusConflict, "愿望已分配")
)

// AvatarResolver supplies forum avatars; lookups happen outside the lock.
type AvatarResolver interface {
	URL(ctx context.Context, username string) string
}

// Persister is the subset of the store the rooms need.
type Persister interface {
	SaveRoom(game, code string, state []byte)
	DeleteRoom(code string)
	SaveMatch(ctx context.Context, game, room string, startedAt, finishedAt time.Time, players []store.MatchPlayer, record []byte) error
}

type player struct {
	Username string `json:"username"`
	Avatar   string `json:"avatar,omitempty"`
	Wish     string `json:"wish"`
	// King is the index of the player whose wish this one received.
	King int `json:"king"`
	// Confirmed says that this player acknowledged the wish they received.
	Confirmed bool `json:"confirmed,omitempty"`
	// Left marks someone who quit after the draw; they may come back.
	Left bool `json:"left,omitempty"`
}

// room is saved as is; everything needed after a restart is exported.
type room struct {
	Code      string    `json:"code"`
	Host      string    `json:"host"`
	Players   []player  `json:"players"`
	Drawn     bool      `json:"drawn"`
	CreatedAt time.Time `json:"createdAt"`
	// ExpiresAt is zero while a drawn room waits for confirmations.
	ExpiresAt time.Time `json:"expiresAt"`

	subs map[*Sub]struct{}
}

// Sub is one live connection. C carries the latest encoded message.
type Sub struct {
	room *room
	user string
	C    chan []byte
}

// Manager owns every room under one lock: rooms are small and rarely touched.
type Manager struct {
	mu      sync.Mutex
	rooms   map[string]*room
	reg     *platform.Registry
	avatars AvatarResolver
	persist Persister
	logf    func(string, ...any)
	now     func() time.Time
}

func NewManager(reg *platform.Registry, avatars AvatarResolver, persist Persister, logf func(string, ...any)) *Manager {
	return &Manager{rooms: map[string]*room{}, reg: reg, avatars: avatars, persist: persist, logf: logf, now: time.Now}
}

func (m *Manager) avatar(user string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	return m.avatars.URL(ctx, user)
}

// find returns the index of someone currently in the room, or -1.
func (r *room) find(user string) int {
	return slices.IndexFunc(r.Players, func(p player) bool { return p.Username == user && !p.Left })
}

func (m *Manager) Create(user string) (string, error) {
	avatar := m.avatar(user)
	code, err := m.reg.Open(GameID, user)
	if err != nil {
		return "", err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	now := m.now()
	r := &room{
		Code:      code,
		Host:      user,
		Players:   []player{{Username: user, Avatar: avatar}},
		CreatedAt: now,
		ExpiresAt: now.Add(WaitLimit),
		subs:      map[*Sub]struct{}{},
	}
	m.rooms[code] = r
	m.save(r)
	return code, nil
}

// open returns a room that has not run out of time. Call it with m.mu held.
func (m *Manager) open(code string) (*room, error) {
	r := m.rooms[platform.NormalizeCode(code)]
	if r == nil {
		return nil, errNoRoom
	}
	if m.expire(r) {
		return nil, errNoRoom
	}
	return r, nil
}

// enter returns an open room the user is in, with their index.
func (m *Manager) enter(user, code string) (*room, int, error) {
	r, err := m.open(code)
	if err != nil {
		return nil, -1, err
	}
	i := r.find(user)
	if i < 0 {
		return nil, -1, errNotIn
	}
	return r, i, nil
}

// changed saves a member's action and shows it to everyone.
func (m *Manager) changed(r *room) {
	m.save(r)
	m.broadcast(r)
}

func (m *Manager) Join(user, code string) error {
	code = platform.NormalizeCode(code)
	avatar := m.avatar(user)
	m.mu.Lock()
	defer m.mu.Unlock()
	r, err := m.open(code)
	if err != nil {
		return err
	}
	if r.find(user) >= 0 {
		return nil
	}
	back := slices.IndexFunc(r.Players, func(p player) bool { return p.Username == user })
	switch {
	case back >= 0:
	case r.Drawn:
		return errDrawn
	case len(r.Players) >= MaxPlayers:
		return platform.Errorf(http.StatusConflict, "房间已满")
	}
	if err := m.reg.Claim(user, code); err != nil {
		return err
	}
	if back >= 0 {
		r.Players[back].Left = false
	} else {
		r.Players = append(r.Players, player{Username: user, Avatar: avatar})
	}
	m.changed(r)
	return nil
}

// drop takes a player out of a room that is still collecting wishes.
func (m *Manager) drop(r *room, i int, reason string) {
	user := r.Players[i].Username
	r.Players = slices.Delete(r.Players, i, i+1)
	m.disconnect(r, user, reason)
	m.reg.Release(user, r.Code)
}

func (m *Manager) Leave(user, code string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	r, i, err := m.enter(user, code)
	if err != nil {
		return err
	}
	if r.Drawn {
		// The deal stands: the seat and the host role wait for their owner, so
		// the summary never passes to somebody else.
		r.Players[i].Left = true
		m.disconnect(r, user, "left")
		m.reg.Release(user, r.Code)
	} else {
		m.drop(r, i, "left")
		if len(r.Players) == 0 {
			m.dissolve(r, "empty")
			return nil
		}
		if r.Host == user {
			r.Host = r.Players[0].Username
		}
	}
	m.changed(r)
	return nil
}

// Remove lets the host take out someone who keeps the others waiting.
func (m *Manager) Remove(user, code, target string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	r, _, err := m.enter(user, code)
	if err != nil {
		return err
	}
	if r.Host != user {
		return errNotHost
	}
	if r.Drawn {
		return errDrawn
	}
	i := r.find(target)
	if i < 0 || target == user {
		return platform.Errorf(http.StatusBadRequest, "只能移出房间内的其他玩家")
	}
	m.drop(r, i, "removed")
	m.changed(r)
	return nil
}

func (m *Manager) Dissolve(user, code string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	r, _, err := m.enter(user, code)
	if err != nil {
		return err
	}
	if r.Host != user {
		return errNotHost
	}
	m.dissolve(r, "dissolved")
	return nil
}

// Wish writes or rewrites the player's wish until the draw.
func (m *Manager) Wish(user, code, wish string) error {
	wish = strings.TrimSpace(strings.ReplaceAll(wish, "\r\n", "\n"))
	if wish == "" {
		return platform.Errorf(http.StatusBadRequest, "请写下愿望")
	}
	if utf8.RuneCountInString(wish) > MaxWish {
		return platform.Errorf(http.StatusBadRequest, "愿望最多 %d 字", MaxWish)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	r, i, err := m.enter(user, code)
	if err != nil {
		return err
	}
	if r.Drawn {
		return errDrawn
	}
	r.Players[i].Wish = wish
	m.changed(r)
	return nil
}

// Draw deals every wish to somebody other than its author.
func (m *Manager) Draw(user, code string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	r, _, err := m.enter(user, code)
	if err != nil {
		return err
	}
	if r.Host != user {
		return errNotHost
	}
	if r.Drawn {
		return errDrawn
	}
	if len(r.Players) < MinPlayers {
		return platform.Errorf(http.StatusConflict, "至少需要 %d 人", MinPlayers)
	}
	for _, p := range r.Players {
		if p.Wish == "" {
			return platform.Errorf(http.StatusConflict, "还有人未许愿")
		}
	}
	for i, king := range deal(len(r.Players)) {
		r.Players[i].King = king
	}
	r.Drawn = true
	r.ExpiresAt = time.Time{}
	m.changed(r)
	m.record(r)
	return nil
}

// Confirm is a player acknowledging the wish they received. The last one to do
// so, whether the others are still here or not, starts the clock.
func (m *Manager) Confirm(user, code string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	r, i, err := m.enter(user, code)
	if err != nil {
		return err
	}
	if !r.Drawn {
		return platform.Errorf(http.StatusConflict, "愿望尚未分配")
	}
	if r.Players[i].Confirmed {
		return nil
	}
	r.Players[i].Confirmed = true
	if r.unconfirmed() == 0 {
		r.ExpiresAt = m.now().Add(OpenAfterConfirm)
	}
	m.changed(r)
	return nil
}

// unconfirmed counts the players who have yet to confirm.
func (r *room) unconfirmed() int {
	n := 0
	for _, p := range r.Players {
		if !p.Confirmed {
			n++
		}
	}
	return n
}

// dealRecord is one line of the permanent record: whose wish went to whom.
type dealRecord struct {
	King  string `json:"king"`
	Wish  string `json:"wish"`
	Angel string `json:"angel"`
}

// deals lists every wish with its author and receiver, in joining order.
func (r *room) deals() []dealRecord {
	out := make([]dealRecord, len(r.Players))
	for i, p := range r.Players {
		out[i].King, out[i].Wish = p.Username, p.Wish
		out[p.King].Angel = p.Username
	}
	return out
}

// record keeps the finished deal for good; the room itself is deleted later.
// There are no scores, so every player is stored with score and rank 0.
func (m *Manager) record(r *room) {
	drawnAt, startedAt, code := m.now(), r.CreatedAt, r.Code
	if startedAt.IsZero() { // saved before rooms carried their creation time
		startedAt = drawnAt
	}
	players := make([]store.MatchPlayer, len(r.Players))
	for i, p := range r.Players {
		players[i].Username = p.Username
	}
	record, _ := json.Marshal(map[string]any{"host": r.Host, "deals": r.deals()})
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := m.persist.SaveMatch(ctx, GameID, code, startedAt, drawnAt, players, record); err != nil {
			m.logf("save match %s: %v", code, err)
		}
	}()
}

// deal returns a random permutation of n >= 2 with no element in its own
// place. Reshuffling until one fits keeps every such deal equally likely, and
// takes about three tries whatever n is.
func deal(n int) []int {
	var seed [32]byte
	_, _ = rand.Read(seed[:])
	rng := mrand.New(mrand.NewChaCha8(seed))
	for {
		p := rng.Perm(n)
		if !slices.ContainsFunc(p, func(i int) bool { return p[i] == i }) {
			return p
		}
	}
}

// WriteCSV writes who wished what and who received it, for the host only.
func (m *Manager) WriteCSV(user, code string, w io.Writer) error {
	m.mu.Lock()
	r, _, err := m.enter(user, code)
	if err == nil && r.Host != user {
		err = errNotHost
	}
	if err == nil && !r.Drawn {
		err = platform.Errorf(http.StatusConflict, "愿望尚未分配")
	}
	if err != nil {
		m.mu.Unlock()
		return err
	}
	rows := [][]string{{"国王", "愿望", "天使"}}
	for _, d := range r.deals() {
		rows = append(rows, []string{cell(d.King), cell(d.Wish), cell(d.Angel)})
	}
	m.mu.Unlock()

	// Excel reads the file as UTF-8 only with a byte order mark.
	if _, err := io.WriteString(w, "\ufeff"); err != nil {
		return err
	}
	out := csv.NewWriter(w)
	out.UseCRLF = true
	return out.WriteAll(rows)
}

// cell keeps spreadsheets from running player-written text as a formula.
func cell(s string) string {
	if s != "" && strings.ContainsRune("=+-@\t\r", rune(s[0])) {
		return "'" + s
	}
	return s
}

type PlayerView struct {
	Username string `json:"username"`
	Avatar   string `json:"avatar,omitempty"`
	Ready    bool   `json:"ready"`
	Online   bool   `json:"online"`
	// Confirmed says that they acknowledged the wish they received.
	Confirmed bool `json:"confirmed"`
}

type KingView struct {
	Username string `json:"username"`
	Avatar   string `json:"avatar,omitempty"`
	Wish     string `json:"wish"`
}

// View is what one viewer may see: their own wish and, after the draw, the
// one they received. Nobody, the host included, is shown any other wish.
type View struct {
	Code       string       `json:"code"`
	Host       string       `json:"host"`
	You        string       `json:"you"`
	Players    []PlayerView `json:"players"`
	MinPlayers int          `json:"minPlayers"`
	MaxPlayers int          `json:"maxPlayers"`
	MaxWish    int          `json:"maxWish"`
	Wish       string       `json:"wish"`
	Drawn      bool         `json:"drawn"`
	King       *KingView    `json:"king"`
	// Confirmed says whether the viewer confirmed the received wish,
	// Unconfirmed how many players have yet to.
	Confirmed   bool `json:"confirmed"`
	Unconfirmed int  `json:"unconfirmed"`
	// ExpiresAt is when a drawn room closes, 0 while that is not settled.
	ExpiresAt int64 `json:"expiresAt"`
	ServerNow int64 `json:"serverNow"`
}

func (m *Manager) view(r *room, i int) *View {
	me := r.Players[i]
	v := &View{
		Code: r.Code, Host: r.Host, You: me.Username, Wish: me.Wish, Drawn: r.Drawn,
		MinPlayers: MinPlayers, MaxPlayers: MaxPlayers, MaxWish: MaxWish,
		ServerNow: m.now().UnixMilli(),
	}
	online := map[string]bool{}
	for s := range r.subs {
		online[s.user] = true
	}
	for _, p := range r.Players {
		v.Players = append(v.Players, PlayerView{Username: p.Username, Avatar: p.Avatar, Ready: p.Wish != "", Online: online[p.Username], Confirmed: p.Confirmed})
	}
	if r.Drawn {
		king := r.Players[me.King]
		v.King = &KingView{Username: king.Username, Avatar: king.Avatar, Wish: king.Wish}
		v.Confirmed, v.Unconfirmed = me.Confirmed, r.unconfirmed()
		if !r.ExpiresAt.IsZero() {
			v.ExpiresAt = r.ExpiresAt.UnixMilli()
		}
	}
	return v
}

func (m *Manager) View(user, code string) (*View, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	r, i, err := m.enter(user, code)
	if err != nil {
		return nil, err
	}
	return m.view(r, i), nil
}

func (m *Manager) Subscribe(user, code string) (*Sub, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	r, _, err := m.enter(user, code)
	if err != nil {
		return nil, err
	}
	s := &Sub{room: r, user: user, C: make(chan []byte, 1)}
	r.subs[s] = struct{}{}
	m.broadcast(r)
	return s, nil
}

func (m *Manager) Unsubscribe(s *Sub) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := s.room.subs[s]; !ok {
		return
	}
	delete(s.room.subs, s)
	m.broadcast(s.room)
}

func (m *Manager) broadcast(r *room) {
	for s := range r.subs {
		platform.Send(s.C, platform.StateMessage(m.view(r, r.find(s.user))))
	}
}

func (m *Manager) disconnect(r *room, user, reason string) {
	for s := range r.subs {
		if s.user == user {
			platform.Send(s.C, platform.GoneMessage(reason))
			close(s.C)
			delete(r.subs, s)
		}
	}
}

func (m *Manager) dissolve(r *room, reason string) {
	for _, p := range r.Players {
		m.disconnect(r, p.Username, reason)
	}
	delete(m.rooms, r.Code)
	m.persist.DeleteRoom(r.Code)
	m.reg.Close(r.Code)
}

// expire dissolves a room whose time is up.
func (m *Manager) expire(r *room) bool {
	if r.ExpiresAt.IsZero() || m.now().Before(r.ExpiresAt) {
		return false
	}
	if r.Drawn {
		m.dissolve(r, "expired")
	} else {
		m.dissolve(r, "stale")
	}
	return true
}

// RunJanitor closes rooms as their time runs out.
func (m *Manager) RunJanitor(ctx context.Context) {
	t := time.NewTicker(time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		m.sweep()
	}
}

func (m *Manager) sweep() {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, r := range m.rooms {
		m.expire(r)
	}
}

func (m *Manager) save(r *room) {
	b, err := json.Marshal(r)
	if err != nil {
		m.logf("snapshot %s: %v", r.Code, err)
		return
	}
	m.persist.SaveRoom(GameID, r.Code, b)
}

// Restore loads saved rooms after a restart.
func (m *Manager) Restore(rows []store.RoomRow) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, row := range rows {
		r := &room{subs: map[*Sub]struct{}{}}
		if err := json.Unmarshal(row.State, r); err != nil {
			m.logf("restore %s: %v", row.Code, err)
			continue
		}
		if !r.Drawn {
			// Rooms saved while waiting was limited to minutes get the full time.
			if r.CreatedAt.IsZero() {
				r.CreatedAt = m.now()
			}
			r.ExpiresAt = r.CreatedAt.Add(WaitLimit)
		}
		var users []string
		for _, p := range r.Players {
			if !p.Left {
				users = append(users, p.Username)
			}
		}
		m.rooms[r.Code] = r
		m.reg.Restore(GameID, r.Code, users)
	}
}
