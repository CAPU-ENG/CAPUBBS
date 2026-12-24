package rooms

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"capubbs/games/internal/cards"
	"capubbs/games/internal/dixit"
	"capubbs/games/internal/platform"
	"capubbs/games/internal/store"
)

type memStore struct {
	mu      sync.Mutex
	rooms   map[string][]byte
	matches int
}

func (s *memStore) SaveRoom(_, code string, b []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.rooms[code] = b
}
func (s *memStore) DeleteRoom(code string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.rooms, code)
}
func (s *memStore) SaveMatch(context.Context, string, string, time.Time, time.Time, []store.MatchPlayer, []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.matches++
	return nil
}

// fakeAvatars gives every player a predictable avatar path.
type fakeAvatars struct{}

func (fakeAvatars) URL(_ context.Context, username string) string {
	return "/bbsimg/icons/" + username + ".png"
}

func newTestManager() (*Manager, *memStore) { return newTestManagerBots(false) }

func newTestManagerBots(allowBots bool) (*Manager, *memStore) {
	st := &memStore{rooms: map[string][]byte{}}
	return NewManager(platform.NewRegistry(), cards.Placeholder(120, "/p/"), fakeAvatars{}, st, time.Hour, allowBots, func(string, ...any) {}), st
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func setupRoom(t *testing.T, n int) (*Manager, *memStore, string, []string) {
	t.Helper()
	m, st := newTestManager()
	users := make([]string, n)
	for i := range users {
		users[i] = fmt.Sprintf("u%d", i)
	}
	code, err := m.Create(users[0])
	must(t, err)
	for _, u := range users[1:] {
		must(t, m.Join(u, strings.ToLower(code)))
	}
	return m, st, code, users
}

func currentRoom(m *Manager, user string) string {
	if rooms := m.reg.Current(user); len(rooms) > 0 {
		return rooms[0].Code
	}
	return ""
}

func roomOf(m *Manager, code string) *Room { return m.room(code) }

func TestOneRoomPerAccount(t *testing.T) {
	m, _, code, users := setupRoom(t, 3)
	if _, err := m.Create(users[1]); err == nil {
		t.Fatal("created second room while in one")
	}
	other, err := m.Create("x")
	must(t, err)
	if err := m.Join(users[1], other); err == nil {
		t.Fatal("joined second room")
	}
	if currentRoom(m, users[1]) != code {
		t.Fatal("membership lost after failed join")
	}
	must(t, m.Leave(users[1], code))
	must(t, m.Join(users[1], other))
}

func TestStartRequiresHostAndPlayers(t *testing.T) {
	m, _, code, users := setupRoom(t, 2)
	if err := m.Start(users[0], code); err == nil {
		t.Fatal("started with two players")
	}
	must(t, m.Join("u2", code))
	if err := m.Start(users[1], code); err == nil {
		t.Fatal("non-host started")
	}
	must(t, m.Start(users[0], code))
	if m.Join("late", code) == nil {
		t.Fatal("joined a running match")
	}
	if currentRoom(m, "late") != "" {
		t.Fatal("bound to a room that refused them")
	}
}

func TestHiddenInformation(t *testing.T) {
	m, _, code, users := setupRoom(t, 4)
	must(t, m.Start(users[0], code))
	r := roomOf(m, code)
	g := r.Game
	teller := g.Seats[g.Turn.Storyteller].Username
	card := g.Seats[g.Turn.Storyteller].Hand[0]
	must(t, m.Story(teller, code, card, "猫"))

	for _, u := range users {
		v, _ := m.View(u, code)
		b, _ := json.Marshal(v)
		if u != teller && strings.Contains(string(b), card) {
			t.Fatalf("%s can see the storyteller's card", u)
		}
		if len(v.Match.Hand) != 5 && u == teller || len(v.Match.Hand) != 6 && u != teller {
			t.Fatalf("%s hand %d", u, len(v.Match.Hand))
		}
	}
	for i, s := range g.Seats {
		if i != g.Turn.Storyteller {
			must(t, m.Submit(s.Username, code, s.Hand[:1]))
		}
	}
	if g.Phase != dixit.PhaseVote {
		t.Fatalf("phase %s after all submitted", g.Phase)
	}
	v, _ := m.View(users[1], code)
	mine := 0
	for _, tc := range v.Match.Table {
		if tc.Owner != nil || tc.IsStory || len(tc.Voters) > 0 {
			t.Fatal("owners visible before reveal")
		}
		if tc.Mine {
			mine++
		}
	}
	if seat := g.SeatOf(users[1]); seat != g.Turn.Storyteller && mine != 1 {
		t.Fatalf("mine %d", mine)
	}
}

func TestPauseResumeAndRejoin(t *testing.T) {
	m, _, code, users := setupRoom(t, 3)
	must(t, m.Start(users[0], code))
	r := roomOf(m, code)
	g := r.Game
	// A listener leaves: below three present players the match pauses.
	leaver := users[(g.Turn.Storyteller+1)%3]
	score := 7
	g.Seats[g.SeatOf(leaver)].Score = score
	must(t, m.Leave(leaver, code))
	if !r.Paused {
		t.Fatal("not paused")
	}
	if currentRoom(m, leaver) != "" {
		t.Fatal("leaver still bound to room")
	}
	teller := g.Seats[g.Turn.Storyteller].Username
	if err := m.Story(teller, code, g.Seats[g.Turn.Storyteller].Hand[0], "x"); err == nil {
		t.Fatal("acted while paused")
	}
	must(t, m.Join(leaver, code))
	if r.Paused {
		t.Fatal("not resumed")
	}
	v, _ := m.View(leaver, code)
	if v.Match.Seats[v.You.Seat].Score != score || len(v.Match.Hand) != 6 {
		t.Fatal("seat not restored")
	}
}

func TestStorytellerLeaveSkipsTurnAndHostMoves(t *testing.T) {
	m, _, code, users := setupRoom(t, 4)
	must(t, m.Start(users[0], code))
	r := roomOf(m, code)
	g := r.Game
	teller := g.Seats[g.Turn.Storyteller].Username
	turn := g.TurnIndex
	must(t, m.Leave(teller, code))
	if g.TurnIndex == turn {
		t.Fatal("turn not skipped")
	}
	if g.Seats[g.Turn.Storyteller].Left {
		t.Fatal("absent storyteller kept the turn")
	}
	if r.Host == teller {
		t.Fatal("host not transferred")
	}
}

func TestTransferAndDissolve(t *testing.T) {
	m, st, code, users := setupRoom(t, 3)
	if err := m.Transfer(users[1], code, users[2]); err == nil {
		t.Fatal("non-host transferred")
	}
	must(t, m.Transfer(users[0], code, users[1]))
	if err := m.Dissolve(users[0], code); err == nil {
		t.Fatal("old host dissolved")
	}
	must(t, m.Start(users[1], code))
	sub, err := m.Subscribe(users[2], code)
	must(t, err)
	must(t, m.Dissolve(users[1], code))
	var last []byte
	for msg := range sub.C {
		last = msg
	}
	if !strings.Contains(string(last), `"gone"`) {
		t.Fatalf("last message %s", last)
	}
	for _, u := range users {
		if currentRoom(m, u) != "" {
			t.Fatal("membership survived dissolve")
		}
	}
	if _, ok := st.rooms[code]; ok {
		t.Fatal("snapshot not deleted")
	}
}

func TestTimeoutsDriveMatchToEnd(t *testing.T) {
	m, st, code, users := setupRoom(t, 3)
	must(t, m.Start(users[0], code))
	r := roomOf(m, code)
	for i := 0; i < 50 && r.Status == StatusPlaying; i++ {
		r.onTimeout(r.timerGen)
	}
	if r.Status != StatusFinished {
		t.Fatalf("status %s", r.Status)
	}
	if len(r.Game.History) != 3 {
		t.Fatalf("history %d", len(r.Game.History))
	}
	time.Sleep(50 * time.Millisecond)
	st.mu.Lock()
	matches := st.matches
	st.mu.Unlock()
	if matches != 1 {
		t.Fatalf("matches saved %d", matches)
	}
	must(t, m.Reset(users[0], code))
	if r.Status != StatusLobby || r.Game != nil {
		t.Fatal("not back in lobby")
	}
}

func TestRestoreFromSnapshot(t *testing.T) {
	m, st, code, users := setupRoom(t, 3)
	must(t, m.Start(users[0], code))
	before := roomOf(m, code).Game.Seats[0].Hand

	m2, _ := newTestManager()
	var rows []store.RoomRow
	for c, b := range st.rooms {
		rows = append(rows, store.RoomRow{Code: c, Game: GameID, State: b})
	}
	m2.Restore(rows)
	r := m2.room(code)
	if r == nil || r.Status != StatusPlaying {
		t.Fatal("room not restored")
	}
	if strings.Join(r.Game.Seats[0].Hand, ",") != strings.Join(before, ",") {
		t.Fatal("hand changed")
	}
	if currentRoom(m2, users[2]) != code {
		t.Fatal("membership not restored")
	}
	if time.Until(r.deadline) < 10*time.Second {
		t.Fatal("no grace period")
	}
	m2.Stop()
}

func TestSeatingAndSitting(t *testing.T) {
	m, _, code, users := setupRoom(t, 3)
	v, err := m.View(users[0], code)
	must(t, err)
	if len(v.Slots) != SlotCount {
		t.Fatalf("slots %d", len(v.Slots))
	}
	// Joining fills the first free places in order.
	for i, want := range []string{users[0], users[1], users[2], "", ""} {
		if v.Slots[i].Username != want {
			t.Fatalf("slot %d = %q, want %q", i, v.Slots[i].Username, want)
		}
	}
	if !v.Slots[0].Host || !v.Slots[0].You || v.Slots[0].Avatar != "/bbsimg/icons/"+users[0]+".png" {
		t.Fatalf("slot 0 %+v", v.Slots[0])
	}
	if v.You.Slot != 0 {
		t.Fatalf("you.slot %d", v.You.Slot)
	}

	// A player may move to a free place but not onto someone else.
	must(t, m.Sit(users[2], code, 7))
	if err := m.Sit(users[1], code, 7); err == nil {
		t.Fatal("sat on an occupied place")
	}
	if err := m.Sit(users[1], code, SlotCount); err == nil {
		t.Fatal("sat outside the table")
	}
	v, _ = m.View(users[0], code)
	if v.Slots[2].Username != "" || v.Slots[7].Username != users[2] {
		t.Fatal("seat not moved")
	}

	// Table order, not join order, decides the match seats.
	must(t, m.Sit(users[0], code, 9))
	must(t, m.Start(users[0], code))
	v, _ = m.View(users[0], code)
	var order []string
	for _, s := range v.Slots {
		if s.Seat >= 0 {
			order = append(order, s.Username)
		}
	}
	if strings.Join(order, ",") != strings.Join([]string{users[1], users[2], users[0]}, ",") {
		t.Fatalf("seat order %v", order)
	}
	for _, s := range v.Slots {
		if s.Username != "" && v.Match.Seats[s.Seat].Username != s.Username {
			t.Fatalf("slot %d maps to seat %d (%s)", s.Slot, s.Seat, v.Match.Seats[s.Seat].Username)
		}
	}
	if err := m.Sit(users[0], code, 1); err == nil {
		t.Fatal("moved seats during a match")
	}
}

func TestLeavingFreesTheSeat(t *testing.T) {
	m, _, code, users := setupRoom(t, 3)
	must(t, m.Sit(users[1], code, 5))
	must(t, m.Leave(users[1], code))
	v, _ := m.View(users[0], code)
	if v.Slots[5].Username != "" {
		t.Fatal("seat still taken")
	}
	must(t, m.Join(users[1], code))
	v, _ = m.View(users[0], code)
	if v.Slots[1].Username != users[1] {
		t.Fatalf("rejoin took slot %+v", v.Slots)
	}
}

func TestTableIsLimitedToTenPlayers(t *testing.T) {
	m, _ := newTestManager()
	code, err := m.Create("u0")
	must(t, err)
	for i := 1; i < SlotCount; i++ {
		must(t, m.Join(fmt.Sprintf("u%d", i), code))
	}
	if m.Join("extra", code) == nil || currentRoom(m, "extra") != "" {
		t.Fatal("an eleventh player came in")
	}
	must(t, m.Leave("u3", code))
	must(t, m.Join("extra", code))
	if v, _ := m.View("extra", code); v.You.Slot != 3 {
		t.Fatalf("%+v", v.You)
	}
}

// Rooms saved before watching was removed open without the watchers.
func TestRestoreDropsWatchers(t *testing.T) {
	m, _ := newTestManager()
	m.Restore([]store.RoomRow{{Code: "4321", State: []byte(`{"code":"4321","host":"w","status":"lobby","slots":["","a"],` +
		`"members":[{"username":"w","role":"spectator"},{"username":"a","role":"player"}]}`)}})
	v, err := m.View("a", "4321")
	must(t, err)
	if len(v.Members) != 1 || v.Host != "a" || currentRoom(m, "w") != "" {
		t.Fatalf("%+v", v)
	}
}

func TestDoubleVoteFollowsTableSize(t *testing.T) {
	m, _ := newTestManager()
	host := "u0"
	code, err := m.Create(host)
	must(t, err)
	for i := 1; i <= 5; i++ {
		must(t, m.Join(fmt.Sprintf("u%d", i), code))
	}
	v, _ := m.View(host, code)
	if v.Settings.DoubleVote {
		t.Fatal("on at six players")
	}
	// Above six it turns itself on.
	must(t, m.Join("u6", code))
	v, _ = m.View(host, code)
	if !v.Settings.DoubleVote {
		t.Fatal("off above six players")
	}
	// The host may still switch it off, and that choice sticks.
	settings := v.Settings
	settings.DoubleVote = false
	must(t, m.UpdateSettings(host, code, settings))
	must(t, m.Join("u7", code))
	v, _ = m.View(host, code)
	if v.Settings.DoubleVote {
		t.Fatal("host choice overridden")
	}
}

func TestNextTurnWaitsForEveryone(t *testing.T) {
	m, _, code, users := setupRoom(t, 3)
	must(t, m.Start(users[0], code))
	r := roomOf(m, code)
	r.mu.Lock()
	g := r.Game
	st := g.Turn.Storyteller
	card := g.Seats[st].Hand[0]
	teller := g.Seats[st].Username
	r.mu.Unlock()
	must(t, m.Story(teller, code, card, "线索"))
	r.mu.Lock()
	r.Game.SubmitTimeout(r.rng)
	r.Game.VoteTimeout(r.rng)
	r.settle()
	r.mu.Unlock()

	for i, u := range users {
		must(t, m.Next(u, code))
		r.mu.Lock()
		phase := r.Game.Phase
		r.mu.Unlock()
		if i < len(users)-1 && phase != dixit.PhaseReveal {
			t.Fatalf("advanced after %d of %d players", i+1, len(users))
		}
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.Game.Phase != dixit.PhaseStory || r.Game.TurnIndex != 1 {
		t.Fatalf("phase %s turn %d", r.Game.Phase, r.Game.TurnIndex)
	}
}

// shiftHostClock pretends the host's last action happened d ago.
func shiftHostClock(m *Manager, code string, d time.Duration) {
	r := roomOf(m, code)
	r.mu.Lock()
	r.hostSince = r.hostSince.Add(-d)
	r.mu.Unlock()
}

func TestIdleHostClosesWaitingRoom(t *testing.T) {
	m, st, code, users := setupRoom(t, 3)
	sub, err := m.Subscribe(users[1], code)
	must(t, err)

	// Someone else acting does not keep the room alive for the host.
	shiftHostClock(m, code, HostIdleLimit-time.Minute)
	must(t, m.Sit(users[1], code, 7))
	m.sweep(time.Now())
	if roomOf(m, code) == nil {
		t.Fatal("closed before the limit")
	}
	m.sweep(time.Now().Add(2 * time.Minute))
	if roomOf(m, code) != nil {
		t.Fatal("idle host kept the lobby open, even with a viewer connected")
	}
	var last []byte
	for msg := range sub.C {
		last = msg
	}
	if !strings.Contains(string(last), `"hostIdle"`) {
		t.Fatalf("last message %s", last)
	}
	if _, ok := st.rooms[code]; ok || currentRoom(m, users[0]) != "" {
		t.Fatal("room not fully removed")
	}
}

func TestHostActivityAndHandoverRestartTheClock(t *testing.T) {
	m, _, code, users := setupRoom(t, 3)

	shiftHostClock(m, code, HostIdleLimit-time.Second)
	must(t, m.Sit(users[0], code, 9)) // the host acts
	m.sweep(time.Now().Add(time.Minute))
	if roomOf(m, code) == nil {
		t.Fatal("host action did not restart the clock")
	}

	shiftHostClock(m, code, HostIdleLimit-time.Second)
	must(t, m.Transfer(users[0], code, users[1])) // a new host gets a full period
	shiftHostClock(m, code, HostIdleLimit-time.Minute)
	m.sweep(time.Now())
	if roomOf(m, code) == nil {
		t.Fatal("new host inherited the old host's idle time")
	}
}

func TestIdleHostDoesNotEndARunningMatch(t *testing.T) {
	m, _, code, users := setupRoom(t, 3)
	must(t, m.Start(users[0], code))
	shiftHostClock(m, code, 2*HostIdleLimit)
	m.sweep(time.Now())
	if roomOf(m, code) == nil {
		t.Fatal("a match in progress was closed for host inactivity")
	}
}

func TestFinishedRoomClockStartsAtTheResults(t *testing.T) {
	m, _, code, users := setupRoom(t, 3)
	must(t, m.Start(users[0], code))
	shiftHostClock(m, code, 2*HostIdleLimit)
	r := roomOf(m, code)
	r.mu.Lock()
	r.Status = StatusFinished // as when the last turn ends on a timer
	r.noteActivity("")
	r.mu.Unlock()
	m.sweep(time.Now().Add(HostIdleLimit - time.Minute))
	if roomOf(m, code) == nil {
		t.Fatal("results screen inherited idle time from the match")
	}
	m.sweep(time.Now().Add(HostIdleLimit + time.Second))
	if roomOf(m, code) != nil {
		t.Fatal("results screen stayed open with an idle host")
	}
}

func TestRoomCodesAreFourDigits(t *testing.T) {
	m, _ := newTestManager()
	seen := map[string]bool{}
	for i := range 300 {
		code, err := m.Create(fmt.Sprintf("u%d", i))
		if err != nil {
			t.Fatal(err)
		}
		if platform.NormalizeCode(code) != code || code[0] == '0' || seen[code] {
			t.Fatalf("code %q", code)
		}
		seen[code] = true
	}
	for _, bad := range []string{"", "123", "12345", "12a4", "BE81A5CB"} {
		if platform.NormalizeCode(bad) != "" {
			t.Fatalf("%q accepted", bad)
		}
	}
}

func TestRestoreRenamesOldCodes(t *testing.T) {
	m, _ := newTestManager()
	m.Restore([]store.RoomRow{{Code: "BE81A5CB", State: []byte(`{"code":"BE81A5CB","host":"a","status":"lobby","members":[{"username":"a","role":"player"}]}`)}})
	code := currentRoom(m, "a")
	if platform.NormalizeCode(code) == "" {
		t.Fatalf("code %q", code)
	}
	if v, err := m.View("a", code); err != nil || v.Code != code {
		t.Fatalf("%+v %v", v, err)
	}
}
