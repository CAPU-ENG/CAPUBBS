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
	"capubbs/games/internal/store"
)

type memStore struct {
	mu      sync.Mutex
	rooms   map[string][]byte
	matches int
}

func (s *memStore) SaveRoom(code string, b []byte) {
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

func newTestManager() (*Manager, *memStore) { return newTestManagerBots(false) }

func newTestManagerBots(allowBots bool) (*Manager, *memStore) {
	st := &memStore{rooms: map[string][]byte{}}
	return NewManager(cards.Placeholder(120, "/p/"), st, time.Hour, allowBots, func(string, ...any) {}), st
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
	if m.CurrentRoom(users[1]) != code {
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
	if err := m.Join("late", code); err != nil {
		t.Fatal(err)
	}
	v, _ := m.View("late", code)
	if v.You.Role != RoleSpectator || len(v.Match.Seats) != 3 {
		t.Fatal("late joiner was seated")
	}
	if len(v.Match.Hand) != 0 {
		t.Fatal("spectator sees a hand")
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
	if m.CurrentRoom(leaver) != "" {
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
	if v.You.Role != RolePlayer || v.Match.Seats[v.You.Seat].Score != score || len(v.Match.Hand) != 6 {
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
		if m.CurrentRoom(u) != "" {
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
	if m2.CurrentRoom(users[2]) != code {
		t.Fatal("membership not restored")
	}
	if time.Until(r.deadline) < 10*time.Second {
		t.Fatal("no grace period")
	}
	m2.Stop()
}
