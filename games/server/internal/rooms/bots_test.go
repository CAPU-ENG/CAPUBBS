package rooms

import (
	"strings"
	"testing"
	"time"

	"capubbs/games/internal/dixit"
	"capubbs/games/internal/store"
)

func setupBotRoom(t *testing.T, bots int) (*Manager, string, string) {
	t.Helper()
	m, _ := newTestManagerBots(true)
	host := "host"
	code, err := m.Create(host)
	must(t, err)
	for i := 0; i < bots; i++ {
		must(t, m.AddBot(host, code))
	}
	return m, code, host
}

func TestBotsDisabledByDefault(t *testing.T) {
	m, _, code, users := setupRoom(t, 3)
	if err := m.AddBot(users[0], code); err == nil {
		t.Fatal("bot added while disabled")
	}
	v, _ := m.View(users[0], code)
	if v.AllowBots {
		t.Fatal("allowBots reported")
	}
}

func TestAddAndRemoveBots(t *testing.T) {
	m, code, host := setupBotRoom(t, 2)
	v, err := m.View(host, code)
	must(t, err)
	if !v.AllowBots || len(v.Members) != 3 {
		t.Fatalf("members %d", len(v.Members))
	}
	var names []string
	for _, mem := range v.Members {
		if mem.Bot {
			names = append(names, mem.Username)
			if !mem.Online || mem.Role != RolePlayer {
				t.Fatalf("bot %+v", mem)
			}
		}
	}
	if strings.Join(names, ",") != "机器人1,机器人2" {
		t.Fatalf("names %v", names)
	}
	// Only the host manages bots, and a human may not take a bot's name.
	must(t, m.Join("other", code))
	if err := m.AddBot("other", code); err == nil {
		t.Fatal("non-host added a bot")
	}
	if err := m.RemoveBot("other", code, "机器人1"); err == nil {
		t.Fatal("non-host removed a bot")
	}
	if err := m.Join("机器人1", code); err == nil {
		t.Fatal("human took a bot name")
	}
	must(t, m.RemoveBot(host, code, "机器人1"))
	if err := m.RemoveBot(host, code, "机器人1"); err == nil {
		t.Fatal("removed twice")
	}
	// The freed name is reused.
	must(t, m.AddBot(host, code))
	v, _ = m.View(host, code)
	found := false
	for _, mem := range v.Members {
		if mem.Username == "机器人1" && mem.Bot {
			found = true
		}
	}
	if !found {
		t.Fatal("bot name not reused")
	}
}

func TestBotSeatLimit(t *testing.T) {
	m, code, host := setupBotRoom(t, dixit.MaxPlayers-1)
	if err := m.AddBot(host, code); err == nil {
		t.Fatal("exceeded seat limit")
	}
}

// waitFor polls until cond holds or the deadline passes.
func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

// playHuman performs the one action the human owes in the current phase, if
// any. Bots cover every other seat on their own.
func playHuman(t *testing.T, m *Manager, code, user string) {
	t.Helper()
	r := m.room(code)
	r.mu.Lock()
	if r.Status != StatusPlaying || r.Game == nil || r.Game.Turn == nil || r.Paused {
		r.mu.Unlock()
		return
	}
	g, phase := r.Game, r.Game.Phase
	seat := g.SeatOf(user)
	var card string
	var cards []string
	switch phase {
	case dixit.PhaseStory:
		if seat == g.Turn.Storyteller {
			card = g.Seats[seat].Hand[0]
		}
	case dixit.PhaseSubmit:
		if _, done := g.Turn.Submissions[seat]; g.IsListener(seat) && !done {
			cards = append(cards, g.Seats[seat].Hand[:g.CardsPerListener()]...)
		}
	case dixit.PhaseVote:
		if _, done := g.Turn.Votes[seat]; g.IsListener(seat) && !done {
			for _, tc := range g.Turn.Table {
				if tc.Owner != seat {
					cards = append(cards, tc.Card)
					break
				}
			}
		}
	}
	r.mu.Unlock()

	switch {
	case phase == dixit.PhaseStory && card != "":
		must(t, m.Story(user, code, card, "真人线索"))
	case phase == dixit.PhaseSubmit && len(cards) > 0:
		must(t, m.Submit(user, code, cards))
	case phase == dixit.PhaseVote && len(cards) > 0:
		must(t, m.Vote(user, code, cards))
	}
}

// waitPhase drives the human until the room reaches phase, or the match ends.
func waitPhase(t *testing.T, m *Manager, code, user string, phase dixit.Phase) bool {
	t.Helper()
	r := m.room(code)
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		r.mu.Lock()
		status, current := r.Status, dixit.Phase("")
		if r.Game != nil {
			current = r.Game.Phase
		}
		r.mu.Unlock()
		if status != StatusPlaying {
			return false
		}
		if current == phase {
			return true
		}
		playHuman(t, m, code, user)
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", phase)
	return false
}

func TestBotsPlayWholeMatch(t *testing.T) {
	previous := botRevealWait
	botRevealWait = 200 * time.Millisecond
	t.Cleanup(func() { botRevealWait = previous })

	m, code, host := setupBotRoom(t, 3)
	r := roomOf(m, code)
	settings := dixit.DefaultSettings()
	settings.RevealSeconds = 5
	must(t, m.UpdateSettings(host, code, settings))
	must(t, m.Start(host, code))

	for turn := 0; turn < 4; turn++ {
		if !waitPhase(t, m, code, host, dixit.PhaseReveal) {
			break
		}
		// The turn only moves on once every player, bots included, is ready.
		r.mu.Lock()
		readyBefore := len(r.Game.Turn.Ready)
		r.mu.Unlock()
		if readyBefore >= 4 {
			t.Fatal("reveal advanced before the human was ready")
		}
		must(t, m.Next(host, code))
		waitFor(t, "next turn", func() bool {
			r.mu.Lock()
			defer r.mu.Unlock()
			return r.Status != StatusPlaying || r.Game.Phase != dixit.PhaseReveal
		})
	}
	waitFor(t, "finish", func() bool {
		r.mu.Lock()
		defer r.mu.Unlock()
		return r.Status == StatusFinished
	})

	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.Game.History) != 4 {
		t.Fatalf("history %d", len(r.Game.History))
	}
	botTurns := 0
	for _, h := range r.Game.History {
		if h.Outcome == dixit.OutcomeSkipped {
			t.Fatal("a turn was skipped")
		}
		if h.Clue == "" {
			t.Fatal("a turn had no clue")
		}
		if h.Clue != "真人线索" {
			botTurns++
		}
		if len(h.Table) != 4 {
			t.Fatalf("table had %d cards", len(h.Table))
		}
		if len(h.Votes) != 3 {
			t.Fatalf("%d listeners voted", len(h.Votes))
		}
		// Nobody, bot included, may vote for their own card.
		for seat, votes := range h.Votes {
			for _, card := range votes {
				for _, tc := range h.Table {
					if tc.Card == card && tc.Owner == seat {
						t.Fatalf("seat %d voted for its own card", seat)
					}
				}
			}
		}
	}
	if botTurns != 3 {
		t.Fatalf("bots told %d of 4 turns", botTurns)
	}
}

func TestBotsOnlyRoomIsClosed(t *testing.T) {
	m, code, host := setupBotRoom(t, 3)
	must(t, m.Start(host, code))
	must(t, m.Leave(host, code))
	if m.room(code) != nil {
		t.Fatal("room with only bots survived")
	}
}

func TestBotsSurviveRestart(t *testing.T) {
	m, st := newTestManagerBots(true)
	host := "host"
	code, err := m.Create(host)
	must(t, err)
	for i := 0; i < 3; i++ {
		must(t, m.AddBot(host, code))
	}
	must(t, m.Start(host, code))
	m.Stop()

	m2, _ := newTestManagerBots(true)
	var rows []store.RoomRow
	st.mu.Lock()
	for c, b := range st.rooms {
		rows = append(rows, store.RoomRow{Code: c, Game: GameID, State: b})
	}
	st.mu.Unlock()
	m2.Restore(rows)

	r := m2.room(code)
	if r == nil {
		t.Fatal("room not restored")
	}
	r.mu.Lock()
	bots := 0
	for _, mem := range r.Members {
		if mem.Bot {
			bots++
		}
	}
	r.mu.Unlock()
	if bots != 3 {
		t.Fatalf("bots after restart: %d", bots)
	}
	// Bots keep playing once the room is back.
	waitPhase(t, m2, code, host, dixit.PhaseReveal)
	m2.Stop()
}
