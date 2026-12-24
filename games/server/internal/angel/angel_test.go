package angel

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"capubbs/games/internal/platform"
	"capubbs/games/internal/store"
)

type memStore map[string][]byte

func (s memStore) SaveRoom(_, code string, b []byte) { s[code] = b }
func (s memStore) DeleteRoom(code string)            { delete(s, code) }

type testStore struct {
	memStore
	matches chan savedMatch
}

type savedMatch struct {
	game, room     string
	started, drawn time.Time
	players        []store.MatchPlayer
	record         []byte
}

func (s testStore) SaveMatch(_ context.Context, game, room string, started, drawn time.Time, players []store.MatchPlayer, record []byte) error {
	s.matches <- savedMatch{game, room, started, drawn, players, record}
	return nil
}

type noAvatars struct{}

func (noAvatars) URL(context.Context, string) string { return "" }

type clock struct{ t time.Time }

func setup(t *testing.T, n int) (*Manager, memStore, *clock, string) {
	t.Helper()
	st, c := memStore{}, &clock{time.Now()}
	m := NewManager(platform.NewRegistry(), noAvatars{}, testStore{st, make(chan savedMatch, 4)}, t.Logf)
	m.now = func() time.Time { return c.t }
	code, err := m.Create("u0")
	must(t, err)
	for i := 1; i < n; i++ {
		must(t, m.Join(name(i), code))
	}
	return m, st, c, code
}

func name(i int) string { return fmt.Sprintf("u%d", i) }

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func refuse(t *testing.T, err error, what string) {
	t.Helper()
	if err == nil {
		t.Fatalf("allowed: %s", what)
	}
}

func drawn(t *testing.T, n int) (*Manager, memStore, *clock, string) {
	t.Helper()
	m, st, c, code := setup(t, n)
	for i := range n {
		must(t, m.Wish(name(i), code, "wish-"+name(i)+"."))
	}
	must(t, m.Draw("u0", code))
	return m, st, c, code
}

func TestDealNeverReturnsOwnWish(t *testing.T) {
	seen := map[string]int{}
	for n := MinPlayers; n <= MaxPlayers; n++ {
		for range 500 {
			p := deal(n)
			got := make([]bool, n)
			for i, k := range p {
				if i == k || got[k] {
					t.Fatalf("bad deal %v", p)
				}
				got[k] = true
			}
			if n == 4 {
				seen[fmt.Sprint(p)]++
			}
		}
	}
	if len(seen) != 9 { // every derangement of four
		t.Fatalf("%d of 9 deals came up", len(seen))
	}
}

func TestDrawNeedsHostPlayersAndWishes(t *testing.T) {
	m, _, _, code := setup(t, 2)
	refuse(t, m.Confirm("u0", code), "confirming before the draw")
	must(t, m.Wish("u0", code, "a"))
	must(t, m.Wish("u1", code, "b"))
	refuse(t, m.Draw("u0", code), "draw with two players")
	must(t, m.Join("u2", code))
	refuse(t, m.Draw("u0", code), "draw with a wish missing")
	refuse(t, m.Wish("u2", code, " \n "), "blank wish")
	refuse(t, m.Wish("u2", code, strings.Repeat("愿", MaxWish+1)), "long wish")
	must(t, m.Wish("u2", code, strings.Repeat("愿", MaxWish)))
	refuse(t, m.Draw("u1", code), "draw by a guest")
	must(t, m.Draw("u0", code))
	refuse(t, m.Draw("u0", code), "second draw")
	refuse(t, m.Wish("u1", code, "c"), "wish after the draw")
	refuse(t, m.Join("late", code), "join after the draw")
}

func TestRoomHoldsTwenty(t *testing.T) {
	m, _, _, code := setup(t, MaxPlayers)
	refuse(t, m.Join("extra", code), "21st player")
	if len(m.reg.Current("extra")) != 0 {
		t.Fatal("refused player is bound to the room")
	}
}

func TestEachPlayerSeesOnlyTheirWishes(t *testing.T) {
	m, _, _, code := drawn(t, 6)
	for i := range 6 {
		v, err := m.View(name(i), code)
		must(t, err)
		if v.King == nil || v.King.Username == name(i) || v.King.Wish != "wish-"+v.King.Username+"." {
			t.Fatalf("king %+v", v.King)
		}
		b, _ := json.Marshal(v)
		if n := strings.Count(string(b), "wish-"); n != 2 {
			t.Fatalf("%s sees %d wishes", name(i), n)
		}
	}
	_, err := m.View("stranger", code)
	refuse(t, err, "view by a stranger")
}

func TestSummaryIsForTheHost(t *testing.T) {
	m, _, _, code := setup(t, 3)
	refuse(t, m.WriteCSV("u0", code, &bytes.Buffer{}), "summary before the draw")
	must(t, m.Wish("u0", code, "=1+1"))
	must(t, m.Wish("u1", code, "两行\n\"引号\", 逗号"))
	must(t, m.Wish("u2", code, "c"))
	must(t, m.Draw("u0", code))
	refuse(t, m.WriteCSV("u1", code, &bytes.Buffer{}), "summary for a guest")
	var out bytes.Buffer
	must(t, m.WriteCSV("u0", code, &out))
	rows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(out.String(), "\ufeff"))).ReadAll()
	must(t, err)
	if len(rows) != 4 || rows[1][1] != "'=1+1" || rows[2][1] != "两行\n\"引号\", 逗号" {
		t.Fatalf("%q", rows)
	}
	for _, row := range rows[1:] {
		v, err := m.View(row[2], code)
		must(t, err)
		if v.King.Username != row[0] {
			t.Fatalf("summary says %s serves %s, view says %s", row[2], row[0], v.King.Username)
		}
	}
}

func TestDrawIsRecorded(t *testing.T) {
	m, _, c, code := setup(t, 3)
	created := c.t
	c.t = c.t.Add(time.Minute)
	for i := range 3 {
		must(t, m.Wish(name(i), code, "wish-"+name(i)))
	}
	saved := m.persist.(testStore).matches
	if len(saved) != 0 {
		t.Fatal("recorded before the draw")
	}
	must(t, m.Draw("u0", code))
	var got savedMatch
	select {
	case got = <-saved:
	case <-time.After(5 * time.Second):
		t.Fatal("draw not recorded")
	}
	if got.game != GameID || got.room != code || !got.started.Equal(created) || !got.drawn.Equal(c.t) || len(got.players) != 3 {
		t.Fatalf("%+v", got)
	}
	var rec struct {
		Host  string
		Deals []dealRecord
	}
	must(t, json.Unmarshal(got.record, &rec))
	if rec.Host != "u0" || len(rec.Deals) != 3 {
		t.Fatalf("%+v", rec)
	}
	for _, d := range rec.Deals {
		v, err := m.View(d.Angel, code)
		must(t, err)
		if v.King.Username != d.King || v.King.Wish != d.Wish {
			t.Fatalf("recorded %+v, %s sees %+v", d, d.Angel, v.King)
		}
	}
}

func TestLeavingAndRemoving(t *testing.T) {
	m, st, _, code := setup(t, 4)
	refuse(t, m.Remove("u1", code, "u2"), "removal by a guest")
	refuse(t, m.Remove("u0", code, "u0"), "host removing themselves")
	sub, err := m.Subscribe("u3", code)
	must(t, err)
	must(t, m.Remove("u0", code, "u3"))
	if msg := string(<-sub.C); !strings.Contains(msg, "removed") {
		t.Fatal(msg)
	}
	must(t, m.Leave("u0", code))
	if v, _ := m.View("u1", code); v.Host != "u1" {
		t.Fatal("host role not passed on")
	}
	must(t, m.Leave("u1", code))
	must(t, m.Leave("u2", code))
	if len(st) != 0 || len(m.rooms) != 0 {
		t.Fatal("empty room kept")
	}
}

func TestLeavingAfterTheDrawKeepsTheDeal(t *testing.T) {
	m, _, _, code := drawn(t, 3)
	before, _ := m.View("u0", code)
	must(t, m.Leave("u0", code))
	if len(m.reg.Current("u0")) != 0 {
		t.Fatal("still bound to the room")
	}
	refuse(t, m.WriteCSV("u1", code, &bytes.Buffer{}), "summary after the host left")
	must(t, m.Join("u0", code))
	after, err := m.View("u0", code)
	must(t, err)
	if after.Host != "u0" || *after.King != *before.King {
		t.Fatalf("%+v became %+v", before.King, after.King)
	}
}

func TestExpiry(t *testing.T) {
	m, _, c, code := setup(t, 3)
	c.t = c.t.Add(WaitLimit - time.Second)
	must(t, m.Wish("u1", code, "x")) // acting does not extend a waiting room
	m.sweep()
	_, err := m.View("u0", code)
	must(t, err)
	c.t = c.t.Add(time.Second)
	m.sweep()
	_, err = m.View("u0", code)
	refuse(t, err, "stale room")

	m, st, c, code := drawn(t, 3)
	sub, err := m.Subscribe("u1", code)
	must(t, err)
	<-sub.C
	// However long it takes, the room waits for the last player to confirm.
	must(t, m.Confirm("u0", code))
	must(t, m.Confirm("u1", code))
	must(t, m.Leave("u2", code)) // left without confirming
	c.t = c.t.Add(30 * WaitLimit)
	m.sweep()
	v, err := m.View("u0", code)
	must(t, err)
	if !v.Confirmed || v.Unconfirmed != 1 || v.ExpiresAt != 0 || !v.Players[1].Confirmed || v.Players[2].Confirmed {
		t.Fatalf("%+v", v)
	}
	must(t, m.Join("u2", code))
	if v, _ := m.View("u2", code); v.Confirmed || v.King == nil {
		t.Fatalf("%+v", v)
	}
	must(t, m.Confirm("u2", code))
	c.t = c.t.Add(OpenAfterConfirm - time.Second)
	must(t, m.Confirm("u2", code)) // nothing extends the room any more
	must(t, m.Leave("u2", code))
	m.sweep()
	_, err = m.View("u0", code)
	must(t, err)
	c.t = c.t.Add(time.Second)
	m.sweep()
	if msg := string(<-sub.C); !strings.Contains(msg, "expired") {
		t.Fatal(msg)
	}
	if len(m.reg.Current("u0")) != 0 || len(st) != 0 {
		t.Fatal("expired room left traces")
	}
}

// A waiting room outlives restarts, also one saved with the old ten minutes.
func TestRestoreKeepsWaitingRooms(t *testing.T) {
	m, st, c, code := setup(t, 3)
	must(t, m.Wish("u1", code, "x"))
	created := c.t
	var saved room
	must(t, json.Unmarshal(st[code], &saved))
	saved.ExpiresAt = created.Add(10 * time.Minute)
	state, err := json.Marshal(&saved)
	must(t, err)
	c.t = created.Add(WaitLimit - time.Second)
	m2 := NewManager(platform.NewRegistry(), noAvatars{}, m.persist, t.Logf)
	m2.now = m.now
	m2.Restore([]store.RoomRow{{Code: code, Game: GameID, State: state}})
	m2.sweep()
	v, err := m2.View("u1", code)
	must(t, err)
	if v.Wish != "x" || len(v.Players) != 3 {
		t.Fatalf("%+v", v)
	}
	c.t = c.t.Add(time.Second)
	m2.sweep()
	if len(m2.rooms) != 0 {
		t.Fatal("undealt room kept past a day")
	}
}

func TestRestore(t *testing.T) {
	m, st, c, code := drawn(t, 4)
	refuse(t, m.Confirm("stranger", code), "a stranger confirming")
	for i := range 3 {
		must(t, m.Confirm(name(i), code))
	}
	must(t, m.Leave("u3", code))
	before, _ := m.View("u1", code)
	m2 := NewManager(platform.NewRegistry(), noAvatars{}, m.persist, t.Logf)
	m2.now = m.now
	m2.Restore([]store.RoomRow{{Code: code, Game: GameID, State: st[code]}})
	after, err := m2.View("u1", code)
	must(t, err)
	if *after.King != *before.King || after.Unconfirmed != 1 || !after.Confirmed {
		t.Fatalf("%+v became %+v", before, after)
	}
	if len(m2.reg.Current("u3")) != 0 {
		t.Fatal("absent player bound after a restart")
	}
	c.t = c.t.Add(WaitLimit)
	m2.sweep()
	must(t, m2.Join("u3", code))
	must(t, m2.Confirm("u3", code))
	c.t = c.t.Add(OpenAfterConfirm)
	m2.sweep()
	if len(m2.rooms) != 0 {
		t.Fatal("restored room did not expire")
	}
}
