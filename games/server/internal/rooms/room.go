package rooms

import (
	"context"
	"encoding/json"
	"fmt"
	mrand "math/rand/v2"
	"net/http"
	"slices"
	"sync"
	"time"

	"capubbs/games/internal/dixit"
	"capubbs/games/internal/platform"
	"capubbs/games/internal/store"
)

type Status string

const (
	StatusLobby    Status = "lobby"
	StatusPlaying  Status = "playing"
	StatusFinished Status = "finished"
)

type Role string

const (
	RolePlayer    Role = "player"
	RoleSpectator Role = "spectator"
)

// Member is someone currently in the room. A player who quits a running match
// stops being a member but keeps their seat (marked Left) for resuming.
type Member struct {
	Username string `json:"username"`
	Role     Role   `json:"role"`
	Avatar   string `json:"avatar,omitempty"`
	// Bot marks a seat the server plays, available in development only.
	Bot bool `json:"bot,omitempty"`
}

// Sub is one live connection. C carries the latest encoded message; older
// unread messages are dropped.
type Sub struct {
	room *Room
	user string
	C    chan []byte
}

// SlotCount is the number of places around the table; players pick one.
const SlotCount = dixit.MaxPlayers

type Room struct {
	mgr *Manager
	mu  sync.Mutex
	rng *mrand.Rand

	// Slots holds the username sitting in each place, "" when free.
	Slots     [SlotCount]string
	Code      string
	Host      string
	Status    Status
	Settings  dixit.Settings
	Members   []Member
	Game      *dixit.Game
	CreatedAt time.Time
	StartedAt time.Time
	// Kicked lists people the host took out. They may come back while the room
	// is in the lobby, but not once a match has started, not even to watch.
	Kicked []string
	// Avatars keeps the pictures of everyone in the match, so that players who
	// left still have one on the results.
	Avatars map[string]string

	// Phase clock. phaseKey identifies the phase the deadline belongs to.
	// doubleVoteSet records that the host chose for themselves.
	doubleVoteSet bool
	phaseKey      string
	deadline      time.Time
	Paused        bool
	remaining     time.Duration

	timer      *time.Timer
	botTimer   *time.Timer
	timerGen   int
	subs       map[*Sub]struct{}
	lastActive time.Time
	// Host-idle clock: restarted when the host acts, the host changes or the
	// room enters a new status. Lobby and finished rooms close once it runs out.
	hostSince  time.Time
	idleHost   string
	idleStatus Status
	dissolved  bool
}

func (r *Room) member(user string) int {
	for i, m := range r.Members {
		if m.Username == user {
			return i
		}
	}
	return -1
}

func (r *Room) slotOf(user string) int {
	for i, name := range r.Slots {
		if name == user && name != "" {
			return i
		}
	}
	return -1
}

func (r *Room) takeSlot(user string) bool {
	if r.slotOf(user) >= 0 {
		return true
	}
	for i, name := range r.Slots {
		if name == "" {
			r.Slots[i] = user
			return true
		}
	}
	return false
}

func (r *Room) freeSlot(user string) {
	if i := r.slotOf(user); i >= 0 {
		r.Slots[i] = ""
	}
}

// seatedPlayers lists the players in table order.
func (r *Room) seatedPlayers() []string {
	var out []string
	for _, name := range r.Slots {
		if name != "" {
			out = append(out, name)
		}
	}
	return out
}

// sit moves a player to a free place before the match starts.
func (r *Room) sit(user string, slot int) error {
	if r.Status != StatusLobby {
		return errNotLobby
	}
	if slot < 0 || slot >= SlotCount {
		return errf(http.StatusBadRequest, "座位不存在")
	}
	i := r.member(user)
	if i < 0 {
		return errNotIn
	}
	if r.Slots[slot] == user {
		return nil
	}
	if r.Slots[slot] != "" {
		return errf(http.StatusConflict, "该座位已有人")
	}
	if r.Members[i].Role == RoleSpectator {
		if len(r.seatedPlayers()) >= dixit.MaxPlayers {
			return errf(http.StatusConflict, "座位已满")
		}
		r.Members[i].Role = RolePlayer
	}
	r.freeSlot(user)
	r.Slots[slot] = user
	return nil
}

func (r *Room) playerCount() int {
	n := 0
	for _, m := range r.Members {
		if m.Role == RolePlayer {
			n++
		}
	}
	return n
}

func (r *Room) join(user, avatar string) error {
	if i := r.member(user); i >= 0 {
		if r.Members[i].Bot {
			return errf(http.StatusConflict, "该名称已被房间内的机器人占用")
		}
		return nil
	}
	if r.Status != StatusLobby && slices.Contains(r.Kicked, user) {
		return errf(http.StatusForbidden, "你已被踢出，房间回到准备阶段后才能进入")
	}
	switch r.Status {
	case StatusLobby:
		r.Kicked = slices.DeleteFunc(r.Kicked, func(name string) bool { return name == user })
		role := RolePlayer
		if r.playerCount() >= dixit.MaxPlayers || !r.takeSlot(user) {
			role = RoleSpectator
		}
		r.Members = append(r.Members, Member{Username: user, Role: role, Avatar: avatar})
	default:
		// Only seated players may come back into a match; others watch.
		if r.Game != nil {
			if seat := r.Game.SeatOf(user); seat >= 0 && !r.seatIsBot(seat) {
				r.Game.SetLeft(seat, false)
				r.Members = append(r.Members, Member{Username: user, Role: RolePlayer, Avatar: avatar})
				return nil
			}
		}
		r.Members = append(r.Members, Member{Username: user, Role: RoleSpectator, Avatar: avatar})
	}
	return nil
}

func (r *Room) leave(user string) error {
	i := r.member(user)
	if i < 0 || r.Members[i].Bot {
		return errNotIn
	}
	r.drop(i, "left")
	// Bots never hold a room open on their own.
	if r.humanCount() == 0 {
		r.dissolve("empty")
		return nil
	}
	if r.Host == user {
		r.Host = r.nextHost()
	}
	return nil
}

// kick lets the host take another player out. A match keeps their seat and
// score for the standings, though they cannot return to it.
func (r *Room) kick(user, target string) error {
	if r.Host != user {
		return errNotHost
	}
	i := r.member(target)
	if i < 0 || target == user || r.Members[i].Bot {
		return errf(http.StatusBadRequest, "只能移出房间内的其他玩家")
	}
	r.drop(i, "removed")
	if !slices.Contains(r.Kicked, target) {
		r.Kicked = append(r.Kicked, target)
	}
	return nil
}

// drop takes a member out of the room and tells their connections why.
func (r *Room) drop(i int, reason string) {
	user := r.Members[i].Username
	r.Members = append(r.Members[:i], r.Members[i+1:]...)
	if r.Status == StatusLobby {
		r.freeSlot(user)
	}
	if r.Status == StatusPlaying && r.Game != nil {
		if seat := r.Game.SeatOf(user); seat >= 0 {
			r.Game.SetLeft(seat, true)
		}
	}
	r.mgr.reg.Release(user, r.Code)
	r.closeSubs(user, reason)
}

func (r *Room) nextHost() string {
	for _, m := range r.Members {
		if m.Role == RolePlayer && !m.Bot {
			return m.Username
		}
	}
	for _, m := range r.Members {
		if !m.Bot {
			return m.Username
		}
	}
	return r.Members[0].Username
}

func (r *Room) start(user string) error {
	if r.Host != user {
		return errNotHost
	}
	if r.Status != StatusLobby {
		return errNotLobby
	}
	players := r.seatedPlayers()
	g, err := dixit.New(players, r.Settings, r.mgr.deck.IDs(), r.rng)
	if err != nil {
		return errf(http.StatusBadRequest, "%s", err.Error())
	}
	r.Game = g
	r.Avatars = map[string]string{}
	for _, mem := range r.Members {
		if mem.Role == RolePlayer {
			r.Avatars[mem.Username] = mem.Avatar
		}
	}
	r.Status = StatusPlaying
	r.StartedAt = time.Now()
	r.phaseKey = ""
	r.Paused = false
	return nil
}

// applyAutoSettings keeps the table-size driven defaults in step while the
// host has not overridden them.
func (r *Room) applyAutoSettings() {
	if r.Status != StatusLobby || r.doubleVoteSet {
		return
	}
	r.Settings.DoubleVote = len(r.seatedPlayers()) > dixit.DoubleVoteMinPlayers
}

// toLobby clears the finished match and the places of those who left it;
// watchers fill free player places.
func (r *Room) toLobby() {
	r.Game = nil
	r.Status = StatusLobby
	r.phaseKey = ""
	r.Paused = false
	r.deadline = time.Time{}
	r.stopTimer()
	r.Avatars = nil
	for i, name := range r.Slots {
		if name != "" && r.member(name) < 0 {
			r.Slots[i] = ""
		}
	}
	for i := range r.Members {
		if r.Members[i].Role == RoleSpectator && len(r.seatedPlayers()) < dixit.MaxPlayers {
			if r.takeSlot(r.Members[i].Username) {
				r.Members[i].Role = RolePlayer
			}
		}
	}
}

// act runs a player action against the match.
func (r *Room) act(user string, fn func(g *dixit.Game, seat int) error) error {
	if r.Status != StatusPlaying {
		return errNotPlay
	}
	if r.member(user) < 0 {
		return errNotIn
	}
	seat := r.Game.SeatOf(user)
	if seat < 0 {
		return errNotSeat
	}
	if r.Paused {
		return errf(http.StatusConflict, "游戏已暂停")
	}
	if err := fn(r.Game, seat); err != nil {
		return errf(http.StatusBadRequest, "%s", err.Error())
	}
	return nil
}

func (r *Room) phaseDuration(p dixit.Phase) time.Duration {
	s := r.Game.Settings
	switch p {
	case dixit.PhaseStory:
		return time.Duration(s.StorySeconds) * time.Second
	case dixit.PhaseSubmit:
		return time.Duration(s.SubmitSeconds) * time.Second
	case dixit.PhaseVote:
		return time.Duration(s.VoteSeconds) * time.Second
	case dixit.PhaseReveal:
		return time.Duration(s.RevealSeconds) * time.Second
	case dixit.PhaseEncore:
		return dixit.EncoreSeconds * time.Second
	}
	return 0
}

// settle advances through phases that are already complete, handles pausing
// and arms the clock for the current phase.
func (r *Room) settle() {
	if r.Status != StatusPlaying {
		r.stopTimer()
		return
	}
	g := r.Game
	now := time.Now()
	for {
		if g.Phase == dixit.PhaseFinished {
			r.finish()
			return
		}
		if g.ActiveCount() < dixit.MinPlayers && !g.Decided() {
			if !r.Paused {
				r.Paused = true
				r.remaining = max(0, r.deadline.Sub(now))
				r.stopTimer()
			}
			return
		}
		if r.Paused {
			r.Paused = false
			r.deadline = now.Add(r.remaining)
		}
		switch {
		case g.Phase == dixit.PhaseReveal && g.AllReady():
			g.NextTurn(r.rng)
		case g.EncoreComplete():
			g.ResolveEncore(r.rng)
		case g.SkipAbsentStoryteller():
		case g.SubmitComplete():
			g.StartVoting(r.rng)
		case g.VoteComplete():
			g.Score()
		default:
			key := fmt.Sprintf("%d:%s", g.TurnIndex, g.Phase)
			if key != r.phaseKey {
				r.phaseKey = key
				r.deadline = now.Add(r.phaseDuration(g.Phase))
			}
			r.armTimer()
			r.scheduleBots()
			return
		}
	}
}

func (r *Room) stopTimer() {
	r.timerGen++
	if r.timer != nil {
		r.timer.Stop()
		r.timer = nil
	}
	r.stopBotTimer()
}

// HostIdleLimit is how long a room may wait in the lobby or on the results
// screen without the host doing anything.
var HostIdleLimit = 10 * time.Minute

func (r *Room) resetHostClock() {
	r.hostSince = time.Now()
	r.idleHost, r.idleStatus = r.Host, r.Status
}

// noteActivity restarts the host-idle clock when the host was the actor, or
// when the host or the room status changed since the clock last started.
func (r *Room) noteActivity(actor string) {
	if (actor != "" && actor == r.Host) || r.Host != r.idleHost || r.Status != r.idleStatus {
		r.resetHostClock()
	}
}

// hostIdle reports whether a waiting room has run out of host-idle time.
func (r *Room) hostIdle(now time.Time) bool {
	if r.Status != StatusLobby && r.Status != StatusFinished {
		return false
	}
	return now.Sub(r.hostSince) >= HostIdleLimit
}

func (r *Room) armTimer() {
	r.stopTimer()
	gen := r.timerGen
	r.timer = time.AfterFunc(time.Until(r.deadline), func() { r.onTimeout(gen) })
}

func (r *Room) onTimeout(gen int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.dissolved || gen != r.timerGen || r.Status != StatusPlaying || r.Paused {
		return
	}
	g := r.Game
	switch g.Phase {
	case dixit.PhaseStory:
		g.StoryTimeout()
	case dixit.PhaseSubmit:
		g.SubmitTimeout(r.rng)
	case dixit.PhaseVote:
		g.VoteTimeout(r.rng)
	case dixit.PhaseReveal:
		g.NextTurn(r.rng)
	case dixit.PhaseEncore:
		g.ResolveEncore(r.rng)
	}
	r.settle()
	r.noteActivity("")
	r.save()
	r.broadcast()
}

// resumeClock re-arms a restored room, giving players a short grace period
// when the saved deadline passed while the service was down.
func (r *Room) resumeClock() {
	if r.Status != StatusPlaying || r.Paused {
		return
	}
	if minDeadline := time.Now().Add(15 * time.Second); r.deadline.Before(minDeadline) {
		r.deadline = minDeadline
	}
	r.armTimer()
	r.scheduleBots()
}

func (r *Room) finish() {
	r.Status = StatusFinished
	r.stopTimer()
	r.deadline = time.Time{}
	r.Paused = false
	g := r.Game
	standings := g.Standings()
	players := make([]store.MatchPlayer, len(standings))
	for i, s := range standings {
		players[i] = store.MatchPlayer{Username: s.Username, Score: s.Score, Rank: s.Rank}
	}
	record, _ := json.Marshal(map[string]any{
		"settings":  g.Settings,
		"seats":     g.Seats,
		"history":   g.History,
		"standings": standings,
	})
	startedAt, code := r.StartedAt, r.Code
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := r.mgr.persist.SaveMatch(ctx, GameID, code, startedAt, time.Now(), players, record); err != nil {
			r.mgr.logf("save match %s: %v", code, err)
		}
	}()
}

func (r *Room) dissolve(reason string) {
	r.dissolved = true
	r.stopTimer()
	for s := range r.subs {
		platform.Send(s.C, platform.GoneMessage(reason))
		close(s.C)
	}
	r.subs = map[*Sub]struct{}{}
	r.mgr.mu.Lock()
	delete(r.mgr.rooms, r.Code)
	r.mgr.mu.Unlock()
	r.mgr.persist.DeleteRoom(r.Code)
	r.mgr.reg.Close(r.Code)
}

func (r *Room) closeSubs(user, reason string) {
	for s := range r.subs {
		if s.user == user {
			platform.Send(s.C, platform.GoneMessage(reason))
			close(s.C)
			delete(r.subs, s)
		}
	}
}

func (r *Room) online(user string) bool {
	if r.isBot(user) {
		return true
	}
	for s := range r.subs {
		if s.user == user {
			return true
		}
	}
	return false
}

func (r *Room) broadcast() {
	views := map[string][]byte{}
	for s := range r.subs {
		msg, ok := views[s.user]
		if !ok {
			msg = platform.StateMessage(r.view(s.user))
			views[s.user] = msg
		}
		platform.Send(s.C, msg)
	}
}

// snapshot is the persisted form of a room.
type snapshot struct {
	Slots         [SlotCount]string `json:"slots"`
	DoubleVoteSet bool              `json:"doubleVoteSet"`
	Code          string            `json:"code"`
	Host          string            `json:"host"`
	Status        Status            `json:"status"`
	Settings      dixit.Settings    `json:"settings"`
	Members       []Member          `json:"members"`
	Game          *dixit.Game       `json:"game"`
	CreatedAt     time.Time         `json:"createdAt"`
	StartedAt     time.Time         `json:"startedAt"`
	PhaseKey      string            `json:"phaseKey"`
	Deadline      time.Time         `json:"deadline"`
	Paused        bool              `json:"paused"`
	RemainingM    int64             `json:"remainingMs"`
	Kicked        []string          `json:"kicked,omitempty"`
	Avatars       map[string]string `json:"avatars,omitempty"`
}

func (r *Room) save() {
	if r.dissolved {
		return
	}
	b, err := json.Marshal(snapshot{
		Slots: r.Slots, DoubleVoteSet: r.doubleVoteSet, Code: r.Code, Host: r.Host, Status: r.Status, Settings: r.Settings,
		Members: r.Members, Game: r.Game, CreatedAt: r.CreatedAt, StartedAt: r.StartedAt,
		PhaseKey: r.phaseKey, Deadline: r.deadline, Paused: r.Paused,
		RemainingM: r.remaining.Milliseconds(), Kicked: r.Kicked, Avatars: r.Avatars,
	})
	if err != nil {
		r.mgr.logf("snapshot %s: %v", r.Code, err)
		return
	}
	r.mgr.persist.SaveRoom(GameID, r.Code, b)
}

func fromSnapshot(m *Manager, s snapshot) *Room {
	r := &Room{
		mgr: m, rng: newRng(), subs: map[*Sub]struct{}{},
		Slots: s.Slots, doubleVoteSet: s.DoubleVoteSet, Code: s.Code, Host: s.Host, Status: s.Status, Settings: s.Settings,
		Members: s.Members, Game: s.Game, CreatedAt: s.CreatedAt, StartedAt: s.StartedAt,
		phaseKey: s.PhaseKey, deadline: s.Deadline, Paused: s.Paused,
		remaining:  time.Duration(s.RemainingM) * time.Millisecond,
		lastActive: time.Now(),
		Kicked:     s.Kicked,
		Avatars:    s.Avatars,
	}
	r.resetHostClock()
	// Rooms saved before seating existed keep their join order.
	if r.seatedPlayers() == nil {
		for _, mem := range r.Members {
			if mem.Role == RolePlayer {
				r.takeSlot(mem.Username)
			}
		}
	}
	return r
}
