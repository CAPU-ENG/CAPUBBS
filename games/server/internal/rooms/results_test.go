package rooms

import "testing"

func finishedRoom(t *testing.T, n int) (*Manager, *memStore, string, []string) {
	t.Helper()
	m, st, code, users := setupRoom(t, n)
	must(t, m.Start(users[0], code))
	return m, st, code, users
}

func endMatch(m *Manager, code string) {
	r := roomOf(m, code)
	r.mu.Lock()
	defer r.mu.Unlock()
	for r.Game.Turn != nil {
		r.Game.StoryTimeout()
	}
	r.settle()
	r.save()
}

// Whoever left during the match or at the results must not be dealt into the
// next one.
func TestNextMatchHasNoGhosts(t *testing.T) {
	m, _, code, users := finishedRoom(t, 6)
	must(t, m.Kick(users[0], code, users[4]))
	must(t, m.Leave(users[5], code))
	endMatch(m, code)
	v, err := m.View(users[0], code)
	must(t, err)
	pictures := 0
	for _, s := range v.Slots {
		if s.Avatar != "" {
			pictures++
		}
	}
	if pictures != 6 {
		t.Fatalf("%d of 6 players have an avatar on the results", pictures)
	}
	must(t, m.Leave(users[3], code))
	must(t, m.Reset(users[0], code))
	must(t, m.Start(users[0], code))
	if mv := matchOf(t, m, users[0], code); len(mv.Seats) != 3 {
		t.Fatalf("%d seats for 3 players", len(mv.Seats))
	}
	m.Stop()
}
