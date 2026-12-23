package dixit

import (
	"fmt"
	"math/rand/v2"
	"slices"
	"testing"
)

func testRng() *rand.Rand { return rand.New(rand.NewPCG(1, 2)) }

func deck(n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = fmt.Sprintf("c%03d", i)
	}
	return out
}

func players(n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = fmt.Sprintf("p%d", i)
	}
	return out
}

func table(cards map[string]int) []TableCard {
	var out []TableCard
	for c, o := range cards {
		out = append(out, TableCard{Card: c, Owner: o})
	}
	return out
}

func TestScoreTurn(t *testing.T) {
	// Seat 0 tells "S"; seats 1..3 played A, B, C.
	tb := table(map[string]int{"S": 0, "A": 1, "B": 2, "C": 3})
	cases := []struct {
		name     string
		votes    map[int][]string
		maxVotes int
		want     []int
	}{
		{"nobody finds", map[int][]string{1: {"B"}, 2: {"A"}, 3: {"A"}}, 1, []int{0, 2 + 2, 2 + 1, 2}},
		{"everybody finds", map[int][]string{1: {"S"}, 2: {"S"}, 3: {"S"}}, 1, []int{0, 2, 2, 2}},
		{"some find", map[int][]string{1: {"S"}, 2: {"A"}, 3: {"S"}}, 1, []int{3, 3 + 1, 0, 3}},
		{"decoy votes stack", map[int][]string{1: {"C"}, 2: {"C"}, 3: {"S"}}, 1, []int{3, 0, 0, 3 + 2}},
		// Double vote: any vote on S counts as finding it.
		{"double all find", map[int][]string{1: {"S", "B"}, 2: {"S"}, 3: {"A", "S"}}, 2, []int{0, 2 + 1, 2 + 1, 2}},
		{"double some find", map[int][]string{1: {"S", "B"}, 2: {"S"}, 3: {"A", "B"}}, 2, []int{3, 3 + 1, 5 + 2, 0}},
		{"single vote in double mode none", map[int][]string{1: {"B"}, 2: {"A"}, 3: {"A", "B"}}, 2, []int{0, 2 + 2, 2 + 2, 2}},
		{"no votes", map[int][]string{}, 1, []int{0, 0, 0, 0}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := ScoreTurn(4, 0, "S", tb, c.votes, c.maxVotes)
			if !slices.Equal(got, c.want) {
				t.Fatalf("got %v want %v", got, c.want)
			}
		})
	}
}

func TestNewValidates(t *testing.T) {
	s := DefaultSettings()
	if _, err := New(players(2), s, deck(100), testRng()); err == nil {
		t.Fatal("two players accepted")
	}
	if _, err := New(players(11), s, deck(100), testRng()); err == nil {
		t.Fatal("eleven players accepted")
	}
	if _, err := New(players(10), s, deck(59), testRng()); err == nil {
		t.Fatal("short deck accepted")
	}
	g, err := New(players(10), s, deck(60), testRng())
	if err != nil {
		t.Fatal(err)
	}
	for _, seat := range g.Seats {
		if len(seat.Hand) != 6 {
			t.Fatalf("hand %d", len(seat.Hand))
		}
	}
}

// playTurn has every listener play its first card and vote for the first
// legal card on the table.
func playTurn(t *testing.T, g *Game, rng *rand.Rand) {
	t.Helper()
	st := g.Turn.Storyteller
	if err := g.Story(st, g.Seats[st].Hand[0], "  一只 猫  "); err != nil {
		t.Fatal(err)
	}
	if g.Turn.Clue != "一只 猫" {
		t.Fatalf("clue %q", g.Turn.Clue)
	}
	for i := range g.Seats {
		if g.IsListener(i) {
			if err := g.Submit(i, g.Seats[i].Hand[:g.CardsPerListener()]); err != nil {
				t.Fatal(err)
			}
		}
	}
	if !g.SubmitComplete() {
		t.Fatal("submit not complete")
	}
	g.StartVoting(rng)
	for i := range g.Seats {
		if !g.IsListener(i) {
			continue
		}
		for _, tc := range g.Turn.Table {
			if tc.Owner != i {
				if err := g.Vote(i, []string{tc.Card}); err != nil {
					t.Fatal(err)
				}
				break
			}
		}
	}
	if !g.VoteComplete() {
		t.Fatal("vote not complete")
	}
	g.Score()
	g.NextTurn(rng)
}

func TestFullMatchRotatesAndReshuffles(t *testing.T) {
	rng := testRng()
	s := DefaultSettings()
	s.Rounds = 3
	g, err := New(players(4), s, deck(24), rng) // tight deck forces reshuffles
	if err != nil {
		t.Fatal(err)
	}
	start := g.StartSeat
	var storytellers []int
	for g.Phase != PhaseFinished {
		storytellers = append(storytellers, g.Turn.Storyteller)
		playTurn(t, g, rng)
		total := len(g.Draw) + len(g.Discard)
		for _, seat := range g.Seats {
			total += len(seat.Hand)
			if g.Phase != PhaseFinished && len(seat.Hand) != 6 {
				t.Fatalf("hand not refilled: %d", len(seat.Hand))
			}
		}
		if total != 24 {
			t.Fatalf("cards lost: %d", total)
		}
	}
	if len(storytellers) != 12 {
		t.Fatalf("turns %d", len(storytellers))
	}
	for i, st := range storytellers {
		if st != (start+i)%4 {
			t.Fatalf("turn %d storyteller %d", i, st)
		}
	}
	if len(g.History) != 12 {
		t.Fatalf("history %d", len(g.History))
	}
}

func TestVoteRules(t *testing.T) {
	rng := testRng()
	s := DefaultSettings()
	s.DoubleVote = true
	g, _ := New(players(6), s, deck(60), rng)
	st := g.Turn.Storyteller
	_ = g.Story(st, g.Seats[st].Hand[0], "x")
	for i := range g.Seats {
		if i != st {
			_ = g.Submit(i, g.Seats[i].Hand[:1])
		}
	}
	g.StartVoting(rng)
	voter := (st + 1) % 6
	var own, other []string
	for _, tc := range g.Turn.Table {
		if tc.Owner == voter {
			own = append(own, tc.Card)
		} else {
			other = append(other, tc.Card)
		}
	}
	if err := g.Vote(voter, own); err != ErrOwnCard {
		t.Fatalf("own card: %v", err)
	}
	if err := g.Vote(voter, []string{other[0], other[0]}); err != ErrDuplicate {
		t.Fatalf("duplicate: %v", err)
	}
	if err := g.Vote(voter, other[:3]); err != ErrCardCount {
		t.Fatalf("three votes: %v", err)
	}
	if err := g.Vote(st, other[:1]); err != ErrNotYourTurn {
		t.Fatalf("storyteller vote: %v", err)
	}
	if err := g.Vote(voter, other[:2]); err != nil {
		t.Fatal(err)
	}
	if err := g.Vote(voter, other[:1]); err != ErrAlreadyDone {
		t.Fatalf("second vote: %v", err)
	}
}

func TestDoubleVoteNeedsSixSeats(t *testing.T) {
	s := DefaultSettings()
	s.DoubleVote = true
	g, _ := New(players(5), s, deck(60), testRng())
	if g.MaxVotes() != 1 {
		t.Fatal("double vote with five seats")
	}
}

func TestTwoCards(t *testing.T) {
	rng := testRng()
	on := DefaultSettings()
	on.TwoCards = true
	g, _ := New(players(3), on, deck(30), rng)
	if g.CardsPerListener() != 2 {
		t.Fatal("variant off")
	}
	st := g.Turn.Storyteller
	_ = g.Story(st, g.Seats[st].Hand[0], "x")
	l := (st + 1) % 3
	if err := g.Submit(l, g.Seats[l].Hand[:1]); err != ErrCardCount {
		t.Fatalf("one card: %v", err)
	}
	g.SubmitTimeout(rng)
	if len(g.Turn.Table) != 5 || g.Phase != PhaseVote {
		t.Fatalf("table %d phase %s", len(g.Turn.Table), g.Phase)
	}
	g2, _ := New(players(3), DefaultSettings(), deck(30), rng)
	if g2.CardsPerListener() != 1 {
		t.Fatal("variant on")
	}
}

func TestTimeouts(t *testing.T) {
	rng := testRng()
	g, _ := New(players(4), DefaultSettings(), deck(40), rng)
	first := g.Turn.Storyteller
	g.StoryTimeout()
	if g.TurnIndex != 1 || g.History[0].Outcome != OutcomeSkipped || g.Phase != PhaseStory {
		t.Fatal("story timeout did not skip")
	}
	if g.Turn.Storyteller != (first+1)%4 {
		t.Fatal("storyteller did not rotate")
	}
	st := g.Turn.Storyteller
	_ = g.Story(st, g.Seats[st].Hand[0], "x")
	g.SubmitTimeout(rng)
	if g.Phase != PhaseVote || len(g.Turn.Table) != 4 || len(g.Turn.AutoPlayed) != 3 {
		t.Fatalf("submit timeout: phase %s table %d", g.Phase, len(g.Turn.Table))
	}
	g.VoteTimeout(rng)
	if g.Phase != PhaseReveal {
		t.Fatal("vote timeout did not score")
	}
	for seat, vs := range g.Turn.Votes {
		owner, _ := g.tableOwner(vs[0])
		if owner == seat {
			t.Fatal("auto vote on own card")
		}
	}
}

func TestStorytellerLeavesSkipsAndReturnsCards(t *testing.T) {
	rng := testRng()
	g, _ := New(players(4), DefaultSettings(), deck(40), rng)
	st := g.Turn.Storyteller
	_ = g.Story(st, g.Seats[st].Hand[0], "x")
	l := (st + 1) % 4
	_ = g.Submit(l, g.Seats[l].Hand[:1])
	g.SetLeft(st, true)
	if g.TurnIndex != 1 || g.Phase != PhaseStory {
		t.Fatal("turn not skipped")
	}
	if len(g.Seats[st].Hand) != 6 || len(g.Seats[l].Hand) != 6 {
		t.Fatal("cards not returned")
	}
	// Leaving listener keeps score and hand; skipped as storyteller later.
	g.SetLeft(st, false)
	if g.Seats[st].Left {
		t.Fatal("not rejoined")
	}
}

func TestAbsentListenerNotAwaited(t *testing.T) {
	rng := testRng()
	g, _ := New(players(4), DefaultSettings(), deck(40), rng)
	st := g.Turn.Storyteller
	away := (st + 1) % 4
	g.SetLeft(away, true)
	_ = g.Story(st, g.Seats[st].Hand[0], "x")
	for i := range g.Seats {
		if g.IsListener(i) {
			_ = g.Submit(i, g.Seats[i].Hand[:1])
		}
	}
	if !g.SubmitComplete() {
		t.Fatal("waiting for absent listener")
	}
	if err := g.Submit(away, g.Seats[away].Hand[:1]); err != ErrSeatLeft {
		t.Fatalf("absent submit: %v", err)
	}
}

func TestSkipAbsentStoryteller(t *testing.T) {
	g, _ := New(players(4), DefaultSettings(), deck(40), testRng())
	st := g.Turn.Storyteller
	g.Seats[(st+1)%4].Left = true
	g.StoryTimeout()
	if !g.SkipAbsentStoryteller() || g.Turn.Storyteller != (st+2)%4 || g.TurnIndex != 2 {
		t.Fatal("absent storyteller not skipped")
	}
}

func TestStandingsShareRanks(t *testing.T) {
	g := &Game{Seats: []Seat{{Username: "a", Score: 5}, {Username: "b", Score: 9}, {Username: "c", Score: 5}, {Username: "d", Score: 1}}}
	got := g.Standings()
	ranks := []int{got[0].Rank, got[1].Rank, got[2].Rank, got[3].Rank}
	if !slices.Equal(ranks, []int{1, 2, 2, 4}) || got[0].Username != "b" {
		t.Fatalf("standings %+v", got)
	}
}

func TestRevealNeedsEveryone(t *testing.T) {
	rng := testRng()
	g, _ := New(players(4), DefaultSettings(), deck(40), rng)
	st := g.Turn.Storyteller
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(g.Story(st, g.Seats[st].Hand[0], "x"))
	g.SubmitTimeout(rng)
	g.VoteTimeout(rng)
	if g.Phase != PhaseReveal {
		t.Fatalf("phase %s", g.Phase)
	}
	if g.ReadyNext(0) != nil || g.AllReady() {
		t.Fatal("one seat was enough")
	}
	if err := g.ReadyNext(0); err != ErrAlreadyDone {
		t.Fatalf("second ready: %v", err)
	}
	must(g.ReadyNext(1))
	must(g.ReadyNext(2))
	if g.AllReady() {
		t.Fatal("ready without the fourth seat")
	}
	must(g.ReadyNext(3))
	if !g.AllReady() {
		t.Fatal("not ready with everyone in")
	}
	// A seat that left is not waited for.
	g2, _ := New(players(4), DefaultSettings(), deck(40), rng)
	st2 := g2.Turn.Storyteller
	must(g2.Story(st2, g2.Seats[st2].Hand[0], "x"))
	g2.SubmitTimeout(rng)
	g2.VoteTimeout(rng)
	g2.Seats[(st2+1)%4].Left = true
	for i := range g2.Seats {
		if !g2.Seats[i].Left {
			must(g2.ReadyNext(i))
		}
	}
	if !g2.AllReady() {
		t.Fatal("waiting for a seat that left")
	}
	g2.NextTurn(rng)
	if g2.Phase != PhaseStory || len(g2.Turn.Ready) != 0 {
		t.Fatal("ready not cleared")
	}
}

// toReveal plays the current turn up to its reveal.
func toReveal(t *testing.T, g *Game, rng *rand.Rand) {
	t.Helper()
	st := g.Turn.Storyteller
	if err := g.Story(st, g.Seats[st].Hand[0], "x"); err != nil {
		t.Fatal(err)
	}
	g.SubmitTimeout(rng)
	g.VoteTimeout(rng)
	if g.Phase != PhaseReveal {
		t.Fatalf("phase %s", g.Phase)
	}
}

func encoreGame(t *testing.T, n int, rng *rand.Rand) *Game {
	t.Helper()
	s := DefaultSettings()
	s.Encore = true
	s.Rounds = 2
	g, err := New(players(n), s, deck(60), rng)
	if err != nil {
		t.Fatal(err)
	}
	return g
}

// voteEncore asks for an encore and has every listener answer.
func voteEncore(t *testing.T, g *Game, rng *rand.Rand, answer func(seat int) bool) {
	t.Helper()
	if err := g.RequestEncore(g.Turn.Storyteller); err != nil {
		t.Fatal(err)
	}
	for i := range g.Seats {
		if g.IsListener(i) {
			if g.EncoreComplete() {
				t.Fatal("vote closed early")
			}
			if err := g.VoteEncore(i, answer(i)); err != nil {
				t.Fatal(err)
			}
		}
	}
	if !g.EncoreComplete() {
		t.Fatal("vote not complete")
	}
	g.ResolveEncore(rng)
}

func yes(int) bool { return true }

func TestEncoreLengthensItsRound(t *testing.T) {
	rng := testRng()
	g := encoreGame(t, 3, rng)
	start := g.StartSeat
	// Encores on the last turn of round one (twice) and on the final turn.
	encoreAt := map[int]bool{2: true, 3: true, 7: true}
	var tellers, rounds []int
	for g.Phase != PhaseFinished {
		turn := g.TurnIndex
		tellers = append(tellers, (g.Turn.Storyteller-start+3)%3)
		rounds = append(rounds, g.Round())
		toReveal(t, g, rng)
		if encoreAt[turn] {
			voteEncore(t, g, rng, yes)
		} else {
			g.NextTurn(rng)
		}
		if g.TurnIndex != turn+1 || g.TotalTurns != 6 {
			t.Fatalf("turn %d of %d", g.TurnIndex, g.TotalTurns)
		}
		for _, s := range g.Seats {
			if g.Phase != PhaseFinished && len(s.Hand) != 6 {
				t.Fatalf("hand %d", len(s.Hand))
			}
		}
	}
	if want := []int{0, 1, 2, 2, 2, 0, 1, 2, 2}; !slices.Equal(tellers, want) {
		t.Fatalf("storytellers %v want %v", tellers, want)
	}
	if want := []int{1, 1, 1, 1, 1, 2, 2, 2, 2}; !slices.Equal(rounds, want) {
		t.Fatalf("rounds %v want %v", rounds, want)
	}
	for i, h := range g.History {
		if h.Index != i || h.Round != rounds[i] || (h.Encore == EncoreApproved) != encoreAt[i] {
			t.Fatalf("record %d: %+v", i, h)
		}
	}
}

func TestEncoreNeedsEveryListener(t *testing.T) {
	rng := testRng()
	refused := func(g *Game, teller int) {
		t.Helper()
		if g.Phase != PhaseStory || g.Turn.Storyteller != (teller+1)%4 || g.ExtraTurns != 0 || g.History[0].Encore != EncoreRejected {
			t.Fatalf("phase %s storyteller %d after %d, extra %d", g.Phase, g.Turn.Storyteller, teller, g.ExtraTurns)
		}
	}

	g := encoreGame(t, 4, rng)
	st := g.Turn.Storyteller
	toReveal(t, g, rng)
	voteEncore(t, g, rng, func(seat int) bool { return seat != (st+2)%4 })
	refused(g, st)

	// A missing answer is a no.
	g = encoreGame(t, 4, rng)
	st = g.Turn.Storyteller
	toReveal(t, g, rng)
	if err := g.RequestEncore(st); err != nil {
		t.Fatal(err)
	}
	_ = g.VoteEncore((st+1)%4, true)
	g.ResolveEncore(rng)
	refused(g, st)

	// So is a storyteller who walks out.
	g = encoreGame(t, 4, rng)
	st = g.Turn.Storyteller
	toReveal(t, g, rng)
	_ = g.RequestEncore(st)
	g.SetLeft(st, true)
	if !g.EncoreComplete() {
		t.Fatal("still voting on an absent storyteller")
	}
	g.ResolveEncore(rng)
	refused(g, st)

	// An absent listener is not asked.
	g = encoreGame(t, 4, rng)
	st = g.Turn.Storyteller
	toReveal(t, g, rng)
	g.SetLeft((st+1)%4, true)
	voteEncore(t, g, rng, yes)
	if g.Turn.Storyteller != st || g.ExtraTurns != 1 {
		t.Fatal("encore refused because of an absent listener")
	}
	// Forfeiting the encore moves on to the next seat present.
	g.StoryTimeout()
	if g.Turn.Storyteller != (st+1)%4 {
		t.Fatalf("storyteller %d after forfeited encore of %d", g.Turn.Storyteller, st)
	}
}

func TestEncoreRules(t *testing.T) {
	rng := testRng()
	g := encoreGame(t, 4, rng)
	st := g.Turn.Storyteller
	other := (st + 1) % 4
	if err := g.RequestEncore(st); err != ErrWrongPhase {
		t.Fatalf("before the reveal: %v", err)
	}
	toReveal(t, g, rng)
	if err := g.RequestEncore(other); err != ErrNotYourTurn {
		t.Fatalf("by a listener: %v", err)
	}
	if err := g.VoteEncore(other, true); err != ErrWrongPhase {
		t.Fatalf("vote before the request: %v", err)
	}
	if err := g.RequestEncore(st); err != nil {
		t.Fatal(err)
	}
	g.Turn.EncoreVotes = nil // as restored from a snapshot
	if err := g.VoteEncore(st, true); err != ErrNotYourTurn {
		t.Fatalf("storyteller voting: %v", err)
	}
	if err := g.VoteEncore(other, true); err != nil {
		t.Fatal(err)
	}
	if err := g.VoteEncore(other, false); err != ErrAlreadyDone {
		t.Fatalf("second answer: %v", err)
	}
	g.Settings.Encore = false
	g.Phase = PhaseReveal
	if err := g.RequestEncore(st); err != ErrEncoreOff {
		t.Fatalf("with encores off: %v", err)
	}
}
