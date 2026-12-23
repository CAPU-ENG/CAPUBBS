package rooms

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"capubbs/games/internal/cards"
	"capubbs/games/internal/dixit"
	"capubbs/games/internal/platform"
	"capubbs/games/internal/store"
)

// revealRoom starts a match with encores on and plays to the first reveal. It
// returns the storyteller and the listeners.
func revealRoom(t *testing.T, n int) (m *Manager, st *memStore, code, teller string, listeners []string) {
	t.Helper()
	m, st, code, users := setupRoom(t, n)
	s := dixit.DefaultSettings()
	s.Encore = true
	must(t, m.UpdateSettings(users[0], code, s))
	must(t, m.Start(users[0], code))
	r := roomOf(m, code)
	r.mu.Lock()
	seat := r.Game.Turn.Storyteller
	teller = r.Game.Seats[seat].Username
	card := r.Game.Seats[seat].Hand[0]
	r.mu.Unlock()
	must(t, m.Story(teller, code, card, "线索"))
	r.mu.Lock()
	r.Game.SubmitTimeout(r.rng)
	r.Game.VoteTimeout(r.rng)
	r.settle()
	r.mu.Unlock()
	for _, u := range users {
		if u != teller {
			listeners = append(listeners, u)
		}
	}
	return m, st, code, teller, listeners
}

func matchOf(t *testing.T, m *Manager, user, code string) *MatchView {
	t.Helper()
	v, err := m.View(user, code)
	must(t, err)
	return v.Match
}

func TestEncoreThroughTheRoom(t *testing.T) {
	m, st, code, teller, listeners := revealRoom(t, 4)
	if m.Encore(listeners[0], code) == nil {
		t.Fatal("listener asked for an encore")
	}
	must(t, m.Encore(teller, code))
	mv := matchOf(t, m, listeners[0], code)
	if mv.Phase != dixit.PhaseEncore || mv.Deadline == 0 || len(mv.Table) != 4 || mv.Table[0].Owner == nil {
		t.Fatalf("encore vote hides the reveal: %+v", mv)
	}
	must(t, m.VoteEncore(listeners[0], code, false))
	// Others learn that somebody answered, not what.
	v, _ := m.View(listeners[1], code)
	b, _ := json.Marshal(v)
	if !strings.Contains(string(b), `"encoreVoted":true`) || strings.Contains(string(b), "encoreVotes") {
		t.Fatalf("%s", b)
	}

	// The vote survives a restart.
	m2 := NewManager(platform.NewRegistry(), cards.Placeholder(120, "/p/"), fakeAvatars{}, st, time.Hour, false, t.Logf)
	st.mu.Lock()
	saved := st.rooms[code]
	st.mu.Unlock()
	m2.Restore([]store.RoomRow{{Code: code, Game: GameID, State: saved}})
	m.Stop()
	if m2.VoteEncore(listeners[0], code, true) == nil {
		t.Fatal("voted twice across a restart")
	}
	must(t, m2.VoteEncore(listeners[1], code, true))
	must(t, m2.VoteEncore(listeners[2], code, true))
	mv = matchOf(t, m2, teller, code)
	if mv.Phase != dixit.PhaseStory || mv.TurnIndex != 1 || mv.History[0].Encore != dixit.EncoreRejected || mv.Seats[mv.Storyteller].Username == teller {
		t.Fatalf("after a refusal: %+v", mv)
	}
	m2.Stop()
}

func TestGrantedEncoreKeepsTheTotal(t *testing.T) {
	m, _, code, teller, listeners := revealRoom(t, 3)
	must(t, m.Encore(teller, code))
	for _, u := range listeners {
		must(t, m.VoteEncore(u, code, true))
	}
	mv := matchOf(t, m, teller, code)
	if mv.Seats[mv.Storyteller].Username != teller || mv.TurnIndex != 1 || mv.TotalTurns != 3 || mv.Round != 1 || mv.LastTurn {
		t.Fatalf("%+v", mv)
	}
	m.Stop()
}

func TestEncoreTimesOutAsRefusal(t *testing.T) {
	m, _, code, teller, listeners := revealRoom(t, 3)
	must(t, m.Encore(teller, code))
	must(t, m.VoteEncore(listeners[0], code, true))
	r := roomOf(m, code)
	r.mu.Lock()
	gen := r.timerGen
	r.mu.Unlock()
	r.onTimeout(gen)
	if mv := matchOf(t, m, teller, code); mv.Phase != dixit.PhaseStory || mv.History[0].Encore != dixit.EncoreRejected {
		t.Fatalf("%+v", mv)
	}
	m.Stop()
}

func TestKick(t *testing.T) {
	m, st, code, users := setupRoom(t, 6)
	if m.Kick(users[1], code, users[2]) == nil {
		t.Fatal("kicked by a guest")
	}
	if m.Kick(users[0], code, users[0]) == nil || m.Kick(users[0], code, "stranger") == nil {
		t.Fatal("kicked themselves or a stranger")
	}
	sub, err := m.Subscribe(users[5], code)
	must(t, err)
	must(t, m.Kick(users[0], code, users[5]))
	if msg := string(<-sub.C); !strings.Contains(msg, "removed") {
		t.Fatal(msg)
	}
	if currentRoom(m, users[5]) != "" {
		t.Fatal("still bound to the room")
	}
	r := roomOf(m, code)
	r.mu.Lock()
	if len(r.seatedPlayers()) != 5 {
		t.Fatal("place not freed in the lobby")
	}
	r.mu.Unlock()
	// The lobby takes a kicked player back; another one stays away for now.
	must(t, m.Join(users[5], code))
	must(t, m.Kick(users[0], code, users[4]))

	// In a match the seat and score wait; a kicked storyteller loses the turn.
	must(t, m.Start(users[0], code))
	r.mu.Lock()
	for r.Game.Seats[r.Game.Turn.Storyteller].Username == users[0] {
		r.Game.StoryTimeout()
	}
	r.settle()
	turn := r.Game.TurnIndex
	target := r.Game.Seats[r.Game.Turn.Storyteller].Username
	r.mu.Unlock()
	must(t, m.Kick(users[0], code, target))
	mv := matchOf(t, m, users[0], code)
	if mv.TurnIndex <= turn || mv.Paused {
		t.Fatalf("turn %d paused %v", mv.TurnIndex, mv.Paused)
	}
	if _, err := m.View(target, code); err == nil {
		t.Fatal("kicked player still sees the room")
	}
	for _, u := range []string{target, users[4]} {
		if m.Join(u, code) == nil {
			t.Fatalf("%s came back into the match", u)
		}
		if currentRoom(m, u) != "" {
			t.Fatalf("%s is bound to a room that refused them", u)
		}
	}
	// Someone who left on their own, or was never kicked, is still welcome.
	var leaver string
	for _, u := range users[1:] {
		if u != target && u != users[4] {
			leaver = u
			break
		}
	}
	must(t, m.Leave(leaver, code))
	must(t, m.Join(leaver, code))
	if m.Join("stranger", code) == nil {
		t.Fatal("a stranger came into the match")
	}

	// The refusal survives a restart and ends with the return to the lobby.
	m.Stop()
	st.mu.Lock()
	saved := st.rooms[code]
	st.mu.Unlock()
	m = NewManager(platform.NewRegistry(), cards.Placeholder(120, "/p/"), fakeAvatars{}, st, time.Hour, false, t.Logf)
	m.Restore([]store.RoomRow{{Code: code, Game: GameID, State: saved}})
	if m.Join(target, code) == nil {
		t.Fatal("came back after a restart")
	}
	r = roomOf(m, code)
	r.mu.Lock()
	r.Status = StatusFinished
	r.mu.Unlock()
	if m.Join(target, code) == nil {
		t.Fatal("came back at the results")
	}
	must(t, m.Reset(users[0], code))
	must(t, m.Join(target, code))
	if v, _ := m.View(target, code); v.You.Slot < 0 {
		t.Fatalf("%+v", v.You)
	}
	m.Stop()
}
